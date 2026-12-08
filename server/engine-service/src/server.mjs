// HTTP-сервис конфигуратора. Слушает только 127.0.0.1; снаружи его открывает nginx по адресу /sk-api/.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import { previewSvg, checkSelection, buildFiles, selfTest, selfTestText, variantThumbs } from "./core.mjs";
import { loadAllModels } from "./selftest.mjs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Версия движка: <версия пакета>+<короткий git-хэш>. Видна в /health и попадает в файлы заказа.
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const ENGINE_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL("../../../packages/pattern-engine/package.json", import.meta.url), "utf8"));
    // safe.directory: репозиторий принадлежит root, а сервис работает под www-data
    const sha = execSync(`git -c safe.directory='*' -C "${REPO_ROOT}" rev-parse --short HEAD`, { encoding: "utf8" }).trim();
    return `${pkg.version}+${sha}`;
  } catch { return "unknown"; }
})();

const PORT = Number(process.env.PORT ?? 3100);
const MODELS_DIR = process.env.STROYKROY_MODELS_DIR ?? "/var/lib/stroykroy/models";
const MAX_BODY = 20_000;
const RATE = { windowMs: 60_000, max: 60 };
// Куда сообщать об ошибках построения: сайт (Drupal) рассылает письмо. Адрес — локальный, поэтому на сайте принимаются только запросы с этого же сервера.
const REPORT_HOST = process.env.SK_REPORT_HOST ?? "127.0.0.1";
const REPORT_SNI = process.env.SK_REPORT_SNI ?? "stroykroy.com";
const REPORT_PORT = Number(process.env.SK_REPORT_PORT ?? 443);
const REPORT_PATH = process.env.SK_REPORT_PATH ?? "/stroykroy/error-report";
const REPORT_EVERY_MS = 10 * 60_000; // одну и ту же ошибку в одной модели присылаем не чаще раза в 10 минут
const reported = new Map();
const ERROR_LOG = process.env.SK_ERROR_LOG ?? "/var/lib/stroykroy/errors.log";

let resvg = null;
try { resvg = (await import("@resvg/resvg-js")).Resvg; } catch { /* нет растеризатора — отдаём SVG */ }

const cache = new Map(); // id → { mtime, model }
// Картинки вариантов опции строятся долго: лежат файлами на диске (см. scripts/thumbs.mjs)
const THUMBS_DIR = process.env.SK_THUMBS_DIR ?? "/var/lib/stroykroy/thumbs";
function thumbsPath(modelId, option, piece, part) {
  const safe = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, "_");
  return path.join(THUMBS_DIR, `${safe(modelId)}__${safe(option)}__${safe(piece)}__${safe(part)}__v13.json`);
}
function loadModel(id) {
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(id) || id.includes("..")) return null;
  const file = path.join(MODELS_DIR, id + ".json");
  try {
    const st = fs.statSync(file);
    const c = cache.get(id);
    if (c && c.mtime === st.mtimeMs) return c.model;
    const model = JSON.parse(fs.readFileSync(file, "utf8"));
    cache.set(id, { mtime: st.mtimeMs, model });
    return model;
  } catch { return null; }
}

const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) ?? []).filter((t) => now - t < RATE.windowMs);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < RATE.windowMs)) hits.delete(k);
  return arr.length > RATE.max;
}

function toImage(svg, width) {
  if (resvg) {
    try {
      const png = new resvg(svg, { fitTo: { mode: "width", value: width }, font: { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" } }).render().asPng();
      return { kind: "png", image: "data:image/png;base64," + Buffer.from(png).toString("base64") };
    } catch (e) { console.error("resvg:", e.message); }
  }
  return { kind: "svg", image: svg };
}

function reportError(modelId, model, message, debug, req) {
  const fp = modelId + "|" + message.slice(0, 200);
  const now = Date.now();
  const prev = reported.get(fp);
  if (prev && now - prev.at < REPORT_EVERY_MS) { prev.suppressed++; return; }
  const suppressed = prev ? prev.suppressed : 0;
  reported.set(fp, { at: now, suppressed: 0 });
  if (reported.size > 500) for (const [k, v] of reported) if (now - v.at > REPORT_EVERY_MS) reported.delete(k);
  // Копия в файл: письмо может не дойти (почта, сеть), а запись об ошибке должна остаться
  try { fs.appendFileSync(ERROR_LOG, new Date().toISOString() + " " + modelId + " " + message.slice(0, 500).replace(/\s+/g, " ") + "\n"); } catch { /* нет прав на папку — не страшно */ }
  postReport({
    time: new Date().toISOString(), model: modelId, modelName: model?.name ?? "", error: message, suppressedSince: suppressed,
    ip: String(req.headers["x-real-ip"] ?? req.socket.remoteAddress ?? ""), userAgent: String(req.headers["user-agent"] ?? ""),
    referer: String(req.headers["referer"] ?? ""), debug,
  });
}

/** Отправка отчёта на сайт (он рассылает письмо владельцу). */
function postReport(obj) {
  if (typeof obj.report === "string" && obj.report.length > 200_000) obj = { ...obj, report: obj.report.slice(0, 200_000) + "\n… отчёт обрезан" };
  const payload = JSON.stringify(obj); // не обрезаем: обрезанный JSON сайт не разберёт
  const r = https.request({
    host: REPORT_HOST, port: REPORT_PORT, path: REPORT_PATH, method: "POST", servername: REPORT_SNI, timeout: 8000,
    headers: { Host: REPORT_SNI, "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload) },
  }, (resp) => {
    let b = ""; resp.on("data", (c) => { if (b.length < 300) b += c; });
    resp.on("end", () => { if (resp.statusCode !== 200 || !/"ok":\s*true/.test(b)) console.error("report: сайт ответил", resp.statusCode, b.slice(0, 200)); });
  });
  r.on("error", (e) => console.error("report:", e.message));
  r.on("timeout", () => r.destroy());
  r.end(payload);
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
}

http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true, raster: !!resvg, version: ENGINE_VERSION });
  const isValidate = req.method === "POST" && url.pathname === "/api/validate";
  const isFiles = req.method === "POST" && url.pathname === "/api/files";
  const isSelftest = req.method === "POST" && url.pathname === "/api/selftest";
  const isVariants = req.method === "POST" && url.pathname === "/api/variants";
  const internal = isValidate || isFiles || isSelftest;
  // /api/validate и /api/files — только для сайта с этого же сервера: через nginx приходит заголовок X-Real-IP, такие запросы не пускаем
  if (internal && req.headers["x-real-ip"] !== undefined) return send(res, 403, { error: "forbidden" });
  if (req.method !== "POST" || (url.pathname !== "/api/preview" && url.pathname !== "/api/variants" && !internal)) return send(res, 404, { error: "not found" });
  const ip = String(req.headers["x-real-ip"] ?? req.socket.remoteAddress ?? "");
  if (!internal && limited(ip)) return send(res, 429, { error: "Слишком часто. Подождите минуту." });
  let size = 0;
  const chunks = [];
  req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { req.destroy(); } else chunks.push(c); });
  req.on("end", () => {
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { return send(res, 400, { error: "bad json" }); }
    if (isSelftest) {
      // Самопроверка всех (или одной) моделей по базе типовых размеров: {model?, mode: "quick"|"full", mail?: true}
      try {
        const ids = typeof body.model === "string" && body.model ? [body.model] : [];
        const models = loadAllModels(MODELS_DIR, ids);
        if (!models.length) return send(res, 404, { error: "Модели не найдены" });
        const reports = models.map((m) => selfTest(m, { mode: body.mode === "full" ? "full" : "quick" }));
        const text = selfTestText(reports);
        const failed = reports.filter((r) => r.failed > 0);
        if (body.mail && failed.length) {
          postReport({
            time: new Date().toISOString(), model: "selftest", modelName: "Проверка алгоритмов",
            error: `Алгоритмов с ошибками: ${failed.length} из ${reports.length} (${failed.map((r) => r.name).join(", ")})`,
            report: text,
          });
        }
        return send(res, 200, { ok: true, models: reports.length, failedModels: failed.length, text, reports: reports.map((r) => ({ model: r.model, name: r.name, total: r.total, failed: r.failed, ms: r.ms })) });
      } catch (e) {
        console.error("selftest:", e);
        return send(res, 500, { ok: false, error: String(e && e.message || e) });
      }
    }
    const model = typeof body.model === "string" ? loadModel(body.model) : null;
    if (!model) return send(res, 404, { error: "Модель не найдена" });
    if (isVariants) {
      try {
        const piece = ["front", "back", "hem"].includes(body.piece) ? body.piece : "front";
        const part = body.part === "bottom" ? "bottom" : "top";
        const option = String(body.option ?? "");
        // Миниатюры — схема формы, размер не важен: строим на типовой фигуре модели и кешируем на диске,
        // чтобы первый покупатель не ждал полминуты, а остальные получали готовое.
        const file = thumbsPath(model.id, option, piece, part);
        let modelMtime = 0;
        try { modelMtime = fs.statSync(path.join(MODELS_DIR, model.id + ".json")).mtimeMs; } catch { /* нет файла */ }
        let payload = null;
        try {
          const st = fs.statSync(file);
          if (st.mtimeMs >= modelMtime) payload = JSON.parse(fs.readFileSync(file, "utf8"));
        } catch { /* ещё не построено */ }
        if (!payload) {
          const out = variantThumbs(model, {}, { option, piece, part, size: Number(body.size) || 84 });
          payload = out.error ? { ok: false, error: out.error } : { ok: true, part: out.part, piece: out.piece, items: out.items };
          if (!out.error) {
            try {
              fs.mkdirSync(THUMBS_DIR, { recursive: true });
              fs.writeFileSync(file, JSON.stringify(payload));
            } catch (e) { console.error("thumbs write:", e.message); }
          }
        }
        send(res, 200, payload);
      } catch (e) {
        console.error("variants:", e);
        send(res, 500, { ok: false, error: "failed" });
      }
      return;
    }
    if (isFiles) {
      try {
        const out = buildFiles(model, body.selection && typeof body.selection === "object" ? body.selection : {}, {
          title: String(body.title ?? "").slice(0, 120), stamp: String(body.stamp ?? "").slice(0, 80),
        });
        if (out.error) reportError(body.model, model, "Файлы после оплаты: " + out.error, out.debug, req);
        return send(res, 200, out.error ? { ok: false, error: "build_failed" } : { ok: true, version: ENGINE_VERSION, files: out.files });
      } catch (e) {
        console.error("files:", e);
        reportError(String(body.model), model, "Исключение сервиса (файлы): " + (e && e.stack ? e.stack : String(e)).slice(0, 3000), { selectionReceived: body.selection }, req);
        return send(res, 200, { ok: false, error: "build_failed" });
      }
    }
    if (isValidate) {
      try {
        const c = checkSelection(model, body.selection && typeof body.selection === "object" ? body.selection : {});
        if (c.error) reportError(body.model, model, c.error, c.debug, req);
        return send(res, 200, c.error ? { ok: false, error: "build_failed" } : { ok: true, selection: c.selection, summary: c.summary, title: model.shop?.title || model.name });
      } catch (e) {
        console.error("validate:", e);
        reportError(String(body.model), model, "Исключение сервиса: " + (e && e.stack ? e.stack : String(e)).slice(0, 3000), { selectionReceived: body.selection }, req);
        return send(res, 200, { ok: false, error: "build_failed" });
      }
    }
    try {
      const t0 = Date.now();
      const r = previewSvg(model, body.selection && typeof body.selection === "object" ? body.selection : {}, {
        prev: body.prev && typeof body.prev === "object" ? body.prev : null,
      });
      // Покупателю — спокойное сообщение без подробностей (в тексте ошибки бывают имена из построения); подробности уходят на почту владельцу
      const out = { title: r.describe.title, form: r.describe, error: r.error ? "build_failed" : null };
      if (r.changed) out.changed = r.changed;
      if (r.problem) out.problem = r.problem;
      if (r.error) reportError(body.model, model, r.error, r.debug, req);
      if (r.svg) {
        // Ширину картинки можно попросить больше стандартной (полноэкранный просмотр), но не без предела
        const wanted = Number(body.width);
        const imgWidth = Number.isFinite(wanted) ? Math.min(2000, Math.max(400, Math.round(wanted))) : 1000;
        Object.assign(out, toImage(r.svg, imgWidth));
      }
      out.ms = Date.now() - t0;
      send(res, 200, out);
    } catch (e) {
      console.error("preview:", e);
      reportError(String(body.model), model, "Исключение сервиса: " + (e && e.stack ? e.stack : String(e)).slice(0, 3000), { selectionReceived: body.selection }, req);
      send(res, 500, { error: "build_failed" });
    }
  });
}).listen(PORT, "127.0.0.1", () => console.log(`stroykroy engine-service on 127.0.0.1:${PORT}, models: ${MODELS_DIR}, raster: ${!!resvg}, version: ${ENGINE_VERSION}`));



import { exec } from "node:child_process";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * «Папка VS Code»: мастерская следит за папкой, где вы пишете алгоритмы (.rb → .alg при Ctrl+S), и сама подхватывает
 * изменившиеся .alg. Работает только в режиме разработки (npm run studio:dev) — там у мастерской есть доступ к диску.
 * Выбранная папка запоминается в файле .studio-watch.json рядом с этим конфигом.
 */
function watchFolder(): Plugin {
  const cfgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".studio-watch.json");
  let dir = "";
  try { dir = JSON.parse(fs.readFileSync(cfgPath, "utf8")).dir ?? ""; } catch { /* ещё не выбрана */ }
  // Следим за .rb и .alg в папке и во вложенных (parts/…), имена — с косой чертой: "parts/ворот.rb"
  const scan = (): Record<string, number> => {
    const out: Record<string, number> = {};
    if (!dir) return out;
    const walk = (rel: string, depth: number) => {
      let names: fs.Dirent[] = [];
      try { names = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
      for (const d of names) {
        const r = rel ? rel + "/" + d.name : d.name;
        if (d.isDirectory()) { if (depth < 3 && !/^(\.|node_modules$)/.test(d.name)) walk(r, depth + 1); continue; }
        if (!/\.(rb|alg)$/i.test(d.name) && !(!rel && (/^(каталог|catalog)\.txt$/i.test(d.name) || d.name === "модели.json"))) continue;
        try { out[r] = fs.statSync(path.join(dir, r)).mtimeMs; } catch { /* файл исчез */ }
      }
    };
    walk("", 0);
    return out;
  };
  // Общие модели мастерской (вкладка «Модели»): один файл в корне папки — уходит в git вместе с алгоритмами, у коллеги те же модели
  const MODELS_FILE = "модели.json";
  const isModels = (n: string) => n === MODELS_FILE;
  const clients = new Set<import("node:http").ServerResponse>();
  let known = scan();
  let pending: { msg: unknown; t: number } | null = null;
  let lastOpen = 0;
  let focusMode = true;
  const send = (obj: unknown) => { for (const r of clients) r.write(`data: ${JSON.stringify(obj)}\n\n`); };
  return {
    name: "stroykroy-watch-folder",
    configureServer(server) {
      const timer = setInterval(() => {
        const now = scan();
        for (const [n, t] of Object.entries(now)) {
          if (known[n] === t) continue;
          const msg = { type: "changed", name: n, mtime: t, isNew: known[n] === undefined };
          if (clients.size > 0) send(msg);
          pending = { msg, t: Date.now() }; // новая вкладка (её откроем ниже) подхватит файл; устаревшее не отдаём
          // выводим чертёж вперёд: открываем страницу заново (новая вкладка встаёт поверх VS Code, старая сама закрывается)
          if (isModels(n)) continue; // файл моделей пишет сама мастерская или git — чертёж вперёд не выводим
          if (clients.size === 0) {
            // страницы нет — открываем один раз
            const url = `http://localhost:${server.config.server.port ?? 1420}/?fromsave=1`;
            const cmd = process.platform === "win32" ? `start "" "${url}"` : process.platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`;
            if (Date.now() - lastOpen > 3000) { lastOpen = Date.now(); exec(cmd, () => { /* не открылось — не страшно */ }); }
          } else if (focusMode) {
            // страница уже открыта: новую вкладку не открываем, поднимаем само окно мастерской
            send({ type: "focus" });
            if (process.platform === "win32") {
              const ps1 = path.join(path.dirname(fileURLToPath(import.meta.url)), "focus-studio.ps1");
              exec(`powershell -NoProfile -ExecutionPolicy Bypass -File "${ps1}"`, () => { /* не вышло — не страшно */ });
            }
          }
        }
        known = now;
      }, 600);
      server.httpServer?.on("close", () => clearInterval(timer));
      server.middlewares.use("/__watch/open", (req, res) => {
        // открыть файл в VS Code на нужной строке и поднять окно редактора
        const u = new URL(req.url ?? "/", "http://localhost");
        const p = String(u.searchParams.get("path") || "");
        const line = Number(u.searchParams.get("line") || 0) || 1;
        if (!p || !/\.(rb|alg)$/i.test(p)) { res.statusCode = 400; res.end("bad path"); return; }
        const full = path.isAbsolute(p) ? p : path.resolve(dir || process.cwd(), p);
        try { if (!fs.statSync(full).isFile()) throw new Error("not a file"); } catch { res.statusCode = 404; res.end("no file"); return; }
        const code = process.platform === "win32" ? "code.cmd" : "code";
        const dirStudio = path.dirname(fileURLToPath(import.meta.url));
        exec(`"${code}" --goto "${full}:${line}"`, () => { /* не открылось — не страшно */ });
        setTimeout(() => {
          exec(`powershell -NoProfile -ExecutionPolicy Bypass -File "${path.join(dirStudio, "focus-editor.ps1")}"`, () => {});
        }, 1200);
        res.statusCode = 200; res.end("ok");
      });
      server.middlewares.use("/__watch", (req, res) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const json = (code: number, obj: unknown) => { res.statusCode = code; res.setHeader("Content-Type", "application/json; charset=utf-8"); res.end(JSON.stringify(obj)); };
        if (url.pathname === "/state") {
          const files = Object.entries(scan()).map(([name, mtime]) => ({ name, mtime })).sort((a, b) => b.mtime - a.mtime);
          let exists = false; try { exists = !!dir && fs.statSync(dir).isDirectory(); } catch { /* нет */ }
          return json(200, { dir, exists, files, focusMode });
        }
        if (url.pathname === "/dir" && req.method === "POST") {
          let body = "";
          req.on("data", (c) => { body += c; });
          req.on("end", () => {
            try {
              const d = String(JSON.parse(body).dir ?? "").trim().replace(/^"|"$/g, "");
              if (d && !fs.statSync(d).isDirectory()) return json(400, { error: "Это не папка." });
              dir = d; known = scan();
              fs.writeFileSync(cfgPath, JSON.stringify({ dir }));
              json(200, { ok: true });
            } catch { json(400, { error: "Такой папки нет — проверьте путь." }); }
          });
          return;
        }
        if (url.pathname === "/file") {
          const name = url.searchParams.get("name") ?? "";
          const full = path.resolve(dir, name);
          if (!dir || !(/\.(rb|alg)$/i.test(name) || /^(каталог|catalog)\.txt$/i.test(name)) || (full !== path.resolve(dir) && !full.startsWith(path.resolve(dir) + path.sep))) return json(400, { error: "Недопустимое имя файла." });
          try { res.setHeader("Content-Type", "application/octet-stream"); res.end(fs.readFileSync(full)); } catch { json(404, { error: "Файл не найден." }); }
          return;
        }
        if (url.pathname === "/image") {
          if (!dir) return json(400, { error: "Папка не выбрана." });
          const name = String(url.searchParams.get("name") ?? "").replace(/[^A-Za-z0-9_.-]/g, "");
          if (!name) return json(400, { error: "Нет имени файла." });
          const full = path.join(dir, "images", name + ".png");
          if (req.method === "PUT") {
            let body = "";
            req.on("data", (c) => { body += c; });
            req.on("end", () => {
              try {
                const m = /^data:image\/[a-z+]+;base64,(.+)$/i.exec(body);
                if (!m) return json(400, { error: "Рисунок должен быть картинкой (PNG)." });
                fs.mkdirSync(path.join(dir, "images"), { recursive: true });
                fs.writeFileSync(full + ".tmp", Buffer.from(m[1], "base64"));
                fs.renameSync(full + ".tmp", full);
                known = scan(); // свой рисунок — не событие
                json(200, { ok: true, file: "images/" + name + ".png" });
              } catch (e) { json(400, { error: "Не удалось сохранить рисунок: " + String(e) }); }
            });
            return;
          }
          try { res.setHeader("Content-Type", "image/png"); res.end(fs.readFileSync(full)); } catch { json(404, { error: "Рисунок не найден." }); }
          return;
        }
        if (url.pathname === "/models") {
          if (!dir) return json(400, { error: "Папка не выбрана." });
          const full = path.join(dir, MODELS_FILE);
          if (req.method === "PUT") {
            let body = "";
            req.on("data", (c) => { body += c; });
            req.on("end", () => {
              try {
                JSON.parse(body); // пишем только правильный JSON
                fs.writeFileSync(full + ".tmp", body, "utf8");
                fs.renameSync(full + ".tmp", full);
                known = scan(); // своё сохранение — не событие
                json(200, { ok: true });
              } catch (e) { json(400, { error: "Не удалось записать " + MODELS_FILE + ": " + String(e) }); }
            });
            return;
          }
          try { return json(200, { exists: true, text: fs.readFileSync(full, "utf8") }); } catch { return json(200, { exists: false, text: "" }); }
        }
        if (url.pathname === "/focus") { focusMode = url.searchParams.get("on") !== "0"; return json(200, { focusMode }); }
        if (url.pathname === "/events") {
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
          res.write("retry: 1000\n\n");
          clients.add(res);
          if (pending && Date.now() - pending.t < 10000) res.write(`data: ${JSON.stringify(pending.msg)}\n\n`);
          pending = null;
          req.on("close", () => clients.delete(res));
          return;
        }
        json(404, { error: "нет такого адреса" });
      });
    },
  };
}

// Tauri ожидает фиксированный порт и строгий clientPort — стандартная конфигурация.
export default defineConfig({
  plugins: [react(), watchFolder()],
  // движок берём из исходников, иначе Vite держит старую предсобранную сборку пакета
  // и правки в chain.ts (связи опций/элементов) не доходят до мастерской
  resolve: {
    alias: {
      "@stroykroy/pattern-engine": path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../packages/pattern-engine/src/index.ts"),
    },
  },
  optimizeDeps: { exclude: ["@stroykroy/pattern-engine"] },
  server: {
    port: 1420,
    strictPort: true,
    // редакторы/инструменты пишут файлы через временные папки .*.tmpdir — не следим за ними,
    // иначе watcher падает с EBUSY и мастерская не стартует
    watch: { ignored: ["**/.*tmpdir/**", "**/*.tmp"] },
  },
  clearScreen: false,
});

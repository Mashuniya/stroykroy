// Ядро конфигуратора: по файлу модели и выбору покупателя строит чертёж-образец.
// Скрипты построения никогда не покидают сервер: наружу уходят только поля формы и картинка с водяным знаком.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  leko, runChain, ELEMENT_ROLES, STANDARD_FIGURE_GROUPS, getStandardFigure,
  MEN_FIGURE_GROUPS, MEN_FIGURES, GIRL_FIGURE_GROUPS, BOY_FIGURE_GROUPS,
  getBoyFigure, getGirlFigure, getMenFigure, DEFAULT_KID_FIGURE_ID,
  MEASUREMENT_INFO, MEASUREMENT_ORDER, EASE_INFO, USER_EASE_GROUPS,
  DEFAULT_MEASUREMENTS_W_164_96_104, DEFAULT_EASES, SIZE_FILE_MEASUREMENTS,
} from "../../../packages/pattern-engine/dist/index.js";

/** Вариант «без элемента» в списке элементов на сайте. */
const NONE_TEXT = { sleeve: "без рукава", collar: "без воротника", other: "нет" };

export const WATERMARK = "СтройКрой · образец";

/** Водяной знак образца: крупный текст по диагонали редкой сеткой, полупрозрачный, рисуется ПОД деталями. */
function watermarkLayer(w, h, text) {
  const stepX = 280, stepY = 200, angle = -30;
  const items = [];
  for (let y = -h * 0.5; y < h + stepY; y += stepY) {
    for (let x = -h * 0.5; x < w + h * 0.5; x += stepX) {
      const nx = x.toFixed(0), ny = y.toFixed(0);
      items.push(`<text x="${nx}" y="${ny}" font-family="DejaVu Sans, sans-serif" font-size="28" fill="#b0303a" fill-opacity="0.12" transform="rotate(${angle} ${nx} ${ny})">${esc(text)}</text>`);
    }
  }
  return `<g class="sk-wm" pointer-events="none">${items.join("")}</g>`;
}

/** Модель из файла каталога → список построений для движка. */
export function buildList(model) {
  const base = {
    id: model.id, name: model.name, script: model.script, kind: "base",
    mode: model.mode, links: model.links ?? [], attached: { ...(model.defaultElements ?? {}) },
    shownOptions: Array.isArray(model.shownOptions) ? model.shownOptions : undefined,
  };
  const list = [base];
  const seen = new Set([base.id]);
  for (const [kind, arr] of Object.entries(model.elements ?? {})) {
    for (const e of arr) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      list.push({ id: e.id, name: e.name, script: e.script, kind });
    }
  }
  for (const l of model.links ?? []) {
    if (!l.element || seen.has(l.element) || typeof l.script !== "string") continue;
    seen.add(l.element);
    list.push({ id: l.element, name: l.element, script: l.script, kind: "other" });
  }
  return list;
}

const hasRange = (e) => Number.isFinite(e.min) && Number.isFinite(e.max) && e.min < e.max;
/** Два знака после запятой: покупатель не должен видеть 0.5899550224887555 в поле прибавки. */
const round1 = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) / 10 : v); // 1 мм: точнее сантиметровой лентой не меряют
const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) && v > lo && v < hi ? v : null);
// Как num, но включает границы: ровно 230 см роста или 0 см припуска — допустимые значения, а не повод молча взять 164
const between = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

// Половозрастные группы: какие типовые фигуры предлагать и от какой фигуры считать «свои мерки».
// Название группы задаётся переменными gender и age в начале скрипта (см. resolve).
const FIGURE_SOURCES = (() => {
  const src = (group, title, groups, defaultId) => {
    const figures = groups.flatMap((g) => g.figures);
    if (!figures.length) return { group, title, groups, default: null, limits: { title, height: [null, null], bust: [null, null] } };
    const hs = figures.map((f) => f.height);
    const bs = figures.map((f) => (f.bust ?? f.chest));
    return {
      group, title, groups,
      default: figures.find((f) => f.id === defaultId) ?? figures[Math.floor(figures.length / 2)],
      limits: { title, height: [Math.min(...hs), Math.max(...hs)], bust: [Math.min(...bs), Math.max(...bs)] },
    };
  };
  return {
    women: src("women", "Женская одежда", STANDARD_FIGURE_GROUPS, "164-96-104"),
    men: src("men", "Мужская одежда", MEN_FIGURE_GROUPS, MEN_FIGURES[Math.floor(MEN_FIGURES.length / 2)]?.id),
    girls: src("girls", "Девочки", GIRL_FIGURE_GROUPS, DEFAULT_KID_FIGURE_ID),
    boys: src("boys", "Мальчики", BOY_FIGURE_GROUPS, DEFAULT_KID_FIGURE_ID),
    // фигур младенцев пока нет: список размеров пустой, остаются «свои мерки»
    infants: src("infants", "Младенцы", [], null),
  };
})();

/** Фигура по коду внутри группы: у мальчиков и девочек коды совпадают («134-64-57»), группа их разводит. */
function findFigureIn(id, group) {
  const s = FIGURE_SOURCES[group];
  if (!s) return null;
  for (const g of s.groups) { const f = g.figures.find((x) => x.id === id); if (f) return f; }
  return null;
}

function findFigureAny(id, groupHint) {
  return (groupHint ? findFigureIn(id, groupHint) : null)
    ?? getStandardFigure(id) ?? getBoyFigure(id) ?? getGirlFigure(id) ?? getMenFigure(id) ?? null;
}

function groupOfFigure(f) {
  if (!f) return "women";
  return f.sex === "man" ? "men" : f.sex === "boy" ? "boys" : f.sex === "girl" ? "girls" : "women";
}

/**
 * Что показывать покупателю: ключи мерок и прибавок из userInputs(...) в скрипте (нет оператора — всё).
 * Прибавки построения (ease_* из файла Leko): если в пометке перечислена хоть одна такая прибавка,
 * показываются только перечисленные; не перечислено ни одной — показываются все (как было до правки).
 */
function shownKeys(script, probeRun) {
  const u = probeRun.own.userInputs;
  if (!u) return { measurements: MEASUREMENT_ORDER, eases: USER_EASE_GROUPS.flatMap((g) => g.keys), groups: USER_EASE_GROUPS, lekoEases: null };
  const set = new Set(u);
  const easeNames = u.filter((k) => /^ease_/.test(k));
  return {
    measurements: MEASUREMENT_ORDER.filter((k) => set.has(k)),
    eases: USER_EASE_GROUPS.flatMap((g) => g.keys).filter((k) => set.has(k)),
    groups: USER_EASE_GROUPS.map((g) => ({ ...g, keys: g.keys.filter((k) => set.has(k)) })).filter((g) => g.keys.length),
    lekoEases: easeNames.length ? new Set(easeNames) : null,
  };
}

/** Применяет выбор покупателя; всё, что не проходит проверку, молча заменяется значением по умолчанию. */
function resolve(model, sel = {}) {
  // Модель, сохранённая в мастерской, несёт свои настройки (размер, опции, прибавки, припуски).
  // Они — значения по умолчанию: покупатель может их изменить, но страница открывается как сохранено.
  const dflt = model.defaults && typeof model.defaults === "object" ? model.defaults : null;
  if (dflt) {
    const merged = { ...sel };
    if (merged.figure == null && dflt.figure) merged.figure = dflt.figure;
    if (merged.height == null && dflt.height != null) merged.height = dflt.height;
    if (merged.bust == null && dflt.bust != null) merged.bust = dflt.bust;
    if (merged.seam == null && dflt.seam != null) merged.seam = dflt.seam;
    merged.measurements = { ...(dflt.measurements || {}), ...(merged.measurements || {}) };
    merged.options = { ...(dflt.options || {}), ...(merged.options || {}) };
    merged.eases = { ...(dflt.eases || {}), ...(merged.eases || {}) };
    merged.easeValues = { ...(dflt.easeValues || {}), ...(merged.easeValues || {}) };
    merged.allowanceValues = { ...(dflt.allowanceValues || {}), ...(merged.allowanceValues || {}) };
    sel = merged;
  }
  const list = buildList(model);
  const base = list[0];

  // 1. Пробный прогон — узнать половозрастную группу из переменных gender и age в скрипте.
  //    От группы зависят и список типовых фигур, и мерки «своих», поэтому это делается до основного расчёта.
  const figId = sel.figure === undefined ? "164-96-104" : sel.figure;
  const probeFigure = typeof figId === "string" ? findFigureAny(figId, sel.group) : null;
  const probeBase = probeFigure ?? FIGURE_SOURCES.women.default;
  const probeVals = {};
  for (const c of list) probeVals[c.id] = { seam_allowance: 1 };
  let probeRun = null;
  try {
    probeRun = runChain(list,
      { ...base, attached: { ...(base.attached ?? {}) } },
      { ...(probeBase ? probeBase.measurements : DEFAULT_MEASUREMENTS_W_164_96_104) },
      { ...DEFAULT_EASES }, probeVals,
      { girths: "full", height: probeBase?.height ?? 164, bust: (probeBase?.bust ?? probeBase?.chest) ?? 96 });
  } catch { /* скрипт упал — считаем группу женской, настоящая ошибка покажется в основном расчёте */ }
  const probeVars = probeRun?.own?.переменные ?? {};
  const pAge = Number(probeVars.age);
  const pGender = Number(probeVars.gender);
  // age: 1 — ребёнок, 2 или нет — взрослый, 3 — младенец (фигур пока нет, задел на будущее)
  const group = pAge === 3 ? "infants" : pAge === 1 ? (pGender === 2 ? "boys" : "girls") : pGender === 2 ? "men" : "women";
  const src = FIGURE_SOURCES[group] ?? FIGURE_SOURCES.women;
  const limits = src.limits;

  // 2. Фигура должна быть из своей группы: женский размер у детской модели заменяем типовой фигурой группы
  let figure = typeof figId === "string" ? findFigureAny(figId, group) : null;
  if (figure && groupOfFigure(figure) !== group) figure = null;
  // покупатель выбрал размер, но он из другой группы (женский размер у детской модели) — показываем типовую группы
  if (!figure && typeof figId === "string" && src.default) figure = src.default;
  const baseFig = figure ?? src.default;
  const M = { ...(baseFig ? baseFig.measurements : DEFAULT_MEASUREMENTS_W_164_96_104) };
  // файл размера LEKO содержит признаки, которых нет в нашей таблице ОСТ (17, 20, 21, 22, 24, 25, 27–31, 49, 53, 76)
  const sf = baseFig ? SIZE_FILE_MEASUREMENTS[baseFig.id] : null;
  if (sf) for (const [k, v] of Object.entries(sf)) if (M[k] === undefined) M[k] = v;
  const P = { ...DEFAULT_EASES };
  const height = figure ? figure.height : between(sel.height, 90, 230) ?? (baseFig ? baseFig.height : 164);
  const bust = figure ? (figure.bust ?? figure.chest) : between(sel.bust, 50, 200) ?? (baseFig ? (baseFig.bust ?? baseFig.chest) : 96);

  // выбранные элементы: только те, что есть в модели
  const attached = { ...(base.attached ?? {}) };
  for (const r of ELEMENT_ROLES) {
    const id = sel.elements?.[r.kind];
    if (id === "" && !(model.requiredElements ?? {})[r.kind]) { delete attached[r.kind]; (base.suppressed ??= []).push(r.kind); } // покупатель выбрал вариант «без рукава» и т. п.
    else if (id !== undefined && (model.elements?.[r.kind] ?? []).some((e) => e.id === id)) attached[r.kind] = id;
  }
  // элемент обязателен (вариант «без…» не разрешён): если ничего не выбрано — берём первый из разрешённых
  for (const r of ELEMENT_ROLES) {
    const list = model.elements?.[r.kind] ?? [];
    if ((model.requiredElements ?? {})[r.kind] && list.length && !list.some((e) => e.id === attached[r.kind])) attached[r.kind] = list[0].id;
  }
  base.attached = attached;

  // готовое изделие: одна галочка «с припусками / без»; конструктор: размер каждого припуска отдельно
  const ready = model.mode === "ready";
  const withAllowance = !ready || sel.allowance !== false;
  const seam = withAllowance ? (between(sel.seam, 0, 6) ?? 1) : 0;
  const vals = {};
  for (const c of list) vals[c.id] = { seam_allowance: seam };
  const opts = sel.options && typeof sel.options === "object" ? sel.options : {};
  for (const [k, v] of Object.entries(opts)) if (typeof v === "number" && Number.isFinite(v)) vals[base.id][k] = v;

  const settings = { girths: "full", height, bust };
  // первый прогон: узнать, какие поля показывать
  const probe = runChain(list, base, M, P, vals, settings);
  // opt_8 — общий параметр «длина рукава / обработка проймы». У рукава значение основы (11–13) недопустимо:
  // подставляем первую длину, иначе в панели висит «11», которого нет в списке.
  for (let idx = 0; idx < probe.elements.length; idx++) {
    const c = list[idx + 1];
    const res = probe.elements[idx].result;
    if (!c || !(c.kind === "sleeve" || /рукав/i.test(c.name || ""))) continue;
    const inp = res.inputs.find((i) => i.name === "opt_8" && i.option);
    if (!inp || (inp.value >= 1 && inp.value <= 6)) continue;
    vals[c.id] = { ...(vals[c.id] || { seam_allowance: seam }), opt_8: 1 };
  }
  const shown = shownKeys(model.script, probe);
  for (const k of shown.measurements) { const v = num(sel.measurements?.[k], 0, 400); if (v !== null) M[k] = v; }
  for (const k of shown.eases) { const v = sel.eases?.[k]; if (typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 100) P[k] = v; }
  let ch = runChain(list, base, M, P, vals, settings);
  // Прибавки ease_* из файла Leko: показываем те, у которых сейчас есть диапазон; значение покупателя зажимаем в диапазон
  const collect = (c) => {
    const m = new Map();
    for (const e of [...c.own.eases, ...c.elements.flatMap((x) => x.result.eases)]) if (!m.has(e.name)) m.set(e.name, e);
    return m;
  };
  const easesAuto = collect(ch);
  const given = {};
  const wanted = sel.easeValues && typeof sel.easeValues === "object" ? sel.easeValues : {};
  for (const [name, v] of Object.entries(wanted)) {
    const e = easesAuto.get(name);
    if (!e || typeof v !== "number" || !Number.isFinite(v) || !hasRange(e)) continue;
    if (shown.lekoEases && !shown.lekoEases.has(name)) continue; // прибавка спрятана от покупателя — её значение не принимаем
    given[name] = Math.min(e.max, Math.max(e.min, v));
  }
  if (Object.keys(given).length) { settings.easeValues = given; ch = runChain(list, base, M, P, vals, settings); }
  // Припуски из spec_*_max файла Leko: у каждого свой предел; значение зажимаем в [0, max]
  const collectA = (c) => {
    const m = new Map();
    for (const a of [...c.own.allowances ?? [], ...c.elements.flatMap((x) => x.result.allowances ?? [])]) if (!m.has(a.name)) m.set(a.name, a);
    return m;
  };
  const allowAuto = collectA(ch);
  const givenA = {};
  const wantedA = sel.allowanceValues && typeof sel.allowanceValues === "object" ? sel.allowanceValues : {};
  if (!ready) for (const [name, v] of Object.entries(wantedA)) {
    const a = allowAuto.get(name);
    if (!a || name === "seam_allowance" || typeof v !== "number" || !Number.isFinite(v)) continue;
    givenA[name] = Math.min(a.max, Math.max(0, v));
  }
  const sa = allowAuto.get("seam_allowance");
  if (sa && withAllowance && seam > sa.max) { for (const c of list) vals[c.id].seam_allowance = sa.max; }
  if (Object.keys(givenA).length) settings.allowanceValues = givenA;
  if (Object.keys(givenA).length || (sa && seam > sa.max)) ch = runChain(list, base, M, P, vals, settings);
  const allowances = ready ? [] : [...collectA(ch).values()].map((a) => ({
    name: a.name, title: a.title, max: a.max, default: Math.min(a.max, allowAuto.get(a.name)?.default ?? a.default ?? 0),
    value: a.name === "seam_allowance" ? vals[base.id].seam_allowance : (a.set ? a.value : null),
  }));
  const easesNow = collect(ch);
  const eases = [...easesNow.values()].filter(hasRange).filter((e) => !shown.lekoEases || shown.lekoEases.has(e.name)).map((e) => ({
    name: e.name, title: /^Прибавка: /.test(e.title ?? "") ? leko.easeTitle(e.name) : e.title, unit: e.unit ?? "", min: round1(e.min), max: round1(e.max),
    pattern: e.pattern, default: easesAuto.get(e.name)?.default ?? null, value: e.set ? e.value : null,
  }));
  // Половозрастная группа: в начале скрипта обычные переменные gender (1 — женский, 2 — мужской)
  // и age (1 — ребёнок, 2 или нет — взрослый). Нет ни одной — взрослая женская, как у старых моделей.
  const scriptVars = ch.own.переменные ?? {};
  const gNum = Number(scriptVars.gender);
  const aNum = Number(scriptVars.age);
  const gender = gNum === 1 || gNum === 2 ? gNum : null;
  const age = aNum === 1 || aNum === 2 || aNum === 3 ? aNum : null;
  const garment = {
    age, gender,
    group,
    title: group === "infants" ? "Младенцы" : src.title,
    known: gender !== null || age !== null,
  };
  return { list, base, M, P, vals, settings, ch, shown, figure, height, bust, seam: vals[base.id].seam_allowance, attached, eases, allowances, ready, withAllowance, limits, garment };
}

function optionList(ch, base, model = null) {
  const seen = new Set(["seam_allowance"]);
  const sleeveOn = (ch.elements || []).some((e) => e.c && (e.c.kind === "sleeve" || /рукав/i.test(e.c.name || "")));
  const groups = [{ inputs: ch.own.inputs.filter((i) => i.option) }, ...ch.elements.map((e) => ({ inputs: e.result.inputs.filter((i) => i.option) }))];
  const names = Array.isArray(base.shownOptions) ? new Set(base.shownOptions) : null;
  // Какие значения опций можно дать покупателю (отмечено в мастерской галочками): остальные не показываем
  const shownVals = model && model.shownValues && typeof model.shownValues === "object" ? model.shownValues : null;
  const out = [];
  for (let gi = 0; gi < groups.length; gi++) for (const i of groups[gi].inputs) {
    if (seen.has(i.name)) continue;
    seen.add(i.name);
    if (names && !names.has(i.name)) continue;
    // С рукавом пройму не обрабатывают: у основы «Обработка проймы» уходит, вступает обработка рукава (тот же параметр у элемента)
    if (gi === 0 && sleeveOn && (i.name === "facing_s" || i.name === "opt_8" || i.name === "opt_81")) continue;
    // Вид спинки: «капля» — при 0; при швах (1, 2) — молния и длина застёжки
    const backView = (ch.own.inputs || []).find((x) => x.name === "opt_18")?.value;
    if (i.name === "opt_7" && !(backView === 0 || backView === 1 || backView === 2)) continue;
    if ((i.name === "opt_21" || i.name === "opt_22") && !(backView === 1 || backView === 2)) continue;
    let vals = i.values ? i.values.map((v) => (typeof v === "number" ? { value: v, label: String(v) } : { value: v[0], label: v[1] })) : null;
    // opt_8 — общий параметр «рукав или пройма»: с рукавом только длины рукава (1–6), без рукава — обработка проймы (0, 11–13)
    if (vals && i.name === "opt_8") {
      const keep = vals.filter((v) => (sleeveOn ? v.value >= 1 && v.value <= 6 : v.value === 0 || (v.value >= 11 && v.value <= 13)));
      if (keep.length) vals = keep;
    }
    const allow = shownVals && Array.isArray(shownVals[i.name]) ? shownVals[i.name] : null;
    if (vals && allow && allow.length) {
      const set = new Set(allow);
      const filtered = vals.filter((v) => set.has(v.value));
      if (filtered.length) {
        // текущее значение оставляем, даже если его сняли с продажи, — иначе поле покажет пусто
        if (!filtered.some((v) => v.value === i.value)) { const cur = vals.find((v) => v.value === i.value); if (cur) filtered.push(cur); }
        vals = filtered;
      }
    }
    out.push({
      name: i.name, title: i.title ?? i.name, value: i.value, default: i.default,
      values: vals,
      hint: i.hint ?? null,
    });
  }
  return out;
}

/** Отпечаток результата: контуры, припуски, внутренние линии и надсечки всех деталей (с точностью до 0,01 см). */
function chainSig(ch) {
  if (ch.own.ошибка || ch.elements.some((e) => e.result.ошибка)) return "ERR";
  const pts = (pl) => (pl?.points ?? []).map((q) => q.x.toFixed(2) + "," + q.y.toFixed(2)).join(" ");
  return ch.pieces.map((p) => [p.name, pts(p.outline), pts(p.allowance), (p.inner ?? []).map(pts).join("|"), (p.notches ?? []).map(pts).join("|")].join(";")).join("#");
}

/**
 * Опция показывается покупателю, только если при нынешнем выборе она на что-то влияет:
 * пробуем каждое её значение, и если чертёж не меняется ни при каком, опция сейчас не работает (например, «Ткань» без обтачки или пояса).
 */
function relevantOptionNames(r, list) {
  const base = chainSig(r.ch);
  const keep = new Set();
  for (const o of list) {
    const cur = r.vals[r.base.id][o.name] ?? o.value;
    const alts = o.values ? o.values.map((v) => v.value) : [cur + 1, cur - 1];
    for (const a of alts) {
      if (a === cur) continue;
      const vals = { ...r.vals, [r.base.id]: { ...r.vals[r.base.id], [o.name]: a } };
      let sig;
      try { sig = chainSig(runChain(r.list, r.base, r.M, r.P, vals, r.settings)); } catch { sig = "ERR"; }
      if (sig !== base) { keep.add(o.name); break; }
    }
  }
  return keep;
}

/** Отпечаток геометрии одной детали (в координатах построения) — по нему видно, что изменилось. */
function pieceGeometrySig(p) {
  const pts = (pl) => (pl?.points ?? []).map((q) => q.x.toFixed(2) + "," + q.y.toFixed(2)).join(" ");
  return [p.name, pts(p.outline), pts(p.allowance), (p.inner ?? []).map(pts).join("|")].join(";");
}

/** Всё, что нужно нарисовать форму: типовые размеры, поля, опции, выбор элементов, текущие значения. */
export function describe(model, sel = {}, resolved = null) {
  const r = resolved ?? resolve(model, sel);
  return {
    id: model.id,
    title: model.shop?.title || model.name,
    figures: (FIGURE_SOURCES[r.garment.group] ?? FIGURE_SOURCES.women).groups.map((g) => ({ title: g.title, items: g.figures.map((f) => f.id) })),
    figure: r.figure?.id ?? null,
    height: r.height, bust: r.bust, seam: r.seam,
    limits: r.limits,
    garment: r.garment,
    // Только мерки, значение которых есть: у детских и мужских фигур набор признаков другой,
    // и пустых ячеек в форме быть не должно
    measurements: r.shown.measurements
      .filter((k) => Number.isFinite(r.M[k]))
      .map((k) => ({ key: k, number: MEASUREMENT_INFO[k]?.number ?? k.replace(/^rz/, ""), name: MEASUREMENT_INFO[k]?.name ?? k, value: r.M[k] })),
    eases: r.shown.groups.map((g) => ({ title: g.title, items: g.keys.map((k) => ({ key: k, name: EASE_INFO[k]?.name ?? k, value: r.P[k] })) })),
    easeList: r.eases,
    allowances: r.allowances,
    specs: [...(r.ch.own.specs ?? []), ...r.ch.elements.flatMap((e) => e.result.specs ?? [])].map((x) => ({ name: x.name, title: x.title, value: round1(x.value), unit: x.unit })),
    mode: r.ready ? "ready" : "constructor",
    withAllowance: r.withAllowance,
    // недоступные сейчас опции не прячем, а помечаем: покупатель видит, что они есть, но на этот вариант не влияют
    options: (() => {
      const all = optionList(r.ch, r.base, model);
      const rel = relevantOptionNames(r, all);
      return all.map((o) => ({ ...o, usable: rel.has(o.name) })).sort((a, b) => Number(b.usable) - Number(a.usable));
    })(),
    // готовое изделие: рукав задан каталогом и покупателем не выбирается, но его рисунок нужен для технического рисунка на странице товара
    fixedElements: model.mode === "ready" ? ELEMENT_ROLES.filter((role) => r.attached[role.kind] && (model.elements?.[role.kind] ?? []).some((e) => e.id === r.attached[role.kind])).map((role) => ({ kind: role.kind, selected: r.attached[role.kind] })) : [],
    elements: model.mode === "ready" ? [] : ELEMENT_ROLES
      .filter((role) => (model.elements?.[role.kind] ?? []).length)
      .map((role) => ({
        kind: role.kind, title: role.title,
        choices: [...((model.requiredElements ?? {})[role.kind] ? [] : [{ id: "", name: NONE_TEXT[role.kind] ?? "нет" }]), ...model.elements[role.kind].map((e) => ({ id: e.id, name: e.name }))],
        selected: r.attached[role.kind] ?? "",
      })),
  };
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Образец чертежа: контуры деталей без размеров и подписей точек, поверх — частый водяной знак. */
/** Всё, что нужно разработчику, чтобы повторить сбой: выбор покупателя и то, что из него получилось после проверки. */
function debugInfo(r, sel, model) {
  return {
    repro: model ? reproText(r, model) : undefined,
    figure: r.figure?.id ?? null, height: r.height, bust: r.bust, seam: r.seam,
    measurements: r.M, easesEMKO: r.P, options: r.vals[r.base.id], attachedElements: r.attached,
    easeValuesApplied: r.settings.easeValues ?? {}, selectionReceived: sel,
  };
}

const rbName = (n) => String(n).replace(/^opt_/, "par_"); // в файлах .rb опции называются par_N, в движке opt_N
const fmtNum = (v) => (typeof v === "number" ? String(Math.round(v * 10000) / 10000) : JSON.stringify(v));

/**
 * Текст для вставки в алгоритм в VS Code: список мерок и список опций (par_N), с которыми получилась ошибка.
 * Строки вида «имя = значение» вставляются в начало .rb-файла (перед «размеры»): мерки и ease_* подхватываются как заданные снаружи,
 * а у par_N с готовой строкой в алгоритме достаточно заменить значение.
 */
export function reproText(r, model) {
  const out = [];
  const f = r.figure;
  out.push(f ? `# Размер: ${f.id} (рост ${f.height}, обхват груди ${f.bust}, обхват бёдер ${f.hips})` : `# Свои мерки: рост ${r.height}, обхват груди ${r.bust}`);
  out.push(`# Алгоритм: ${r.base.name}` + (Object.keys(r.attached).length ? "; элементы: " + Object.entries(r.attached).map(([k, id]) => `${k} ${r.list.find((c) => c.id === id)?.name ?? id}`).join(", ") : "; без элементов"));
  out.push("", "# --- Мерки (rz_N) ---", `rz_1 = ${fmtNum(r.height)}   # Т1 рост`);
  for (const k of MEASUREMENT_ORDER) {
    if (r.M[k] === undefined) continue;
    const n = MEASUREMENT_INFO[k]?.number ?? k.replace(/^rz/, "");
    out.push(`rz_${n} = ${fmtNum(r.M[k])}   # Т${n} ${MEASUREMENT_INFO[k]?.name ?? ""}`.trimEnd());
  }
  const opt = (id) => Object.entries(r.vals[id] ?? {}).filter(([k]) => k !== "seam_allowance");
  const baseOpts = opt(r.base.id);
  out.push("", "# --- Опции (par_N): выбор покупателя ---");
  if (!baseOpts.length) out.push("# (опции не заданы, везде значения по умолчанию из алгоритма)");
  for (const [k, v] of baseOpts) out.push(`${rbName(k)} = ${fmtNum(v)}`);
  for (const c of r.list) {
    if (c.id === r.base.id) continue;
    const o = opt(c.id);
    if (o.length) { out.push("", `# --- Опции элемента ${c.name} ---`); for (const [k, v] of o) out.push(`${rbName(k)} = ${fmtNum(v)}`); }
  }
  const ev = Object.entries(r.settings.easeValues ?? {});
  if (ev.length) { out.push("", "# --- Прибавки (ease_*), выбранные покупателем ---"); for (const [k, v] of ev) out.push(`${k} = ${fmtNum(v)}`); }
  const av = Object.entries(r.settings.allowanceValues ?? {});
  out.push("", "# --- Припуски ---", `# припуск на швы: ${fmtNum(r.seam)} см, ${r.withAllowance ? "с припусками" : "без припусков"}`);
  for (const [k, v] of av) out.push(`${k} = ${fmtNum(v)}`);
  return out.join("\n");
}

/** Выбор покупателя в «чистом» виде: проверенный, со значениями по умолчанию; его можно подать обратно в построение. */
function normalizeSelection(r) {
  const options = { ...r.vals[r.base.id] };
  delete options.seam_allowance;
  const pick = (src, keys) => Object.fromEntries(keys.map((k) => [k, src[k]]));
  return {
    figure: r.figure?.id ?? null, height: r.height, bust: r.bust, seam: r.seam,
    measurements: pick(r.M, r.shown.measurements), eases: pick(r.P, r.shown.eases),
    easeValues: { ...(r.settings.easeValues ?? {}) }, options,
    allowance: r.withAllowance, allowanceValues: { ...(r.settings.allowanceValues ?? {}) },
    // для ролей без выбранного элемента пишем пустую строку: при повторном построении не подключится элемент по умолчанию
    elements: { ...Object.fromEntries(ELEMENT_ROLES.map((x) => [x.kind, ""])), ...r.attached },
  };
}

/** Сообщение об ошибке + строка переведённого скрипта, на которой она случилась (по ней в .rb ищется место: имена переменных те же). */
function errText(label, err, script) {
  let t = `${label}: ${err.message}`;
  if (err.line && typeof script === "string") {
    const src = script.split("\n")[err.line - 1];
    if (src !== undefined) t += ` [строка ${err.line} переведённого скрипта: ${src.trim().slice(0, 160)}]`;
  }
  return t;
}

function buildFailures(r) {
  const failures = [];
  if (r.ch.own.ошибка) failures.push(errText(r.base.name, r.ch.own.ошибка, r.base.script));
  for (const e of r.ch.elements) if (e.result.ошибка) failures.push(errText(`${e.role} «${e.c.name}»`, e.result.ошибка, e.c.script));
  if (!failures.length && !r.ch.pieces.length) failures.push("Построение не дало ни одной детали");
  return failures;
}

/**
 * Что именно не так с выбором: виноватая мерка или элемент.
 * Проверяем по одной: возвращаем мерку к типовому значению и смотрим, строится ли чертёж.
 * Вызывается только при ошибке, поэтому лишние прогоны скрипта не мешают.
 */
export function diagnose(model, sel = {}, resolved = null) {
  const r = resolved ?? resolve(model, sel);
  if (!buildFailures(r).length) return null;
  let typical;
  try { typical = resolve(model, { ...sel, measurements: {} }); } catch { typical = null; }
  const ms = sel.measurements && typeof sel.measurements === "object" ? sel.measurements : {};
  const changed = typical ? Object.keys(ms).filter((k) => {
    const v = ms[k], t = typical.M[k];
    return Number.isFinite(v) && Number.isFinite(t) && Math.abs(v - t) > 1e-6;
  }) : [];
  const fields = [];
  const names = [];
  for (const k of changed.slice(0, 3)) {
    const alt = { ...sel, measurements: { ...ms, [k]: typical.M[k] } };
    let ok = false;
    try { ok = buildFailures(resolve(model, alt)).length === 0; } catch { ok = false; }
    if (ok) { fields.push(k); names.push(MEASUREMENT_INFO[k]?.name ?? k); }
  }
  if (fields.length) {
    return {
      kind: "measures", fields,
      text: "Чертёж не строится из-за мерки " + names.map((n) => "«" + n + "»").join(", ")
        + ": с типовым значением он строится. Проверьте, пожалуйста, эти мерки и попробуйте снова.",
    };
  }
  for (const kind of Object.keys(r.attached ?? {})) {
    const alt = { ...sel, elements: { ...(sel.elements ?? {}), [kind]: "" } };
    let ok = false;
    try { ok = buildFailures(resolve(model, alt)).length === 0; } catch { ok = false; }
    if (ok) return { kind: "element", fields: [], text: "С выбранным элементом чертёж не строится. Попробуйте другой вариант или «без элемента»." };
  }
  return { kind: "engine", fields: [], text: "" };
}

/** Проверка выбора при добавлении в корзину: строится ли чертёж, и каким он будет после нормализации. */
export function checkSelection(model, sel = {}) {
  const r = resolve(model, sel);
  const failures = buildFailures(r);
  const ru = (n) => String(round1(n)).replace(".", ","); // по-русски: запятая; 1 мм точности, без 1.0639999999999983
  const f = r.figure;
  const parts = [f ? `размер ${f.id}` : `рост ${r.height}, ОГ ${r.bust}, свои мерки`];
  // что покупатель изменил: прибавки со своим значением и опции не по умолчанию — чтобы строки в корзине отличались
  for (const e of r.eases) if (e.value !== null && e.value !== undefined && e.value !== e.default) parts.push(`${e.title} ${ru(e.value)}${e.unit ? " " + e.unit.replace(/^\s*/, "") : ""}`);
  for (const o of optionList(r.ch, r.base, model)) {
    if (o.default === undefined || o.value === o.default) continue;
    const lab = o.values?.find((v) => v.value === o.value)?.label ?? o.value;
    parts.push(`${o.title}: ${lab}`);
  }
  for (const [kind, id] of Object.entries(r.attached)) {
    const el = (model.elements?.[kind] ?? []).find((x) => x.id === id);
    if (el && r.base.attached?.[kind] !== undefined) parts.push(el.name);
  }
  for (const role of ELEMENT_ROLES) {
    if ((model.elements?.[role.kind] ?? []).length && !r.attached[role.kind] && model.mode !== "ready") parts.push(NONE_TEXT[role.kind] ?? "без элемента");
  }
  const summary = parts.join(", ");
  return {
    error: failures.length ? failures.join("\n") : null,
    selection: normalizeSelection(r), summary, debug: failures.length ? debugInfo(r, sel, model) : undefined,
    problem: failures.length ? diagnose(model, sel, r) : undefined,
  };
}

/** Детали, разложенные рядом без наложений — так же, как в образце и в файлах для покупателя. */
function laidOut(raw, maxWidth = 150) {
  const xf = leko.arrangePieces(raw, { allowance: true, maxWidth });
  const keys = leko.pieceKeys(raw);
  return raw.map((pc, i) => { const t = xf[keys[i]]; return t ? leko.shiftPiece(pc, t.dx, t.dy) : pc; });
}

/** Для образца: ширина ряда подбирается так, чтобы детали как можно крупнее поместились в рамку образца (без пустых полей). */
function previewLayout(raw) {
  let best = null;
  for (const w of [45, 60, 80, 100, 125, 150, 190, 240]) {
    const p = laidOut(raw, w);
    const sc = leko.autoFitScale({}, { pieces: p, width: 1000, height: 800, padding: 30 });
    if (!best || sc > best.sc * 1.001) best = { sc, p };
  }
  return best.p;
}

/** Файлы для покупателя после оплаты: полноразмерные лекала с припусками, без водяного знака образца. */
const here = dirname(fileURLToPath(import.meta.url));
let fontCache = null;
/** Шрифт DejaVu Sans для русских надписей в PDF (лежит рядом с сервисом, свободная лицензия). */
function pdfFont() {
  if (fontCache === null) {
    try {
      fontCache = {
        regular: new Uint8Array(readFileSync(join(here, "..", "fonts", "DejaVuSans.ttf"))),
        bold: new Uint8Array(readFileSync(join(here, "..", "fonts", "DejaVuSans-Bold.ttf"))),
        deflate: (b) => new Uint8Array(deflateSync(b)),
      };
    } catch { fontCache = undefined; } // без шрифта надписи в PDF будут латиницей
  }
  return fontCache;
}

export function buildFiles(model, sel = {}, { title = "", stamp = "" } = {}) {
  const r = resolve(model, sel);
  const failures = buildFailures(r);
  if (failures.length) return { error: failures.join("\n"), debug: debugInfo(r, sel, model) };
  const pieces = laidOut(r.ch.pieces);
  const size = r.figure?.id ?? `рост ${r.height}, ОГ ${r.bust}`; // свои мерки — типового размера нет
  const o = { allowance: r.withAllowance, title, stamp, size, font: pdfFont() };
  const b64 = (u8) => Buffer.from(u8).toString("base64");
  const text = (t) => Buffer.from(t, "utf8").toString("base64");
  return {
    error: null,
    files: [
      { kind: "pdfA4", mime: "application/pdf", data: b64(leko.exportPdfA4(pieces, o)) },
      { kind: "pdfA3", mime: "application/pdf", data: b64(leko.exportPdfA3(pieces, o)) },
      { kind: "pdfA0", mime: "application/pdf", data: b64(leko.exportPdfA0(pieces, o)) },
      { kind: "pdf", mime: "application/pdf", data: b64(leko.exportPdf(pieces, o)) },
      { kind: "aama", mime: "application/dxf", data: text(leko.exportDxf(pieces, { ...o, target: "aama" })) },
      { kind: "spec", mime: "application/pdf", data: b64(leko.exportSpecPdf(pieces, o)) },
    ],
  };
}

export function previewSvg(model, sel = {}, { prev = null } = {}) {
  const r = resolve(model, sel);
  const form = () => describe(model, sel, r);
  const failures = [];
  if (r.ch.own.ошибка) failures.push(errText(r.base.name, r.ch.own.ошибка, r.base.script));
  for (const e of r.ch.elements) if (e.result.ошибка) failures.push(errText(`${e.role} «${e.c.name}»`, e.result.ошибка, e.c.script));
  const raw = r.ch.pieces;
  if (process.env.SK_DEBUG_PIECES) console.error(JSON.stringify({ pieces: raw.map((p) => p.name), elements: r.ch.elements.map((e) => ({ role: e.role, name: e.c.name, err: e.result.ошибка || null, pieces: (e.result.pieces || []).map((p) => p.name) })) }));
  if (failures.length || !raw.length) {
    return { error: failures.length ? failures.join("\n") : "Построение не дало ни одной детали", problem: diagnose(model, sel, r), svg: null, describe: form(), debug: debugInfo(r, sel, model) };
  }
  // «Что изменилось»: сравниваем геометрию деталей с прежним выбором (по координатам построения, без раскладки)
  let changed = null;
  if (prev && typeof prev === "object") {
    try {
      const r0 = resolve(model, prev);
      const curKeys = leko.pieceKeys(raw), pvKeys = leko.pieceKeys(r0.ch.pieces);
      const pvSig = new Map(r0.ch.pieces.map((p, i) => [pvKeys[i], pieceGeometrySig(p)]));
      changed = [];
      raw.forEach((p, i) => { if (pvSig.get(curKeys[i]) !== pieceGeometrySig(p)) changed.push(p.name); });
    } catch { changed = null; }
  }
  // детали раскладываем рядом, без наложений (в студии они лежат «как на чертеже»)
  const pieces = previewLayout(raw);
  const PAD = 24; // поля вокруг чертежа, px
  const scale = leko.autoFitScale({}, { pieces, width: 1000, height: 800, padding: PAD });
  // детали в образце повёрнуты по долевой — как в файлах для покупателя
  const keys = leko.pieceKeys(pieces);
  const pieceTransforms = Object.fromEntries(pieces.map((p, i) => [keys[i], { dx: 0, dy: 0, angle: leko.grainTurn(p) }]));
  const seamRu = String(Math.round((r.seam ?? 0) * 10) / 10).replace(".", ",");
  let svg = leko.renderScriptSvg({}, {
    pieces, pieceTransforms, scale, showLabels: false, showPoints: false, showAllowance: r.withAllowance, margin: 0, padding: PAD, width: 1, height: 1, // рамка по размеру деталей, а не фиксированная
    allowanceLabel: r.withAllowance && r.seam > 0 ? `припуск ${seamRu} см` : null,
  });
  svg = svg.replace(/ data-var="[^"]*"/g, "").replace(/ class="sv-item"/g, "").replace(/ style="cursor:pointer"/g, "")
    .replace(/<circle [^>]*\br="(?:14|7)"[^>]*\/>/g, ""); // ручки перетаскивания деталей из студии
  const m = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  const w = m ? +m[1] : 1000, h = m ? +m[2] : 800;
  // водяной знак — первым слоем внутри svg, чтобы оказаться под контурами деталей
  svg = svg.replace(/^(<svg[^>]*>)/, `$1${watermarkLayer(w, h, WATERMARK)}`);
  return { error: null, svg, width: w, height: h, changed, describe: form() };
}


/**
 * Картинки значений опции: для каждого значения строим чертёж и рисуем контур переда/спинки —
 * верх (горловины) или низ (форма низа). Так же показывает варианты панель «Рисунок» в мастерской.
 */

/** Линия низа: короткая дуга между крайними боковыми точками нижней части детали. */
function hemArcOf(pts) {
  if (!pts || pts.length < 8) return null;
  const ys = pts.map((q) => q.y), ymax = Math.max(...ys), ymin = Math.min(...ys);
  const cut = ymax - (ymax - ymin) * 0.35;
  let li = -1, ri = -1;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].y < cut) continue;
    if (li < 0 || pts[i].x < pts[li].x) li = i;
    if (ri < 0 || pts[i].x > pts[ri].x) ri = i;
  }
  if (li < 0 || ri < 0 || li === ri) return null;
  const n = pts.length;
  const arc = (i, j) => { const out = []; for (let k = i; ; k = (k + 1) % n) { out.push(pts[k]); if (k === j) break; } return out; };
  const A = arc(li, ri), B = arc(ri, li);
  return A.length <= B.length ? A : B;
}
/** Вырез горловины: короткая дуга контура между двумя верхними точками (линия плеч). */
function neckArcOf(pts) {
  if (!pts || pts.length < 8) return null;
  const n = pts.length;
  let a = 0;
  for (let i = 1; i < n; i++) if (pts[i].y < pts[a].y) a = i;
  const xs = pts.map((q) => q.x), xmin = Math.min(...xs), xmax = Math.max(...xs);
  let b = -1, bestY = Infinity;
  for (let i = 0; i < n; i++) {
    if (Math.abs(pts[i].x - pts[a].x) < (xmax - xmin) * 0.15) continue;
    if (pts[i].y < bestY) { bestY = pts[i].y; b = i; }
  }
  if (b < 0) return null;
  const arc = (i, j) => { const out = []; for (let k = i; ; k = (k + 1) % n) { out.push(pts[k]); if (k === j) break; } return out; };
  const A = arc(a, b), B = arc(b, a);
  return A.length <= B.length ? A : B;
}

export function variantThumbs(model, sel = {}, { option, piece = "front", part = "top", size = 84 } = {}) {
  const base = resolve(model, sel);
  const opt = optionList(base.ch, base.base, model).find((o) => o.name === option);
  if (!opt || !opt.values || opt.values.length < 2) return { error: "no values" };
  const ptsOf = (p) => {
    if (!p) return null;
    const src = p.outline.points;
    const step = src.length > 160 ? 2 : 1;
    const out = [];
    for (let i = 0; i < src.length; i += step) out.push({ x: Math.round(src[i].x * 10) / 10, y: Math.round(src[i].y * 10) / 10 });
    return out;
  };
  const items = [];
  for (const v of opt.values) {
    let front = null, back = null, ok = false;
    try {
      const r = resolve(model, { ...sel, options: { ...(sel.options || {}), [option]: v.value } });
      const failed = !!(r.ch.own.ошибка || r.ch.elements.some((e) => e.result.ошибка));
      const pieces = r.ch.pieces || [];
      front = ptsOf(pieces.find((p) => /перед|front/i.test(p.name)));
      back = ptsOf(pieces.find((p) => /спинк|back/i.test(p.name)));
      ok = !failed && !!(front || back);
    } catch { ok = false; }
    items.push({ value: v.value, label: v.label, front, back, ok });
  }
  const lists = [];
  for (const it of items) if (it.ok) {
    if (piece !== "back" && it.front) lists.push(it.front);
    if (piece !== "front" && it.back) lists.push(it.back);
  }
  if (!lists.length) return { error: "no pieces" };
  const all = lists.flat();
  const x0 = Math.min(...all.map((p) => p.x)), x1 = Math.max(...all.map((p) => p.x));
  // Окно — объединение «своих» окон каждого варианта: у короткого низа подол выше общего,
  // и при общем окне он бы не попал в кадр.
  let wy0 = Infinity, wy1 = -Infinity;
  for (const it of items) {
    if (!it.ok) continue;
    const pts = [];
    if (piece !== "back" && it.front) pts.push(...it.front);
    if (piece !== "front" && it.back) pts.push(...it.back);
    if (!pts.length) continue;
    const a = Math.min(...pts.map((p) => p.y)), b = Math.max(...pts.map((p) => p.y));
    const hh = Math.max(10, (b - a) * (part === "bottom" ? 0.3 : 0.42));
    if (part === "bottom") { wy0 = Math.min(wy0, b - hh); wy1 = Math.max(wy1, b); }
    else { wy0 = Math.min(wy0, a); wy1 = Math.max(wy1, a + hh); }
  }
  if (!Number.isFinite(wy0)) return { error: "no pieces" };
  const win = { x0, x1, y0: wy0, y1: wy1 };
  const two = piece === "hem";
  const S = Math.max(48, Math.min(120, Math.round(size)));
  const W = two ? S * 2 : S;
  const k = (S - 8) / Math.max(win.x1 - win.x0, win.y1 - win.y0, 1);
  const cw = (win.x1 - win.x0) * k, ch = (win.y1 - win.y0) * k;
  const ox = Math.max(0, (S - cw) / 2), oy = Math.max(0, (S - ch) / 2);
  const path = (pts, dx, dy) => (pts ? pts.map((p, i) => `${i ? "L" : "M"}${(dx + (p.x - win.x0) * k).toFixed(1)} ${(dy + (p.y - win.y0) * k).toFixed(1)}`).join(" ") + "Z" : "");
  // Общая рамка всех вариантов: по ней сайт накладывает линию горловины на скетч
  // (viewBox = рамка детали, поэтому картинка ложится на силуэт один в один).
  const gb = (() => {
    const pts = lists.flat();
    return { x0: Math.min(...pts.map((q) => q.x)), y0: Math.min(...pts.map((q) => q.y)), x1: Math.max(...pts.map((q) => q.x)), y1: Math.max(...pts.map((q) => q.y)) };
  })();
  // Общая рамка выреза/низа для ВСЕХ значений: иначе каждый вариант растягивался бы
  // в свой прямоугольник и глубина у всех была бы одинаковой.
  const unionBox = (arcs) => {
    const all = arcs.filter((a) => a && a.length).flat();
    if (!all.length) return null;
    return {
      x0: Math.min(...all.map((q) => q.x)), y0: Math.min(...all.map((q) => q.y)),
      x1: Math.max(...all.map((q) => q.x)), y1: Math.max(...all.map((q) => q.y))
    };
  };
  const neckArcsF = items.map((it) => (it.front ? neckArcOf(it.front) : null));
  const neckArcsB = items.map((it) => (it.back ? neckArcOf(it.back) : null));
  const hemArcsF = items.map((it) => (it.front ? hemArcOf(it.front) : null));
  const hemArcsB = items.map((it) => (it.back ? hemArcOf(it.back) : null));
  const nbF = unionBox(neckArcsF), nbB = unionBox(neckArcsB), hbF = unionBox(hemArcsF), hbB = unionBox(hemArcsB);
  const drawn = items.map((it, idx) => {
    if (!it.ok) return { value: it.value, label: it.label, ok: false, svg: "" };
    const clip = `v${idx}`;
    if (!two) {
      const p = piece === "back" ? it.back : it.front;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}"><path d="${path(p, ox, oy)}" fill="#eef4f0" stroke="#2f6f4f" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
      // Наложение на скетч: контур детали, обрезанный окном горловины/низа, в координатах детали
      const svgPiece = p ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${gb.x0} ${gb.y0} ${gb.x1 - gb.x0} ${gb.y1 - gb.y0}" preserveAspectRatio="none"><clipPath id="${clip}w"><rect x="${win.x0}" y="${win.y0}" width="${win.x1 - win.x0}" height="${win.y1 - win.y0}"/></clipPath><path d="${path(p, 0, 0)}" clip-path="url(#${clip}w)" fill="none" stroke="#2f6f4f" stroke-width="1.2" vector-effect="non-scaling-stroke"/></svg>` : "";
      // Только область горловины (viewBox = окно показа) — это кладут на скетч по калибровке из мастерской
      const svgBand = p ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${win.x0} ${win.y0} ${win.x1 - win.x0} ${win.y1 - win.y0}" preserveAspectRatio="none"><path d="${path(p, 0, 0)}" fill="none" stroke="#2f6f4f" stroke-width="1.2" vector-effect="non-scaling-stroke"/></svg>` : "";
      // Только линия выреза (без плеч и пройм): её и кладут на скетч по калибровке
      const neck = p && part === "top" ? (piece === "back" ? neckArcsB[idx] : neckArcsF[idx]) : null;
      const nb = neck && neck.length ? (piece === "back" ? nbB : nbF) : null;
      const svgNeck = neck && nb ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${nb.x0} ${nb.y0} ${Math.max(0.5, nb.x1 - nb.x0)} ${Math.max(0.5, nb.y1 - nb.y0)}" preserveAspectRatio="none"><path d="${neck.map((q, i) => (i ? "L" : "M") + q.x.toFixed(1) + " " + q.y.toFixed(1)).join(" ")}" fill="none" stroke="#2f6f4f" stroke-width="1.2" vector-effect="non-scaling-stroke"/></svg>` : "";
      // Линия низа (для «формы низа»): та же логика, но нижняя дуга
      const hem = p && part === "bottom" ? hemArcOf(p) : null;
      const hb = hem && hem.length ? {
        x0: Math.min(...hem.map((q) => q.x)), y0: Math.min(...hem.map((q) => q.y)),
        x1: Math.max(...hem.map((q) => q.x)), y1: Math.max(...hem.map((q) => q.y))
      } : null;
      const hemPts = hem && hb ? hem.map((q) => [
        Number(((q.x - hb.x0) / Math.max(1e-6, hb.x1 - hb.x0)).toFixed(4)),
        Number(((q.y - hb.y0) / Math.max(1e-6, hb.y1 - hb.y0)).toFixed(4))
      ]) : null;
      const nbW = nb ? Math.max(1e-6, nb.x1 - nb.x0) : 1, nbH = nb ? Math.max(1e-6, nb.y1 - nb.y0) : 1;
      const neckPts = neck && nb ? neck.map((q) => [
        Number(((q.x - nb.x0) / nbW).toFixed(4)),
        Number(((q.y - nb.y0) / nbH).toFixed(4))
      ]) : null;
      return { value: it.value, label: it.label, ok: true, svg, svgPiece, svgBand, svgNeck, neckBox: nb, neckPts, hemPts, bbox: gb };
    }
    // Для «низа трусов» точки линии низа считаем и для переда, и для спинки
    const hemOf = (arc, box) => {
      if (!arc || arc.length < 2 || !box) return null;
      const bw = Math.max(1e-6, box.x1 - box.x0), bh = Math.max(1e-6, box.y1 - box.y0);
      return arc.map((q) => [
        Number(((q.x - box.x0) / bw).toFixed(4)),
        Number(((q.y - box.y0) / bh).toFixed(4))
      ]);
    };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${S}" viewBox="0 0 ${W} ${S}">`
      + `<clipPath id="${clip}a"><rect width="${S}" height="${S - 10}"/></clipPath><clipPath id="${clip}b"><rect x="${S}" width="${S}" height="${S - 10}"/></clipPath>`
      + `<g clip-path="url(#${clip}a)"><path d="${path(it.front, ox, oy)}" fill="#eef4f0" stroke="#2f6f4f" stroke-width="1.6" stroke-linejoin="round"/></g>`
      + `<g clip-path="url(#${clip}b)"><path d="${path(it.back, S + ox, oy)}" fill="#eef4f0" stroke="#2f6f4f" stroke-width="1.6" stroke-linejoin="round"/></g>`
      + `<text x="4" y="${S - 2}" font-size="8" font-family="sans-serif" fill="#7a8a80">перед</text>`
      + `<text x="${S + 4}" y="${S - 2}" font-size="8" font-family="sans-serif" fill="#7a8a80">спинка</text></svg>`;
    return { value: it.value, label: it.label, ok: true, svg, hemPts: hemOf(hemArcsF[idx], hbF), hemPtsBack: hemOf(hemArcsB[idx], hbB) };
  });
  return { error: null, part, piece, items: drawn };
}

// ---------------------------------------------------------------- самопроверка алгоритмов по базе типовых размеров

const SELFTEST_QUICK_FIGURES = ["164-96-104"];
/** Размеры для быстрой проверки: самый маленький, самый большой, по одному на каждую полнотную группу и стандартный 164-96-104. */
function quickFigureIds() {
  const all = STANDARD_FIGURE_GROUPS.flatMap((g) => g.figures);
  const ids = new Set(SELFTEST_QUICK_FIGURES);
  for (const g of STANDARD_FIGURE_GROUPS) {
    const f = [...g.figures].sort((a, b) => a.bust - b.bust || a.height - b.height);
    if (f.length) { ids.add(f[0].id); ids.add(f[f.length - 1].id); ids.add(f[Math.floor(f.length / 2)].id); }
  }
  return all.filter((f) => ids.has(f.id)).map((f) => f.id);
}

/** Выборы для проверки: «по умолчанию», затем по одной опции и по одному элементу (остальное по умолчанию). */
function selfTestVariants(model, figure) {
  const r0 = resolve(model, { figure });
  const out = [{ label: "по умолчанию", sel: { figure } }];
  const base = r0.base;
  for (const o of optionList(r0.ch, base, model)) {
    if (!o.values) continue;
    for (const v of o.values) {
      if (v.value === o.default) continue;
      out.push({ label: `${rbName(o.name)}=${v.value}` + (v.label !== String(v.value) ? ` (${v.label})` : ""), sel: { figure, options: { [o.name]: v.value } } });
    }
  }
  if (model.mode !== "ready") {
    for (const role of ELEMENT_ROLES) {
      const els = model.elements?.[role.kind] ?? [];
      for (const e of els) out.push({ label: `${role.title}: ${e.name}`, sel: { figure, elements: { [role.kind]: e.id } } });
      if (els.length && !(model.requiredElements ?? {})[role.kind]) out.push({ label: NONE_TEXT[role.kind] ?? "без элемента", sel: { figure, elements: { [role.kind]: "" } } });
    }
  }
  return out;
}

/**
 * Прогон модели по типовым размерам. mode: «quick» — все варианты на нескольких размерах + вариант по умолчанию на каждом из 147,
 * «full» — все варианты на всех размерах. Одинаковые ошибки сводятся в одну группу с первым примером и текстом для воспроизведения.
 */
export function selfTest(model, { mode = "quick", figures = null, timeMs = 120_000 } = {}) {
  const t0 = Date.now();
  const allIds = STANDARD_FIGURE_GROUPS.flatMap((g) => g.figures.map((f) => f.id));
  const quick = quickFigureIds();
  const figs = figures ?? (mode === "full" ? allIds : allIds);
  const groups = new Map();
  let total = 0, failed = 0, skipped = 0;
  const note = (err, label, figure, sel) => {
    failed++;
    const key = err.split("\n")[0].replace(/\d+([.,]\d+)?/g, "N").slice(0, 200);
    let g = groups.get(key);
    if (!g) {
      let repro = "";
      try { repro = reproText(resolve(model, sel), model); } catch { /* пример не воспроизвёлся */ }
      g = { error: err, count: 0, example: { figure, variant: label, repro }, cases: new Set() };
      groups.set(key, g);
    }
    g.count++;
    if (g.cases.size < 12) g.cases.add(`${figure} · ${label}`);
  };
  for (const figure of figs) {
    if (Date.now() - t0 > timeMs) { skipped++; continue; }
    const full = mode === "full" || quick.includes(figure);
    let variants;
    try { variants = full ? selfTestVariants(model, figure) : [{ label: "по умолчанию", sel: { figure } }]; }
    catch (e) { total++; note("Исключение при подготовке вариантов: " + String(e && e.message || e), "по умолчанию", figure, { figure }); continue; }
    for (const v of variants) {
      total++;
      try {
        const r = resolve(model, v.sel);
        const fl = buildFailures(r);
        if (fl.length) note(fl.join("\n"), v.label, figure, v.sel);
      } catch (e) { note("Исключение: " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join(" ") : String(e)), v.label, figure, v.sel); }
    }
  }
  return {
    model: model.id, name: model.name, title: model.shop?.title || model.name, mode, total, failed, skippedFigures: skipped, ms: Date.now() - t0,
    groups: [...groups.values()].map((g) => ({ ...g, cases: [...g.cases] })).sort((a, b) => b.count - a.count),
  };
}

/** Читаемый отчёт: что сломалось, на каких размерах и вариантах, и текст для вставки в алгоритм. */
export function selfTestText(reports) {
  const out = [];
  const bad = reports.filter((r) => r.failed > 0);
  out.push(`Проверено алгоритмов: ${reports.length}, с ошибками: ${bad.length}. Построений: ${reports.reduce((n, r) => n + r.total, 0)}, неудачных: ${reports.reduce((n, r) => n + r.failed, 0)}.`);
  for (const r of reports) {
    out.push("", "=".repeat(70), `${r.name} (${r.model}) — ${r.title}: ${r.failed ? "ОШИБКИ " + r.failed + " из " + r.total : "всё построилось (" + r.total + " построений)"}${r.skippedFigures ? `; не успели проверить размеров: ${r.skippedFigures}` : ""}`);
    r.groups.forEach((g, i) => {
      out.push("", `--- Ошибка ${i + 1} (повторяется ${g.count} раз) ---`, g.error, "", "Где случилось (размер · вариант):", ...g.cases.map((c) => "  " + c));
      if (g.count > g.cases.length) out.push(`  … и ещё ${g.count - g.cases.length}`);
      out.push("", `Первый пример: размер ${g.example.figure}, вариант «${g.example.variant}». Вставьте в начало алгоритма в VS Code:`, "", g.example.repro);
    });
  }
  return out.join("\n");
}






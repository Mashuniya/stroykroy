import type { Measurements, Eases } from "./types.js";
import * as leko from "./leko/index.js";

export type ElementKind = "base" | "sleeve" | "cuff" | "pocket" | "belt" | "collar" | "other";
/** Связь: когда опция option принимает одно из values (пусто — любое, кроме 0; option пусто — связь без условия, элемент подключён всегда), к изделию подключается элемент element (id построения). */
export interface ElementLink { id: string; option: string; values: number[]; element: string }
/** Роли, которые можно подключать к основе (порядок = порядок построения: каждый следующий видит то, что отдали предыдущие). */
export const ELEMENT_ROLES: { kind: Exclude<ElementKind, "base">; title: string; slot: string }[] = [
  { kind: "sleeve", title: "Рукав", slot: "Рукав" },
  { kind: "collar", title: "Воротник", slot: "Воротник" },
  { kind: "other", title: "Другой элемент", slot: "Другой элемент" },
];
export const KIND_TITLES: Record<ElementKind, string> = { base: "Изделие (основа)", sleeve: "Рукав", cuff: "Манжета", pocket: "Карман", belt: "Пояс", collar: "Воротник", other: "Другой элемент" };

/** То, что нужно движку, чтобы собрать изделие из основы и элементов. Студия и сервер хранят свои построения как расширение этого типа. */
export interface ChainConstruction {
  id: string;
  name: string;
  script: string;
  kind?: ElementKind;
  /** Для основы: какие элементы подключены (роль → id построения-элемента). */
  attached?: Record<string, string>;
  /** Для основы: скрытые связи «если опция = значение — подключить элемент». */
  links?: ElementLink[];
  /** Для основы: элементы, подключённые вручную сверх рукава и воротника (манжета, карман…; id построений) — всегда, без условий. */
  extra?: string[];
  /** Для основы: элементы, которые не подключать по связям «опция → элемент» (отключены вручную). */
  blocked?: string[];
  /** Для основы: не подключать элементы по связям «опция → элемент» вообще — только выбранные (рукав, воротник, вручную). */
  noLinks?: boolean;
  /** Для основы: какие опции видит пользователь (имена). Не задано — все. */
  shownOptions?: string[];
  /** Для основы: виды элементов (sleeve…), которые покупатель явно отключил («без рукава»): связи к таким элементам не подключаются. */
  suppressed?: string[];
  mode?: "constructor" | "ready";
}
type SavedConstruction = ChainConstruction;

type Run = ReturnType<typeof leko.runLekoScript>;
export type RunSettings = NonNullable<Parameters<typeof leko.runLekoScript>[5]>;
export type ExportMap = Record<string, number | string>;

export interface ElementRun {
  role: string;        // «Рукав»…
  c: SavedConstruction;
  result: Run;
  /** На сколько сдвинуты детали элемента на общем листе (весь элемент целиком) — так же сдвигаются его точки и линии построения. */
  offset?: { dx: number; dy: number };
}
export interface Chain {
  base: SavedConstruction | null;
  /** Результат самого выбранного построения (для элемента — с подставленными import_*). */
  own: Run;
  /** Что отдала основа (и предыдущие элементы). */
  exports: ExportMap;
  /** Элементы, подключённые к выбранной основе (для выбранного элемента пусто). */
  elements: ElementRun[];
  /** Для выбранного элемента: от какой основы получены значения. */
  from: SavedConstruction | null;
  /** Итоговые детали: свои + детали элементов, сдвинутые вправо от деталей основы. */
  pieces: Run["pieces"];
}

/** Связи основы: заданные дизайнером; пока не заданы — манжета подключается к опции «Низ рукава» (facing_s = манжета/окантовка). */
export function linksOf(list: SavedConstruction[], base: SavedConstruction): ElementLink[] {
  if (base.mode === "ready") return []; // готовое изделие: ничего не подключается
  if (base.links) return base.links.filter((l) => list.some((c) => c.id === l.element));
  // Рукав: манжета рукава (RKM..) подключается, когда выбран «низ рукава» — манжета (1) или окантовка (2)
  if ((base.kind ?? "base") === "sleeve") {
    const cuff = list.find((c) => c.kind === "cuff");
    return cuff ? [{ id: "auto-cuff", option: "facing_s", values: [1, 2], element: cuff.id }] : [];
  }
  if ((base.kind ?? "base") !== "base") return []; // у элементов связей по умолчанию нет
  const out: ElementLink[] = [];
  const cuff = list.find((c) => c.kind === "cuff");
  if (cuff) out.push({ id: "auto-cuff", option: "facing_s", values: [1, 2], element: cuff.id });
  // Воротник/стойка VRT..: включается, когда выбрана обработка горловины — обтачка (2), окантовка (3/4), стойка (5)
  const collar = list.find((c) => c.kind === "collar");
  if (collar) out.push({ id: "auto-collar", option: "facing_t", values: [2, 3, 4, 5], element: collar.id });
  return out;
}
/** Все элементы, подключаемые связями, включая вложенные (манжета рукава и т. п.). */
export function linkedIds(list: SavedConstruction[], root: SavedConstruction, seen: Set<string> = new Set([root.id])): string[] {
  const out: string[] = [];
  for (const l of linksOf(list, root)) {
    const c = list.find((x) => x.id === l.element);
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c.id, ...linkedIds(list, c, seen));
  }
  return out;
}
const linkOn = (l: ElementLink, v: number | undefined): boolean => v !== undefined && (l.values.length ? l.values.includes(v) : v !== 0);

/** Ищет основу, к которой подключён элемент; нет такой — первую основу из списка (чтобы рукав можно было смотреть сразу). */
export function findBaseFor(list: SavedConstruction[], element: SavedConstruction): SavedConstruction | null {
  const bases = list.filter((c) => (c.kind ?? "base") === "base");
  return bases.find((b) => (b.attached && Object.values(b.attached).includes(element.id)) || linkedIds(list, b).includes(element.id) || Object.values(b.attached ?? {}).some((id) => { const s = list.find((x) => x.id === id); return !!s && linkedIds(list, s).includes(element.id); })) ?? bases.find((b) => b.attached && Object.keys(b.attached).length > 0) ?? bases[0] ?? null;
}

/** В Leko опции (пар_N, facing_s…) общие для всего изделия: выбрал у рукава «манжета» — манжета получила то же. Явно выбранное значение
 * переносится в остальные элементы цепочки с тем же именем (приоритет: выбранное построение, затем основа, затем элементы). */
function shareOptions(list: SavedConstruction[], base: SavedConstruction, currentId: string, vals: Record<string, Record<string, number>>): Record<string, Record<string, number>> {
  const slotIds = [...ELEMENT_ROLES.map((r) => base.attached?.[r.kind]), ...(base.extra ?? [])].filter((x): x is string => !!x && list.some((c) => c.id === x));
  const ids = Array.from(new Set([base.id, ...slotIds, ...linkedIds(list, base), ...slotIds.flatMap((id) => linkedIds(list, list.find((x) => x.id === id)!))]));
  const order = [currentId, ...ids.filter((i) => i !== currentId)].filter((i) => ids.includes(i));
  const shared: Record<string, number> = {};
  for (const id of order) for (const [k, v] of Object.entries(vals[id] ?? {})) if (!(k in shared)) shared[k] = v;
  const out: Record<string, Record<string, number>> = { ...vals };
  // общие опции раздаём как умолчание, но явно заданные значения построения не затираем
  // (иначе значения рукава перекрывались значениями основы ещё до запуска)
  for (const id of ids) out[id] = { ...shared, ...(vals[id] ?? {}) };
  return out;
}

/**
 * Мерки как входные значения для импортированных из LEKO скриптов.
 * В них мерка объявлена как input("rz_16", 96): без подстановки скрипт всегда считает по константе,
 * и выбранный размер не влияет на чертёж. Ключи LEKO пишет через подчёркивание: rz_16.
 */
function measurementInputs(M: Measurements, S?: RunSettings): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(M as unknown as Record<string, number>)) {
    if (typeof v === "number" && Number.isFinite(v)) out["rz_" + k.replace(/^rz_?/, "")] = v;
  }
  if (S && typeof S.height === "number" && Number.isFinite(S.height)) out.rz_1 = S.height;
  if (S && typeof S.bust === "number" && Number.isFinite(S.bust)) out.rz_16 = S.bust;
  return out;
}

function runBaseWithElements(list: SavedConstruction[], base: SavedConstruction, M: Measurements, P: Eases, vals: Record<string, Record<string, number>>, S?: RunSettings) {
  const own = leko.runLekoScript(base.script, M, P, { ...measurementInputs(M, S), ...(vals[base.id] ?? {}) }, undefined, S);
  let exports: ExportMap = { ...own.exports };
  const elements: ElementRun[] = [];
  // Опции общие: если «Низ рукава» объявил рукав, манжета получает то же значение (по умолчанию рукав — «подгиб», и манжеты нет, пока не выбрана)
  const declared: Record<string, number> = {};
  const declaredMeta = new Map<string, { title?: string; values?: unknown }>();
  for (const i of own.inputs) if (i.option) {
    declared[i.name] = i.value;
    declaredMeta.set(i.name, { title: i.title, values: i.values });
  }
  const runElement = (c: SavedConstruction, role: string) => {
    // значения, которые пользователь задал именно этому элементу (длина/тип/низ рукава):
    // основа объявляет те же опции, и её значения не должны их перекрывать
    const elVals = vals[c.id] ?? {};
    // элементы (манжета, воротник) пишут деталь только когда мы_в_мастерской = 0:
    // иначе скрипт рисует лишь точки/линии «для раскладки». Нам нужна деталь.
    const own = { ...measurementInputs(M, S), мы_в_мастерской: 0, ...elVals };
    let result = leko.runLekoScript(c.script, M, P, own, exports, S);
    // Общие опции передаём элементу, но только если это тот же параметр: у основы и элемента
    // бывают одноимённые опции с разными значениями (opt_5 — вырез горловины у основы и у воротника)
    // и служебные входы (opt_6 — вырез спинки у основы и тип воротника у воротника). Иначе
    // воротник получал чужое значение и не строил ни одной детали.
    const meta = new Map<string, { option: boolean; title?: string; values?: unknown }>();
    for (const i of result.inputs) meta.set(i.name, { option: !!i.option, title: i.title, values: i.values });
    const shared: Record<string, number> = {};
    for (const [k, v] of Object.entries(declared)) {
      if (k in elVals) continue; // пользователь задал значение элементу — не перекрываем основой
      const e = meta.get(k);
      if (!e) { shared[k] = v; continue; } // у элемента нет такого входа — общая опция
      if (!e.option) continue; // собственный служебный вход элемента — не перекрываем
      const b = declaredMeta.get(k);
      const sameValues = JSON.stringify(b?.values ?? null) === JSON.stringify(e.values ?? null);
      const sameTitle = !b?.title || !e.title || b.title === e.title;
      if (sameValues && sameTitle) shared[k] = v; // та же опция с тем же набором значений
    }
    if (Object.keys(declared).length) {
      result = leko.runLekoScript(c.script, M, P, { ...own, ...shared }, exports, S);
    }
    for (const i of result.inputs) if (i.option && !(i.name in declared)) {
      declared[i.name] = i.value;
      declaredMeta.set(i.name, { title: i.title, values: i.values });
    }
    exports = { ...exports, ...result.exports };
    elements.push({ role, c, result });
  };
  // 1) элементы, которые выбрал пользователь (рукав, воротник…)
  for (const r of ELEMENT_ROLES) {
    const id = base.attached?.[r.kind];
    const c = id ? list.find((x) => x.id === id) : undefined;
    if (c) runElement(c, r.title);
  }
  // 1а) элементы, подключённые вручную (манжета, карман…): после рукава — им нужны его export_*
  for (const id of base.extra ?? []) {
    const c = list.find((x) => x.id === id);
    if (c && c.id !== base.id && !elements.some((e) => e.c.id === c.id)) runElement(c, KIND_TITLES[c.kind ?? "other"] ?? "Элемент");
  }
  // 2) скрытые связи: «если опция = значение — подключить элемент» (манжета, карманы, пояс…), в том числе вложенные: у элемента свои связи.
  //    Опцию смотрим по тому, что объявили основа и уже подключённые элементы
  const processLinks = (owner: SavedConstruction, depth = 0) => {
    if (depth > 6) return;
    for (const l of linksOf(list, owner)) {
      const c = list.find((x) => x.id === l.element);
      if (!c || elements.some((e) => e.c.id === c.id) || c.id === base.id) continue;
      if (base.blocked?.includes(c.id)) continue; // отключён вручную
      // элемент этого вида уже выбран вручную (например, другая манжета) — связь не добавляет второй
      if (c.kind && c.kind !== "base" && elements.some((e) => e.c.kind === c.kind)) continue;
      if (c.kind && base.suppressed?.includes(c.kind)) continue; // покупатель выбрал «без рукава» — связь без условия рукав не возвращает
      // значение опции смотрим у владельца связи (у рукава «низ рукава» = манжета/окантовка),
      // потом у основы, потом уже объявленные опции
      const v = vals[owner.id]?.[l.option] ?? vals[base.id]?.[l.option] ?? declared[l.option];
      if (!l.option || linkOn(l, v)) {
        // связь передаёт элементу своё значение (низ рукава = манжета → манжета получает facing_s = 1,
        // иначе ей доставалось значение основы 0 и она не записывала деталь)
        if (l.option && typeof v === "number") vals[c.id] = { ...(vals[c.id] ?? {}), [l.option]: v };
        runElement(c, KIND_TITLES[c.kind ?? "other"] ?? "Элемент");
        processLinks(c, depth + 1);
      }
    }
  };
  if (!base.noLinks) {
    for (const e of [...elements]) processLinks(e.c, 1);
    processLinks(base);
  }
  return { own, exports, elements };
}

export function runChain(list: SavedConstruction[], current: SavedConstruction, M: Measurements, P: Eases, valsIn: Record<string, Record<string, number>>, S?: RunSettings): Chain {
  const baseForShare = (current.kind ?? "base") === "base" ? current : findBaseFor(list, current);
  const vals = baseForShare ? shareOptions(list, baseForShare, current.id, valsIn) : valsIn;
  // рукав и обработка проймы несовместимы: при выбранном рукаве обработка проймы = 0
  if (baseForShare && (current.kind ?? "base") === "base" && baseForShare.attached?.sleeve) {
    vals[current.id] = { ...(vals[current.id] ?? {}), facing_s: 0 };
  }
  if ((current.kind ?? "base") === "base") {
    const { own, exports, elements } = runBaseWithElements(list, current, M, P, vals, S);
    let pieces = own.pieces;
    const used = new Set(own.pieces.map((p) => p.name));
    let right = leko.pieceBounds(own.pieces);
    for (const e of elements) {
      // элемент кладём целиком (детали как в его построении) правее всего, что уже лежит на листе, верхними краями вровень:
      // тогда его точки и линии построения сдвигаются на тот же вектор и ложатся на детали
      const b = leko.pieceBounds(e.result.pieces);
      const dx = right && b ? right.maxX + 6 - b.minX : 0;
      const dy = right && b ? right.minY - b.minY : 0;
      e.offset = { dx, dy };
      for (const pc of e.result.pieces) {
        const name = used.has(pc.name) ? `${pc.name} · ${e.c.name}` : pc.name;
        used.add(name);
        const moved = leko.shiftPiece(pc, dx, dy, name);
        pieces = [...pieces, moved];
        const nb = leko.pieceBounds([moved]);
        if (nb) right = right ? { ...right, maxX: Math.max(right.maxX, nb.maxX) } : nb;
      }
    }
    return { base: current, own, exports, elements, from: null, pieces };
  }
  const base = findBaseFor(list, current);
  let imported: ExportMap = {};
  let inChain: ElementRun | undefined;
  if (base) {
    // значения, которые к этому элементу отдали основа и элементы, подключённые раньше него
    const b = runBaseWithElements(list, base, M, P, vals, S);
    imported = { ...b.own.exports };
    for (const e of b.elements) {
      if (e.c.id === current.id) { inChain = e; break; }
      imported = { ...imported, ...e.result.exports };
    }
  }
  const own = inChain ? inChain.result : leko.runLekoScript(current.script, M, P, { ...measurementInputs(M, S), ...(vals[current.id] ?? {}) }, imported, S);
  return { base: null, own, exports: imported, elements: [], from: base, pieces: own.pieces };
}

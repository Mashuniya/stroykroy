import type { Point } from "@stroykroy/pattern-engine";
import { normalizeName, type GradingPath, type GradingPiece } from "./gradingModel";

/**
 * Раскладка «как собрали изделие» для заказа 52-170.
 * Координаты — в системе листа 52-го комплекта (до перевода в страницы/экспорт).
 * Это именно сборка для просмотра: перед наложен запахом, спинка и юбка спинки — две
 * зеркальные половины, рукав стоит справа, обтачки и внутренние пояса — на своих местах.
 * Припуски (outer) в просмотр не входят; показывается линия шва и внутренние линии.
 */
export interface AssemblyCopy {
  key: string;
  label: string;
  stroke: string;
  fill?: string;
  fillOpacity?: number;
  paths: GradingPath[];
  /** Индекс линии шва в paths — её рисуем толще и заливаем. */
  strong: number;
}

export interface AssemblyView {
  copies: AssemblyCopy[];
  missing: string[];
}

const X0 = 48.641732013888884;
const DX_FRONT_SKIRT = -12.57232619444444;
const LF_MIN_X = 34.35201833333333;
const LF_MAX_X = 88.00913027777777;
const LF_MIN_Y = 104.02613391666667;
const LF_MAX_Y = 178.89816547222222;
const FRONT_BELT_CX = 38.61944411111111;
const FRONT_BELT_CY = 10.89570041666668;
const FRONT_BELT_DX = 10.022287902777776;
const FRONT_BELT_DY = 92.136718;
const BACK_MIN_X = 1.1795301388888888;
const BACK_MAX_X = 27.66838933333333;
const BACK_MIN_Y = 22.872283722222235;
const BACK_MAX_Y = 65.37590288888889;
const BACK_BELT_DX = -21.001025152777775;
const BACK_BELT_DY = 49.61134427777776;
const BACK_SKIRT_DY = -31.718213944444443;
const OFFSET_BACK_X = 113.62935508525567;
const OFFSET_BACK_Y = 33.68979369444443;
const SLEEVE_OFF_X = 151.48597697606692;
const SLEEVE_OFF_Y = 58.79980302777778;
const SLEEVE_MAX_Y = 54.38771472222222;
const SLEEVE_MIN_X = 33.561471555555556;
const FRONT_FACING_X = 39.71769053;
const FRONT_FACING_Y = 164.97606886;
const BACK_FACING_X = 77.34242929;
const BACK_FACING_Y = 21.68270294;
const INNER_FRONT_BELT_X = -16.91504357;
const INNER_FRONT_BELT_Y = 99.10284953;
const INNER_BACK_BELT_X = 21.25;
const INNER_BACK_BELT_Y = 71.52;

// X центральной линии спинки после поворота на 180°, как функция Y.
// Снято с линии шва спинки 52-го; нужно только для выпрямления середины при чтении.
const XS: ReadonlyArray<readonly [number, number]> = [[27.55087, 1.17953], [30.78151, 1.18983], [32.80192, 1.22758], [37.7592, 1.39709], [45.35204, 2.14284], [49.59047, 2.6587], [58.25646, 3.69424], [63.06395, 4.05467], [65.3759, 4.14225]];
// То же для юбки спинки (в исходных координатах листа).
const XS2: ReadonlyArray<readonly [number, number]> = [[102.74634, 8.85876], [104.29187, 8.68346], [106.57479, 8.38711], [108.37242, 8.08866], [109.01432, 7.96257], [112.39389, 7.21215], [114.23882, 6.83427], [115.70443, 6.60276], [116.4986, 6.5125], [118.04402, 6.39702], [120.63329, 6.30465], [150.42637, 6.84341], [151.92639, 6.87386], [176.92659, 7.32117]];

function interp(table: ReadonlyArray<readonly [number, number]>, y: number): number {
  if (!table.length) return 0;
  if (y <= table[0][0]) return table[0][1];
  if (y >= table[table.length - 1][0]) return table[table.length - 1][1];
  for (let i = 1; i < table.length; i++) {
    const [y1, x1] = table[i];
    if (y <= y1) {
      const [y0, x0] = table[i - 1];
      return y1 === y0 ? x1 : x0 + ((x1 - x0) * (y - y0)) / (y1 - y0);
    }
  }
  return table[table.length - 1][1];
}

/**
 * Система координат собранного изделия, в которой заданы GRADING_POINTS:
 * для переда — верхняя полочка без поворота, для спинки/юбки спинки — половина 1,
 * для юбки переда — единственная копия, для рукава — единственная копия.
 * Это ровно те преобразования, которые применяет assembleOrder2.
 */
export type AssemblyPlacementKey = "front" | "back" | "frontSkirt" | "backSkirt" | "sleeve";

export function assemblyPlacementTransform(key: AssemblyPlacementKey): (p: Point) => Point {
  switch (key) {
    case "front":
      return (p) => ({ x: p.x, y: p.y });
    case "frontSkirt":
      return (p) => ({ x: LF_MIN_X + LF_MAX_X - p.x + DX_FRONT_SKIRT, y: LF_MIN_Y + LF_MAX_Y - p.y });
    case "backSkirt":
      return (p) => {
        const y = p.y + BACK_SKIRT_DY;
        const x = p.x - interp(XS2, p.y);
        return { x: x + OFFSET_BACK_X, y: y + OFFSET_BACK_Y };
      };
    case "back":
      return (p) => {
        const y = BACK_MIN_Y + BACK_MAX_Y - p.y;
        const x = BACK_MIN_X + BACK_MAX_X - p.x - interp(XS, y);
        return { x: x + OFFSET_BACK_X, y: y + OFFSET_BACK_Y };
      };
    case "sleeve":
      return (p) => ({ x: SLEEVE_MAX_Y - p.y + SLEEVE_OFF_X, y: p.x - SLEEVE_MIN_X + SLEEVE_OFF_Y });
  }
}

/**
 * Смещение на листе 52 (target − aligned source) в систему собранной копии.
 * Точка basePoint задана в координатах листа 52.
 */
export function deltaToAssembly(key: AssemblyPlacementKey, basePoint: Point, sheetDelta: Point): Point {
  const f = assemblyPlacementTransform(key);
  const p = f(basePoint);
  const s = f({ x: basePoint.x - sheetDelta.x, y: basePoint.y - sheetDelta.y });
  return { x: p.x - s.x, y: p.y - s.y };
}

/**
 * Обратное преобразование: Δ в координатах собранной копии → Δ на листе 52.
 * Для спинки и юбки спинки поперечная координата зависит от продольной через
 * interp(XS…), поэтому здесь точная формула, а не просто поворот вектора.
 */
export function sheetDeltaFromAssembly(key: AssemblyPlacementKey, basePoint: Point, assembledDelta: Point): Point {
  switch (key) {
    case "front":
      return { x: assembledDelta.x, y: assembledDelta.y };
    case "frontSkirt":
      return { x: -assembledDelta.x, y: -assembledDelta.y };
    case "sleeve":
      return { x: assembledDelta.y, y: -assembledDelta.x };
    case "backSkirt": {
      const dy = assembledDelta.y;
      const dx = assembledDelta.x + interp(XS2, basePoint.y) - interp(XS2, basePoint.y - dy);
      return { x: dx, y: dy };
    }
    case "back": {
      const dy = -assembledDelta.y;
      const Y = BACK_MIN_Y + BACK_MAX_Y - basePoint.y;
      const dx = -assembledDelta.x - interp(XS, Y) + interp(XS, Y + dy);
      return { x: dx, y: dy };
    }
  }
}

type Kind = "front" | "back" | "frontSkirt" | "backSkirt" | "sleeve" | "frontBelt" | "backBelt" | "frontFacing" | "backFacing" | "innerFrontBelt" | "innerBackBelt";

function classify(name: string): Kind | null {
  const n = normalizeName(name);
  if (n.includes("ярлык") || n.includes("вытачек") || n.includes("проверка")) return null;
  if (n.startsWith("нижняя часть переда")) return "frontSkirt";
  if (n.startsWith("нижняя часть спинки")) return "backSkirt";
  if (n.startsWith("обтачка горловины спинки")) return "backFacing";
  if (n.startsWith("обтачка горловины переда")) return "frontFacing";
  if (n.startsWith("внутренний пояс переда")) return "innerFrontBelt";
  if (n.startsWith("внутренний пояс спинки")) return "innerBackBelt";
  if (n.startsWith("пояс переда")) return "frontBelt";
  if (n.startsWith("пояс спинки")) return "backBelt";
  if (n.startsWith("рукав")) return "sleeve";
  if (n.startsWith("спинка")) return "back";
  if (n.startsWith("перед")) return "front";
  return null;
}

const REQUIRED: [Kind, string][] = [
  ["front", "перед"], ["back", "спинка"], ["frontSkirt", "юбка переда"], ["backSkirt", "юбка спинки"],
  ["sleeve", "рукав"], ["frontBelt", "пояс переда"], ["backBelt", "пояс спинки"],
  ["frontFacing", "обтачка горловины переда"], ["backFacing", "обтачка горловины спинки"],
  ["innerFrontBelt", "внутренний пояс переда"], ["innerBackBelt", "внутренний пояс спинки"],
];

function withoutOuter(piece: GradingPiece): { paths: GradingPath[]; strong: number } {
  const ids = piece.paths.map((_, i) => i).filter((i) => i !== piece.outer);
  const strong = piece.seam === null ? -1 : ids.indexOf(piece.seam);
  return { paths: ids.map((i) => piece.paths[i]), strong };
}

function cloneMapped(paths: GradingPath[], f: (p: Point) => Point): GradingPath[] {
  return paths.map((p) => ({ ...p, points: p.points.map(f) }));
}

/**
 * Возвращает все видимые копии деталей в собранном виде.
 * Для переда и спинки — по две полочки/половины, для юбки спинки — две половины.
 */
export function assembleOrder2(pieces: GradingPiece[]): AssemblyView {
  const found = new Map<Kind, GradingPiece>();
  for (const p of pieces) {
    const k = classify(p.name);
    if (k && !found.has(k)) found.set(k, p);
  }
  const missing = REQUIRED.filter(([k]) => !found.has(k)).map(([, s]) => s);
  const copies: AssemblyCopy[] = [];
  let n = 0;

  const put = (kind: Kind, suffix: string, label: string, stroke: string, fill: string | undefined, f: (p: Point) => Point, fillOpacity?: number) => {
    const piece = found.get(kind);
    if (!piece) return;
    const kept = withoutOuter(piece);
    copies.push({
      key: `${kind}:${suffix}:${n++}`, label, stroke, fill, fillOpacity,
      paths: cloneMapped(kept.paths, f), strong: kept.strong,
    });
  };

  if (found.has("frontSkirt")) {
    put("frontSkirt", "skirt", "юбка переда", "#3f6f4c", "#eaf4e6", (p) => ({ x: LF_MIN_X + LF_MAX_X - p.x + DX_FRONT_SKIRT, y: LF_MIN_Y + LF_MAX_Y - p.y }));
  }
  if (found.has("front")) {
    put("front", "under", "перед — нижняя полочка", "#426895", "#dce9fa", (p) => ({ x: 2 * X0 - p.x, y: p.y }));
    put("front", "over", "перед — верхняя полочка", "#2c4e70", "#fff4dd", (p) => p);
  }
  if (found.has("backSkirt")) {
    const tr = (p: Point) => { const y = p.y + BACK_SKIRT_DY; const x = p.x - interp(XS2, p.y); return { x, y }; };
    put("backSkirt", "l", "юбка спинки — половина 1", "#3f6f4c", "#eaf4e6", (p) => { const q = tr(p); return { x: q.x + OFFSET_BACK_X, y: q.y + OFFSET_BACK_Y }; });
    put("backSkirt", "r", "юбка спинки — половина 2", "#3f6f4c", "#eaf4e6", (p) => { const q = tr(p); return { x: -q.x + OFFSET_BACK_X, y: q.y + OFFSET_BACK_Y }; });
  }
  if (found.has("back")) {
    const tr = (p: Point) => {
      const y = BACK_MIN_Y + BACK_MAX_Y - p.y;
      const x = BACK_MIN_X + BACK_MAX_X - p.x - interp(XS, y);
      return { x, y };
    };
    put("back", "l", "спинка — половина 1", "#426895", "#e7eff8", (p) => { const q = tr(p); return { x: q.x + OFFSET_BACK_X, y: q.y + OFFSET_BACK_Y }; });
    put("back", "r", "спинка — половина 2", "#426895", "#e7eff8", (p) => { const q = tr(p); return { x: -q.x + OFFSET_BACK_X, y: q.y + OFFSET_BACK_Y }; });
  }
  if (found.has("sleeve")) {
    put("sleeve", "sleeve", "рукав", "#5c4b80", "#f1ecf8", (p) => ({ x: SLEEVE_MAX_Y - p.y + SLEEVE_OFF_X, y: p.x - SLEEVE_MIN_X + SLEEVE_OFF_Y }));
  }
  if (found.has("frontBelt")) {
    put("frontBelt", "b", "пояс переда", "#a86600", "#ffdf9f", (p) => ({ x: 2 * FRONT_BELT_CX - p.x + FRONT_BELT_DX, y: 2 * FRONT_BELT_CY - p.y + FRONT_BELT_DY }));
  }
  if (found.has("backBelt")) {
    put("backBelt", "b", "пояс спинки", "#a86600", "#ffdf9f", (p) => ({ x: p.x + BACK_BELT_DX + OFFSET_BACK_X, y: p.y + BACK_BELT_DY + OFFSET_BACK_Y }));
  }
  if (found.has("backFacing")) {
    put("backFacing", "b", "обтачка горловины спинки", "#7b3f9e", "#fbf4ff", (p) => ({ x: -p.y + BACK_FACING_X + OFFSET_BACK_X, y: p.x + BACK_FACING_Y + OFFSET_BACK_Y }), 0.55);
  }
  if (found.has("frontFacing")) {
    put("frontFacing", "over", "обтачка горловины переда — полочка 1", "#7b3f9e", "#fbf4ff", (p) => ({ x: p.x + FRONT_FACING_X, y: -p.y + FRONT_FACING_Y }), 0.55);
    put("frontFacing", "under", "обтачка горловины переда — полочка 2", "#7b3f9e", "#fbf4ff", (p) => ({ x: 2 * X0 - (p.x + FRONT_FACING_X), y: -p.y + FRONT_FACING_Y }), 0.55);
  }
  if (found.has("innerFrontBelt")) {
    put("innerFrontBelt", "b", "внутренний пояс переда", "#b56ccf", undefined, (p) => ({ x: p.x + INNER_FRONT_BELT_X, y: p.y + INNER_FRONT_BELT_Y }));
  }
  if (found.has("innerBackBelt")) {
    put("innerBackBelt", "b", "внутренний пояс спинки", "#b56ccf", undefined, (p) => ({ x: -p.x + INNER_BACK_BELT_X + OFFSET_BACK_X, y: -p.y + INNER_BACK_BELT_Y + OFFSET_BACK_Y }));
  }

  return { copies, missing };
}

/** SVG всей сборки: заливка по линии шва + все внутренние линии. */
export function assemblySvg(copies: AssemblyCopy[]): string {
  if (!copies.length) return "";
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of copies) for (const p of c.paths) for (const q of p.points) {
    minX = Math.min(minX, q.x); minY = Math.min(minY, q.y); maxX = Math.max(maxX, q.x); maxY = Math.max(maxY, q.y);
  }
  if (!Number.isFinite(minX)) return "";
  const w = Math.max(0.1, maxX - minX), h = Math.max(0.1, maxY - minY), pad = Math.max(w, h) * 0.025 + 0.2;
  const vx = minX - pad, vy = minY - pad, vw = w + 2 * pad, vh = h + 2 * pad;
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx.toFixed(3)} ${vy.toFixed(3)} ${vw.toFixed(3)} ${vh.toFixed(3)}" width="100%" height="760" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Сборка изделия: все детали на своих местах">`,
    `<rect x="${vx.toFixed(3)}" y="${vy.toFixed(3)}" width="${vw.toFixed(3)}" height="${vh.toFixed(3)}" fill="#fff"/>`,
  ];
  const d = (pts: Point[], closed: boolean) => pts.map((q, j) => `${j === 0 ? "M" : "L"}${q.x.toFixed(3)} ${q.y.toFixed(2)}`).join(" ") + (closed ? " Z" : "");
  for (const c of copies) {
    if (c.fill && c.strong >= 0) {
      const p = c.paths[c.strong];
      out.push(`<path d="${d(p.points, p.closed)}" fill="${c.fill}" fill-opacity="${c.fillOpacity ?? 1}" stroke="none"/>`);
    }
    out.push(`<g fill="none" stroke="${c.stroke}" stroke-linejoin="round" stroke-linecap="round" data-assembly-copy="${c.key}">`);
    c.paths.forEach((p, i) => {
      if (p.points.length < 2) return;
      out.push(`<path d="${d(p.points, p.closed)}" stroke-width="${i === c.strong ? 2.2 : 1.05}" opacity="${i === c.strong ? 1 : 0.68}" vector-effect="non-scaling-stroke"/>`);
    });
    out.push("</g>");
  }
  out.push("</svg>");
  return out.join("");
}

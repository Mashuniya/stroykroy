/**
 * Силуэт изделия для каталога: фронтальный вид переда и спинки, собранный из контуров деталей.
 *
 * Зачем: на витрине нужен узнаваемый рисунок изделия, а не чертёж разложенных деталей.
 * Контур детали переда (полочки) — это и есть вид изделия спереди: горловина, проймы,
 * боковые швы и низ уже учтены построением, поэтому при смене опции (горловина, длина)
 * силуэт меняется сам. Детали, выкроенные «половиной» (со сгибом), достраиваются
 * зеркально; вытачки-«жучки» на контуре (узкие возвраты) убираются, чтобы не было щелей.
 *
 * Стиль: одна картинка 600×800 на светлом фоне, контур тёмный 2 px, без заливки-фото.
 * Рукава и воротники рисуются отдельно и накладываются по контрольным точкам —
 * как и было задумано (см. docs/sketch-auto.md, путь Б).
 */

export interface SketchPoint { x: number; y: number }
export interface SketchPiece {
  name: string;
  outline: { points: SketchPoint[] };
  /** Площадь детали, см² (у Piece есть; если нет — считается по контуру). */
  area?: number;
}

/** Что считаем «телом», а что обтачкой/карманом/рукавом и т. п. */
const SKIP = /обтачк|планк|карман|подзор|facing|pocket|placket|воротн|collar|рукав|sleeve|пояс|waistband|манжет|cuff|прокладк|клеев/i;
const RE = { front: /перед|front|полочк/i, back: /спинк|back/i };

export interface GarmentSketchOptions {
  /** Ширина картинки, px. */
  width?: number;
  /** Высота картинки, px. */
  height?: number;
  /** Поля внутри картинки, px. */
  padding?: number;
  /** Заливка изделия (светлая, чтобы силуэт читался на белом). */
  fill?: string;
  /** Цвет контура. */
  stroke?: string;
  /** Толщина контура, px. */
  strokeWidth?: number;
  /** Принудительно развернуть половину: true — развернуть, false — не разворачивать. */
  mirror?: { front?: boolean; back?: boolean };
}

export interface GarmentSketch {
  front: string | null;
  back: string | null;
  /** Какие детали пошли в рисунок (для подсказки в мастерской). */
  used: { front?: string; back?: string };
}

const dist = (a: SketchPoint, b: SketchPoint): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Замкнутый контур без повтора первой точки в конце. */
function openRing(pts: SketchPoint[]): SketchPoint[] {
  const v = pts.slice();
  while (v.length > 2 && dist(v[0], v[v.length - 1]) < 1e-6) v.pop();
  return v;
}

/**
 * Убирает узкие «возвраты» контура — вытачки, нарисованные как щель: точка уходит
 * внутрь и сразу возвращается. Для силуэта такие места должны быть гладким краем.
 */
export function dropContourSpikes(pts: SketchPoint[]): SketchPoint[] {
  let v = pts.slice();
  for (let pass = 0; pass < 8; pass++) {
    const n = v.length;
    if (n < 3) return v;
    const out: SketchPoint[] = [];
    let removed = 0;
    for (let i = 0; i < n; i++) {
      const a = v[(i - 1 + n) % n], b = v[i], c = v[(i + 1) % n];
      const gap = dist(a, c), dep = Math.min(dist(b, a), dist(b, c));
      // соседние точки почти совпадают, а сама точка далеко — это щель
      if (dep > 0.8 && gap < dep * 0.5 && gap < 8) { removed++; continue; }
      out.push(b);
    }
    v = out;
    if (!removed) break;
  }
  return v;
}

/** Замкнутый контур почти симметричен относительно вертикали через середину габарита. */
function isSymmetric(v: SketchPoint[]): boolean {
  const xs = v.map((p) => p.x), ys = v.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  let bad = 0, n = 0;
  for (let i = 0; i < v.length; i += 5) {
    n++;
    const mx = 2 * cx - v[i].x;
    if (!v.some((q) => Math.abs(q.x - mx) < 0.25 && Math.abs(q.y - v[i].y) < 0.3)) bad++;
  }
  return bad / Math.max(1, n) < 0.03;
}

/** Отражение точки относительно прямой через a и b. */
function reflect(p: SketchPoint, a: SketchPoint, b: SketchPoint): SketchPoint {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  return { x: 2 * (a.x + t * dx) - p.x, y: 2 * (a.y + t * dy) - p.y };
}

/** Непрерывные участки контура, лежащие у левой/правой границы габарита. */
function boundaryRuns(v: SketchPoint[], x0: number, tol: number): number[][] {
  const n = v.length;
  const inSet = new Set(v.map((p, i) => (Math.abs(p.x - x0) < tol ? i : -1)).filter((i) => i >= 0));
  const runs: number[][] = [];
  for (const i of Array.from(inSet)) {
    if (inSet.has((i - 1 + n) % n)) continue;
    const run: number[] = [];
    let j = i;
    while (inSet.has(j) && run.length < n) { run.push(j); j = (j + 1) % n; }
    runs.push(run);
  }
  return runs;
}

/** Достраивает половину до целого, отражая её относительно сгиба (участка run). */
function mirrorFromRun(v: SketchPoint[], run: number[]): SketchPoint[] {
  const n = v.length;
  const A = v[run[0]], B = v[run[run.length - 1]];
  const path: SketchPoint[] = [];
  let i = run[run.length - 1];
  do { path.push(v[i]); i = (i + 1) % n; } while (i !== run[0]);
  path.push(A);
  const P = path.reverse(); // A → B по внешнему краю (без сгиба)
  const Pm = P.map((p) => reflect(p, A, B)).reverse().slice(1);
  return P.concat(Pm);
}

/**
 * Полный контур панели: у целой детали уже есть, у выкроенной половиной — достраивается.
 * Сгиб выбирается как самый длинный непрерывный участок у левой/правой границы
 * (у половины он идёт от горловины до низа, у целой такой участок — боковой шов).
 */
export function fullPanelOutline(pts: SketchPoint[], mirror?: boolean): SketchPoint[] {
  const v = dropContourSpikes(openRing(pts));
  if (v.length < 3) return v;
  if (mirror === false) return v;
  if (mirror !== true) {
    if (isSymmetric(v)) return v;
    const xs = v.map((p) => p.x), ys = v.map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    // целая широкая панель (пальто с запахом и т. п.) — не разворачиваем
    if (w > 0.55 * h) return v;
  }
  const xs = v.map((p) => p.x), ys = v.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  const tol = Math.max(0.4, h * 0.012);
  let best: { run: number[]; span: number } | null = null;
  for (const x0 of [minX, maxX]) {
    for (const run of boundaryRuns(v, x0, tol)) {
      if (run.length < 2) continue;
      const yy = run.map((i) => v[i].y);
      const span = Math.max(...yy) - Math.min(...yy);
      if (!best || span > best.span) best = { run, span };
    }
  }
  if (!best || best.span < h * 0.45) return v; // нет длинного края — считаем целой
  return mirrorFromRun(v, best.run);
}

function areaOf(v: SketchPoint[]): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) { const a = v[i], b = v[(i + 1) % v.length]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
}

export function pickPanelPiece(pieces: SketchPiece[] | null | undefined, which: "front" | "back"): SketchPiece | undefined {
  const list = (pieces ?? []).filter((p) => RE[which].test(p.name) && !SKIP.test(p.name));
  return list.sort((a, b) => (b.area ?? areaOf(b.outline.points)) - (a.area ?? areaOf(a.outline.points)))[0];
}

/** SVG одной панели 600×800 (или своих размеров): контур изделия, светлая заливка, тёмная линия. */
function panelSvg(v: SketchPoint[], o: Required<Omit<GarmentSketchOptions, "mirror">>): string {
  const xs = v.map((p) => p.x), ys = v.map((p) => p.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
  const k = Math.min((o.width - 2 * o.padding) / Math.max(1e-6, x1 - x0), (o.height - 2 * o.padding) / Math.max(1e-6, y1 - y0));
  const ox = (o.width - (x1 - x0) * k) / 2 - x0 * k, oy = (o.height - (y1 - y0) * k) / 2 - y0 * k;
  const d = v.map((p, i) => (i ? "L" : "M") + (p.x * k + ox).toFixed(1) + " " + (p.y * k + oy).toFixed(1)).join(" ") + " Z";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.height}" viewBox="0 0 ${o.width} ${o.height}">`
    + `<path d="${d}" fill="${o.fill}" stroke="${o.stroke}" stroke-width="${o.strokeWidth}" stroke-linejoin="round"/>`
    + `</svg>`;
}

const DEFAULTS = { width: 600, height: 800, padding: 40, fill: "#f4f7f5", stroke: "#333333", strokeWidth: 2 };
type PanelStyle = { width: number; height: number; padding: number; fill: string; stroke: string; strokeWidth: number };

/**
 * Рисунок изделия спереди и сзади из деталей текущего варианта.
 * Возвращает SVG-тексты; в мастерской их растрируют в PNG, на сервере можно отдать как есть.
 */
export function garmentSketchSvg(pieces: SketchPiece[] | null | undefined, opts: GarmentSketchOptions = {}): GarmentSketch {
  const o: PanelStyle = {
    width: opts.width ?? DEFAULTS.width,
    height: opts.height ?? DEFAULTS.height,
    padding: opts.padding ?? DEFAULTS.padding,
    fill: opts.fill ?? DEFAULTS.fill,
    stroke: opts.stroke ?? DEFAULTS.stroke,
    strokeWidth: opts.strokeWidth ?? DEFAULTS.strokeWidth,
  };
  const used: GarmentSketch["used"] = {};
  const one = (which: "front" | "back"): string | null => {
    const pc = pickPanelPiece(pieces, which);
    if (!pc) return null;
    const v = fullPanelOutline(pc.outline.points, opts.mirror?.[which]);
    if (v.length < 3) return null;
    used[which] = pc.name;
    return panelSvg(v, o);
  };
  return { front: one("front"), back: one("back"), used };
}

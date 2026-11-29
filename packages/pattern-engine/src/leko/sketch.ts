/**
 * Рисунок изделия для каталога: технический эскиз (fashion flat) переда и спинки.
 *
 * Берём детали построения текущего варианта: контур переда/спинки — это вид изделия
 * (горловина, проймы, боковые швы, низ). Дополняем его тем, что делает рисунок изделием,
 * а не чертежом лекала:
 *  - вытачки рисуем линиями (они формообразующие и есть в готовом изделии, а не «щели»);
 *  - линия середины переда/спинки (штриховая) — чтобы читался вид спереди/сзади;
 *  - половину детали (сгиб) достраиваем зеркально;
 *  - контур слегка сглаживаем.
 *
 * Стиль: 600×800, белая заливка, тёмный контур 1.8 px, вытачки 1.2 px.
 * Рукава и воротники по-прежнему накладываются отдельно по контрольным точкам.
 */

export interface SketchPoint { x: number; y: number }
export interface SketchPiece {
  name: string;
  outline: { points: SketchPoint[] };
  /** Внутренние линии детали: вытачки, линии швов, надсечки. */
  inner?: { points: SketchPoint[] }[];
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
  /** Заливка изделия (по умолчанию белая — это рисунок линиями). */
  fill?: string;
  /** Цвет контура. */
  stroke?: string;
  /** Цвет вытачек (для залитого силуэта — белый). */
  dartStroke?: string;
  /** Толщина контура, px. */
  strokeWidth?: number;
  /** Рисовать вытачки. */
  darts?: boolean;
  /** Рисовать линию середины (штриховую). */
  centerLine?: boolean;
  /** Сглаживать контур (0 — не сглаживать). */
  smooth?: number;
  /** Принудительно развернуть половину: true — развернуть, false — не разворачивать. */
  mirror?: { front?: boolean; back?: boolean };
  /** Горловина: «as» — как в чертеже, «round» — провести круглую дугу через плечи и середину. */
  neckline?: { front?: "as" | "round"; back?: "as" | "round" } | "as" | "round";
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
 * Убирает узкие «возвраты» контура (вытачка нарисована как щель: точка уходит
 * внутрь и сразу возвращается) и запоминает её как вытачку — две линии от вершины
 * к краю. Так вытачка остаётся на рисунке, но не рвёт силуэт.
 */
function dropSpikesCollect(v: SketchPoint[], minDepth = 3): { points: SketchPoint[]; darts: SketchPoint[][] } {
  let pts = v.slice();
  const darts: SketchPoint[][] = [];
  for (let pass = 0; pass < 8; pass++) {
    const n = pts.length;
    if (n < 3) break;
    const out: SketchPoint[] = [];
    let removed = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
      const gap = dist(a, c), dep = Math.min(dist(b, a), dist(b, c));
      // соседние точки почти совпадают, а сама точка далеко — это щель-вытачка
      if (dep > 0.8 && gap < dep * 0.5 && gap < 8) {
        removed++;
        if (dep >= minDepth) darts.push([a, b, c]);
        continue;
      }
      out.push(b);
    }
    pts = out;
    if (!removed) break;
  }
  return { points: pts, darts };
}

/** Совместимость: только контур, без вытачек. */
export function dropContourSpikes(pts: SketchPoint[]): SketchPoint[] {
  return dropSpikesCollect(pts).points;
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

interface PanelGeometry {
  points: SketchPoint[];
  darts: SketchPoint[][];
  /** Ось середины (x) или null, если деталь несимметричная. */
  axis: number | null;
  /** По середине шов (деталей две), а не сгиб. */
  seam: boolean;
  mirrored: boolean;
}

/** Находит сгиб половины (самый длинный край у границы) и возвращает ось. */
function foldRun(v: SketchPoint[]): { run: number[]; A: SketchPoint; B: SketchPoint } | null {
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
  if (!best || best.span < h * 0.45) return null;
  return { run: best.run, A: v[best.run[0]], B: v[best.run[best.run.length - 1]] };
}

/** Достраивает половину до целого, отражая её относительно сгиба. */
function mirrorFromRun(v: SketchPoint[], run: number[], darts: SketchPoint[][]): { points: SketchPoint[]; darts: SketchPoint[][] } {
  const n = v.length;
  const A = v[run[0]], B = v[run[run.length - 1]];
  const path: SketchPoint[] = [];
  let i = run[run.length - 1];
  do { path.push(v[i]); i = (i + 1) % n; } while (i !== run[0]);
  path.push(A);
  const P = path.reverse(); // A → B по внешнему краю (без сгиба)
  const Pm = P.map((p) => reflect(p, A, B)).reverse().slice(1);
  const mirroredDarts = darts.map((d) => d.map((p) => reflect(p, A, B)));
  return { points: P.concat(Pm), darts: darts.concat(mirroredDarts) };
}

/** Вытачки, нарисованные внутри детали (замкнутая «рыбка» / узкая вертикальная линия). */
function innerDarts(piece: SketchPiece, panelWidth: number): SketchPoint[][] {
  const out: SketchPoint[][] = [];
  const box = outlineBox(piece.outline.points);
  for (const line of piece.inner ?? []) {
    const pts = line.points;
    if (pts.length < 2) continue;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    const closed = pts.length > 3 && dist(pts[0], pts[pts.length - 1]) < 0.2;
    // вытачка: узкая, вытянутая по вертикали, целиком внутри контура, не линия талии/бёдер
    if (h < 4 || w > panelWidth * 0.35 || h < w * 1.3) continue;
    if (Math.min(...xs) < box.x0 + 0.5 || Math.max(...xs) > box.x1 - 0.5) continue;
    if (Math.min(...ys) < box.y0 + 0.5 || Math.max(...ys) > box.y1 - 0.5) continue;
    out.push(closed ? pts.slice(0, -1) : pts);
  }
  return out;
}

function outlineBox(pts: SketchPoint[]): { x0: number; y0: number; x1: number; y1: number } {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Готовит контур панели: убирает щели-вытачки, достраивает половину, собирает вытачки и ось. */
export function preparePanel(piece: SketchPiece, mirror?: boolean, seam = false): PanelGeometry {
  const raw = openRing(piece.outline.points);
  const box = outlineBox(raw);
  const width = Math.max(...raw.map((p) => p.x)) - Math.min(...raw.map((p) => p.x));
  const height = Math.max(...raw.map((p) => p.y)) - Math.min(...raw.map((p) => p.y));
  const { points: clean, darts: spikeDarts } = dropSpikesCollect(raw);
  const darts = spikeDarts.concat(innerDarts(piece, width));

  let points = clean, allDarts = darts, axis: number | null = null, mirrored = false;
  if (mirror === false) return { points, darts: allDarts, axis: null, seam, mirrored };
  const symmetric = isSymmetric(clean);
  if (mirror === true || (!symmetric && width <= 0.55 * height)) {
    const fold = foldRun(clean);
    if (fold) {
      const r = mirrorFromRun(clean, fold.run, allDarts);
      points = r.points; allDarts = r.darts; mirrored = true;
      axis = (fold.A.x + fold.B.x) / 2;
    }
  }
  if (!mirrored && symmetric) axis = (box.x0 + box.x1) / 2;
  return { points, darts: allDarts, axis, seam, mirrored };
}

/** Совместимость: только полный контур. */
export function fullPanelOutline(pts: SketchPoint[], mirror?: boolean): SketchPoint[] {
  return preparePanel({ name: "", outline: { points: pts }, area: 0 }, mirror).points;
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

/** Сглаживание замкнутого контура (Чайкин): убирает угловатость плеч и низа. */
function smoothRing(v: SketchPoint[], rounds: number): SketchPoint[] {
  let pts = v;
  for (let r = 0; r < rounds; r++) {
    const out: SketchPoint[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    pts = out;
  }
  return pts;
}

/** Пересечения вертикали x=axis с контуром — для линии середины. */
function axisSpan(v: SketchPoint[], axis: number): [number, number] | null {
  const ys: number[] = [];
  for (let i = 0; i < v.length; i++) {
    const a = v[i], b = v[(i + 1) % v.length];
    if ((a.x - axis) * (b.x - axis) > 0) continue;
    if (Math.abs(a.x - b.x) < 1e-9) { ys.push(a.y, b.y); continue; }
    const t = (axis - a.x) / (b.x - a.x);
    if (t >= -1e-6 && t <= 1 + 1e-6) ys.push(a.y + t * (b.y - a.y));
  }
  if (!ys.length) return null;
  return [Math.min(...ys), Math.max(...ys)];
}

/** Дуга окружности через три точки (a → c → b), n отрезков. */
function arcThrough(a: SketchPoint, c: SketchPoint, b: SketchPoint, n = 40): SketchPoint[] | null {
  const ax = a.x, ay = a.y, bx = b.x, by = b.y, cx = c.x, cy = c.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return null;
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  const ang = (p: SketchPoint) => Math.atan2(p.y - uy, p.x - ux);
  const norm = (x: number) => (x < 0 ? x + Math.PI * 2 : x);
  const a0 = norm(ang(a)), a1 = norm(ang(b)), ac = norm(ang(c));
  const ccw = norm(a1 - a0), toC = norm(ac - a0);
  const sweep = toC <= ccw ? ccw : ccw - Math.PI * 2;
  const out: SketchPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const t = a0 + (sweep * i) / n;
    out.push({ x: ux + r * Math.cos(t), y: uy + r * Math.sin(t) });
  }
  return out;
}

/**
 * Круглая горловина: дуга через плечи и середину. Построение вытачки на горловине
 * (V-образный «шов») — не форма горловины, поэтому вырезаем его из контура и проводим
 * дугу. Глубина по умолчанию — около трети ширины плеч.
 */
export function roundNeckline(v: SketchPoint[], axis: number | null, depthRatio = 0.32): SketchPoint[] {
  if (axis === null || v.length < 6) return v;
  const ys = v.map((p) => p.y);
  const topY = Math.min(...ys), h = Math.max(...ys) - topY;
  // если горловина уже круглая (центр неглубоко) — не трогаем
  const span0 = axisSpan(v, axis);
  if (span0 && span0[0] - topY < h * 0.18) return v;
  const band = topY + h * 0.06;
  const top = v.filter((p) => p.y <= band);
  if (top.length < 4) return v;
  const left = top.reduce((a, b) => (a.x <= b.x ? a : b));
  const right = top.reduce((a, b) => (a.x >= b.x ? a : b));
  const span = right.x - left.x;
  if (span < 8) return v;
  const shoulderY = (left.y + right.y) / 2;
  const center: SketchPoint = { x: axis, y: shoulderY + Math.max(4, span * depthRatio) };
  const arc = arcThrough(left, center, right, 48);
  if (!arc) return v;
  const li = v.indexOf(left), ri = v.indexOf(right);
  if (li < 0 || ri < 0) return v;
  // горловина — тот путь между плечами, который не уходит вниз к низу изделия
  const path1: SketchPoint[] = [];
  for (let i = li; ; i = (i + 1) % v.length) { path1.push(v[i]); if (i === ri) break; }
  const path2: SketchPoint[] = [];
  for (let i = ri; ; i = (i + 1) % v.length) { path2.push(v[i]); if (i === li) break; }
  const maxY = (p: SketchPoint[]) => Math.max(...p.map((q) => q.y));
  const neck = maxY(path1) <= maxY(path2) ? path1 : path2;
  const neckIdx = new Set(neck);
  const first = neck[0];
  const out: SketchPoint[] = [];
  for (let i = 0; i < v.length; i++) {
    const p = v[i];
    if (p === first) {
      out.push(...(first === left ? arc : arc.slice().reverse()));
    } else if (!neckIdx.has(p)) {
      out.push(p);
    }
  }
  return out.length ? out : v;
}

type PanelStyle = { width: number; height: number; padding: number; fill: string; stroke: string; dartStroke: string; strokeWidth: number };
const DEFAULTS = { width: 600, height: 800, padding: 40, fill: "#ffffff", stroke: "#333333", dartStroke: "#333333", strokeWidth: 1.8, smooth: 0, darts: true, centerLine: false };

/** Замкнутая вытачка: линия шва от устья к вершине (или между двумя вершинами «рыбки»). */
function closedDartLine(d: SketchPoint[]): [SketchPoint, SketchPoint] | null {
  if (d.length === 3) return [{ x: (d[0].x + d[2].x) / 2, y: (d[0].y + d[2].y) / 2 }, d[1]];
  if (d.length >= 4) {
    let a = d[0], b = d[1], bd = -1;
    for (let i = 0; i < d.length; i++) {
      for (let j = i + 1; j < d.length; j++) {
        const dd = dist(d[i], d[j]);
        if (dd > bd) { bd = dd; a = d[i]; b = d[j]; }
      }
    }
    return [a, b];
  }
  return null;
}

/** Точки панели к отрисовке: круглая горловина (по желанию) и сглаживание контура. */
function panelPoints(g: PanelGeometry, opts: { neckline: "as" | "round"; smooth: number }): SketchPoint[] {
  const base = opts.neckline === "round" ? roundNeckline(g.points, g.axis) : g.points;
  return opts.smooth > 0 ? smoothRing(base, opts.smooth) : base;
}

/** Сдвигает панель так, чтобы её середина (ось) была в x=0 — общая система для переда и спинки. */
function shiftPanel(g: PanelGeometry, points: SketchPoint[], cx: number): { g: PanelGeometry; points: SketchPoint[] } {
  const sh = (p: SketchPoint): SketchPoint => ({ x: p.x - cx, y: p.y });
  return {
    g: { ...g, points: g.points.map(sh), darts: g.darts.map((d) => d.map(sh)), axis: g.axis === null ? null : g.axis - cx },
    points: points.map(sh),
  };
}

interface Frame { k: number; ox: number; oy: number }

/** SVG одной панели в общей рамке: контур, вытачки-швы, шов/сгиб по середине. */
function panelSvg(g: PanelGeometry, v: SketchPoint[], o: PanelStyle, opts: Required<Pick<GarmentSketchOptions, "darts" | "centerLine">> & { neckline: "as" | "round"; smooth: number }, f: Frame): string {
  const { k, ox, oy } = f;
  const T = (p: SketchPoint): string => (p.x * k + ox).toFixed(1) + " " + (p.y * k + oy).toFixed(1);
  const d = v.map((p, i) => (i ? "L" : "M") + T(p)).join(" ") + " Z";
  let inner = "";
  if (g.axis !== null) {
    const span = axisSpan(v, g.axis);
    if (span) {
      const [y0, y1] = span;
      const x = (g.axis * k + ox).toFixed(1);
      if (g.seam) {
        // деталей две — по середине настоящий шов
        inner += `<line x1="${x}" y1="${(y0 * k + oy).toFixed(1)}" x2="${x}" y2="${(y1 * k + oy).toFixed(1)}" stroke="${o.stroke}" stroke-width="1.1"/>`;
      } else if (opts.centerLine) {
        // одна деталь со сгибом — штриховая линия середины (по желанию)
        inner += `<line x1="${x}" y1="${(y0 * k + oy).toFixed(1)}" x2="${x}" y2="${(y1 * k + oy).toFixed(1)}" stroke="#9aa8a0" stroke-width="1" stroke-dasharray="5 4"/>`;
      }
    }
  }
  if (opts.darts) {
    for (const dart of g.darts) {
      if (dart.length < 2) continue;
      const seg = closedDartLine(dart);
      if (seg) {
        inner += `<line x1="${(seg[0].x * k + ox).toFixed(1)}" y1="${(seg[0].y * k + oy).toFixed(1)}" x2="${(seg[1].x * k + ox).toFixed(1)}" y2="${(seg[1].y * k + oy).toFixed(1)}" stroke="${o.dartStroke}" stroke-width="1.1" stroke-linecap="round"/>`;
      } else {
        const dd = dart.map((p, i) => (i ? "L" : "M") + T(p)).join(" ");
        inner += `<path d="${dd}" fill="none" stroke="${o.dartStroke}" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.height}" viewBox="0 0 ${o.width} ${o.height}">`
    + `<path d="${d}" fill="${o.fill}" stroke="${o.stroke}" stroke-width="${o.strokeWidth}" stroke-linejoin="round"/>`
    + inner
    + `</svg>`;
}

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
    dartStroke: opts.dartStroke ?? DEFAULTS.dartStroke,
    strokeWidth: opts.strokeWidth ?? DEFAULTS.strokeWidth,
  };
  const inner = {
    darts: opts.darts ?? DEFAULTS.darts,
    centerLine: opts.centerLine ?? DEFAULTS.centerLine,
    smooth: Math.max(0, Math.round(opts.smooth ?? DEFAULTS.smooth)),
  };
  const used: GarmentSketch["used"] = {};
  const panelCount = (which: "front" | "back"): number =>
    (pieces ?? []).filter((p) => RE[which].test(p.name) && !SKIP.test(p.name)).length;
  const neckOf = (which: "front" | "back"): "as" | "round" =>
    typeof opts.neckline === "string" ? opts.neckline : (opts.neckline?.[which] ?? "as");

  // 1. Геометрия обеих панелей и общая система координат:
  //    ось середины каждой панели — в x=0, верх (линия плеча) — общий.
  const built: { which: "front" | "back"; name: string; g: PanelGeometry; v: SketchPoint[] }[] = [];
  for (const which of ["front", "back"] as const) {
    const pc = pickPanelPiece(pieces, which);
    if (!pc) continue;
    const g0 = preparePanel(pc, opts.mirror?.[which], panelCount(which) >= 2);
    if (g0.points.length < 3) continue;
    const v0 = panelPoints(g0, { neckline: neckOf(which), smooth: inner.smooth });
    const box0 = outlineBox(v0);
    const cx = g0.axis ?? (box0.x0 + box0.x1) / 2;
    const { g, points } = shiftPanel(g0, v0, cx);
    built.push({ which, name: pc.name, g, v: points });
  }
  if (!built.length) return { front: null, back: null, used };
  const all = built.flatMap((x) => x.v);
  const box = outlineBox(all);
  const k = Math.min(
    (o.width - 2 * o.padding) / Math.max(1e-6, box.x1 - box.x0),
    (o.height - 2 * o.padding) / Math.max(1e-6, box.y1 - box.y0),
  );
  const frame: Frame = { k, ox: o.width / 2, oy: o.padding - box.y0 * k };
  const out: Record<"front" | "back", string | null> = { front: null, back: null };
  for (const it of built) {
    out[it.which] = panelSvg(it.g, it.v, o, { ...inner, neckline: neckOf(it.which) }, frame);
    used[it.which] = it.name;
  }
  return { front: out.front, back: out.back, used };
}

/* ------------------------------------------------------------------ *
 * «Надетый» вид изделия (fashion flat): общий контур на перед и спинку,
 * узкая пройма, разные горловины/проймы, вытачки.
 * Размеры картинки — не лекало: берём из построения только пропорции
 * (длину, ширину по груди/талии/бёдрам, положение талии и бёдер).
 * ------------------------------------------------------------------ */

export interface FlatSketchOptions {
  width?: number;
  height?: number;
  padding?: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  /** Опорная длина (см): все длины рисуются в одном масштабе, меняется только низ. */
  referenceLength?: number;
  /** Длина готового вида (см): строится от той же опорной картинки, только низ короче/длиннее. */
  targetLength?: number;
  /** Чуть уже по бокам: 0.96 — на 4 % уже, 1 — как в построении. */
  widthFactor?: number;
}

interface FlatMetrics {
  L: number;
  bust: number; waist: number; hip: number; hem: number;
  yBust: number; yWaist: number; yHip: number;
  shoulder: number; neck: number; yTip: number;
  neckFront: number; neckBack: number;
  seamFront: boolean; seamBack: boolean;
}

function crossingsAt(v: SketchPoint[], y: number): number[] {
  const xs: number[] = [];
  for (let i = 0; i < v.length; i++) {
    const a = v[i], b = v[(i + 1) % v.length];
    if ((a.y - y) * (b.y - y) > 0) continue;
    if (Math.abs(a.y - b.y) < 1e-9) { xs.push(a.x, b.x); continue; }
    const t = (y - a.y) / (b.y - a.y);
    if (t >= -1e-6 && t <= 1 + 1e-6) xs.push(a.x + t * (b.x - a.x));
  }
  return xs;
}

function halfWidthAt(v: SketchPoint[], axis: number, y: number): number {
  const xs = crossingsAt(v, y).map((x) => Math.abs(x - axis));
  return xs.length ? Math.max(...xs) : 0;
}

function flatMetrics(pieces: SketchPiece[] | null | undefined, refL = 140): FlatMetrics | null {
  const frontPc = pickPanelPiece(pieces, "front");
  const backPc = pickPanelPiece(pieces, "back");
  if (!frontPc && !backPc) return null;
  const fg = frontPc ? preparePanel(frontPc) : null;
  const bg = backPc ? preparePanel(backPc) : null;
  const panels = [fg, bg].filter(Boolean) as PanelGeometry[];
  if (!panels.length) return null;
  const boxes = panels.map((g) => outlineBox(g.points));
  const top = Math.min(...boxes.map((b) => b.y0));
  const L = Math.max(...boxes.map((b) => b.y1 - top));
  const axisOf = (g: PanelGeometry) => g.axis ?? (outlineBox(g.points).x0 + outlineBox(g.points).x1) / 2;
  const widthAt = (y: number): number => {
    const ws = panels.map((g) => halfWidthAt(g.points, axisOf(g), top + y)).filter((w) => w > 2);
    return ws.length ? Math.max(...ws) : 0;
  };
  // талия и бёдра — по горизонтальным внутренним линиям (линии талии/бёдер в построении)
  const levels: number[] = [];
  for (const pc of [frontPc, backPc]) {
    for (const line of pc?.inner ?? []) {
      const pts = line.points;
      if (pts.length < 2) continue;
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
      if (h < 0.8 && w > 10) levels.push((Math.min(...ys) + Math.max(...ys)) / 2 - top);
    }
  }
  const uniq = Array.from(new Set(levels.map((v) => Math.round(v * 10) / 10))).sort((a, b) => a - b).filter((v) => v > 2);
  // талия/бёдра — ориентиры тела, они не зависят от длины изделия
  let yWaist = uniq.length ? uniq[0] : refL * 0.4;
  let yHip = uniq.length > 1 ? uniq[1] : refL * 0.58;
  if (yHip <= yWaist + 2) yHip = refL * 0.58;
  const yBust = Math.max(8, Math.min(yWaist - 5, yWaist * 0.55));
  const bust = widthAt(yBust) || widthAt(yWaist) || 20;
  const hip = Math.min(widthAt(yHip) || bust, bust);
  // прилегание по талии — из построения; ниже бёдер боковой шов прямой, без клёша
  const waist = widthAt(yWaist) || bust * 0.9;
  // ширина низа не зависит от длины: короткое — то же длинное, обрезанное снизу
  const hem = hip;
  const shoulder = 0.82 * Math.max(bust, hip);
  const neck = Math.min(8, Math.max(5, 0.35 * shoulder));
  return {
    L, bust: Math.max(bust, waist, hip), waist, hip, hem,
    yBust, yWaist, yHip,
    shoulder, neck, yTip: Math.max(3, yWaist * 0.1),
    neckFront: Math.max(7, yBust * 0.45), neckBack: Math.max(2.5, yBust * 0.14),
    seamFront: (pieces ?? []).filter((p) => RE.front.test(p.name) && !SKIP.test(p.name)).length >= 2,
    seamBack: (pieces ?? []).filter((p) => RE.back.test(p.name) && !SKIP.test(p.name)).length >= 2,
  };
}

/** «Надетый» вид изделия (fashion flat) — общий контур переда и спинки. */
export function garmentFlatSvg(pieces: SketchPiece[] | null | undefined, opts: FlatSketchOptions = {}): GarmentSketch {
  const refL0 = opts.referenceLength ?? 140;
  const baseM = flatMetrics(pieces, refL0);
  if (!baseM) return { front: null, back: null, used: {} };
  // длина (низ) может быть короче/длиннее опорной; всё остальное — от опорной картинки
  const wf = opts.widthFactor ?? 1;
  const m = {
    ...baseM,
    L: opts.targetLength ?? baseM.L,
    bust: baseM.bust * wf, waist: baseM.waist * wf, hip: baseM.hip * wf, hem: baseM.hem * wf,
    shoulder: baseM.shoulder * wf, neck: baseM.neck * wf,
  };
  const W = opts.width ?? 600, H = opts.height ?? 800, pad = opts.padding ?? 40;
  const fill = opts.fill ?? "#ffffff", stroke = opts.stroke ?? "#333333", sw = opts.strokeWidth ?? 1.7;
  const maxHalf = Math.max(m.bust, m.hip, m.hem);
  // одна и та же опорная длина для всех вариантов: короткое — это длинное, обрезанное снизу
  const refL = Math.max(refL0, baseM.L, m.L);
  const k = Math.min((W - 2 * pad) / Math.max(1e-6, 2 * maxHalf), (H - 2 * pad) / Math.max(1e-6, refL + 2));
  const ox = W / 2, oy = pad;
  const P = (x: number, y: number): string => (x * k + ox).toFixed(1) + " " + (y * k + oy).toFixed(1);
  const unit = (a: SketchPoint): SketchPoint => { const l = Math.hypot(a.x, a.y) || 1; return { x: a.x / l, y: a.y / l }; };
  const len = (a: SketchPoint, b: SketchPoint): number => Math.hypot(b.x - a.x, b.y - a.y);
  /** Плавная кривая через точки (Catmull-Rom → Безье) без углов; направления на концах задаются. */
  const catmull = (pts: SketchPoint[], startDir: SketchPoint, endDir: SketchPoint): string => {
    const n = pts.length;
    const pre = { x: pts[0].x - startDir.x * len(pts[0], pts[1]) / 3, y: pts[0].y - startDir.y * len(pts[0], pts[1]) / 3 };
    const post = { x: pts[n - 1].x + endDir.x * len(pts[n - 2], pts[n - 1]) / 3, y: pts[n - 1].y + endDir.y * len(pts[n - 2], pts[n - 1]) / 3 };
    const ext = [pre, ...pts, post];
    let out = "";
    for (let i = 0; i < n - 1; i++) {
      const p0 = ext[i], p1 = ext[i + 1], p2 = ext[i + 2], p3 = ext[i + 3];
      const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
      const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
      out += ` C ${P(c1.x, c1.y)} ${P(c2.x, c2.y)} ${P(p2.x, p2.y)}`;
    }
    return out;
  };
  const path = (kind: "front" | "back"): string => {
    const d = kind === "front" ? m.neckFront : m.neckBack;
    const L = m.L;
    const a1 = m.yTip + 0.35 * (m.yBust - m.yTip), a2 = m.yTip + 0.70 * (m.yBust - m.yTip);
    const b1 = m.yTip + 0.25 * (m.yBust - m.yTip), b2 = m.yTip + 0.60 * (m.yBust - m.yTip);
    const rC2 = kind === "front"
      ? { x: m.bust - 0.15 * m.bust, y: a2 }
      : { x: m.bust - 0.08 * m.bust, y: b2 };
    const lC1 = kind === "front"
      ? { x: -m.bust + 0.15 * m.bust, y: a2 }
      : { x: -m.bust + 0.08 * m.bust, y: b2 };
    const rC1 = kind === "front"
      ? { x: m.shoulder + 0.02 * m.bust, y: a1 }
      : { x: m.shoulder + 0.06 * m.bust, y: b1 };
    const lC2 = kind === "front"
      ? { x: -m.shoulder - 0.02 * m.bust, y: a1 }
      : { x: -m.shoulder - 0.06 * m.bust, y: b1 };
    const armR = `C ${P(rC1.x, rC1.y)} ${P(rC2.x, rC2.y)} ${P(m.bust, m.yBust)}`;
    const armL = `C ${P(lC1.x, lC1.y)} ${P(lC2.x, lC2.y)} ${P(-m.shoulder, m.yTip)}`;
    // боковой шов — одна плавная кривая от проймы до низа, без углов на талии/бёдрах
    const startR = unit({ x: m.bust - rC2.x, y: m.yBust - rC2.y });
    const sideR = catmull(
      [{ x: m.bust, y: m.yBust }, { x: m.waist, y: m.yWaist }, { x: m.hip, y: m.yHip }, { x: m.hem, y: L }],
      startR, { x: 0, y: 1 },
    );
    const endL = unit({ x: lC1.x - -m.bust, y: lC1.y - m.yBust });
    const sideL = catmull(
      [{ x: -m.hem, y: L }, { x: -m.hip, y: m.yHip }, { x: -m.waist, y: m.yWaist }, { x: -m.bust, y: m.yBust }],
      { x: 0, y: -1 }, endL,
    );
    const hem = `C ${P(m.hem / 2, L + 1)} ${P(-m.hem / 2, L + 1)} ${P(-m.hem, L)}`;
    // круглая горловина — одна плавная дуга, без уголка по центру
    const neck = `Q ${P(0, d * 2)} ${P(m.neck, 0)}`;
    return `M ${P(m.neck, 0)} L ${P(m.shoulder, m.yTip)} ${armR} ${sideR} ${hem} ${sideL} ${armL} L ${P(-m.neck, 0)} ${neck} Z`;
  };
  const darts = (kind: "front" | "back"): string => {
    const list: string[] = [];
    if (kind === "front") {
      list.push(`M ${P(m.bust - 1, m.yBust - 1)} C ${P(0.72 * m.bust, m.yBust - 1.5)} ${P(0.55 * m.bust, m.yBust + 0.5)} ${P(0.45 * m.bust, m.yBust + 1)}`);
      list.push(`M ${P(-m.bust + 1, m.yBust - 1)} C ${P(-0.72 * m.bust, m.yBust - 1.5)} ${P(-0.55 * m.bust, m.yBust + 0.5)} ${P(-0.45 * m.bust, m.yBust + 1)}`);
    } else {
      list.push(`M ${P(0.62 * m.shoulder, 0.8)} L ${P(0.57 * m.shoulder, m.yTip + 5)}`);
      list.push(`M ${P(-0.62 * m.shoulder, 0.8)} L ${P(-0.57 * m.shoulder, m.yTip + 5)}`);
    }
    const wx = 0.38 * m.bust;
    for (const sign of [1, -1]) {
      list.push(`M ${P(sign * wx, m.yBust + 5)} C ${P(sign * 0.27 * m.bust, m.yWaist - 2)} ${P(sign * 0.27 * m.bust, m.yWaist + 6)} ${P(sign * 0.33 * m.bust, m.yHip - 4)}`);
    }
    const seam = kind === "front" ? m.seamFront : m.seamBack;
    if (seam) list.push(`M ${P(0, kind === "front" ? m.neckFront : m.neckBack)} L ${P(0, m.L)}`);
    return list.map((d) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.1" stroke-linecap="round"/>`).join("");
  };
  const one = (kind: "front" | "back"): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
    + `<path d="${path(kind)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
    + darts(kind)
    + `</svg>`;
  const used: GarmentSketch["used"] = {};
  const fpc = pickPanelPiece(pieces, "front"), bpc = pickPanelPiece(pieces, "back");
  if (fpc) used.front = fpc.name;
  if (bpc) used.back = bpc.name;
  return { front: one("front"), back: one("back"), used };
}




import type { leko, Point } from "@stroykroy/pattern-engine";

type Piece = leko.Piece;
import { centroid, clockwise, normalizeClosed, normalizeName, pathArea, pathLength, type GradingPiece } from "./gradingModel";

export interface Alignment {
  /** поворот в градусах (математический, по часовой на экране при Y вниз) */
  angle: number;
  dx: number;
  dy: number;
  /** средняя невязка, см */
  score: number;
}

export interface PathIncrement {
  /** индекс контура в базовой (куда) детали */
  target: number;
  /** индекс соответствующего контура в предыдущей (откуда) детали; null — пары нет */
  source: number | null;
  /** приращение для каждой вершины базового контура (см) */
  delta: Point[];
}

export interface IncrementResult {
  targetPieceId: string;
  sourcePieceId: string;
  alignment: Alignment;
  paths: PathIncrement[];
  /** среднее и максимальное смещение по внешнему контуру, см */
  avg: number;
  max: number;
  /** изменение габаритов внешнего контура в системе базовой детали, см */
  dWidth: number;
  dHeight: number;
}

const RAD = Math.PI / 180;
const rotPoint = (p: Point, a: number): Point => {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};
const rotate = (points: Point[], a: number) => points.map((p) => rotPoint(p, a));
const translate = (points: Point[], dx: number, dy: number) => points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
const bounds = (points: Point[]) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  return { minX, minY, maxX, maxY };
};

/** Точка, ближайшая к p на ломаной. Для замкнутой ломаной учитывается замыкающий отрезок. */
export function nearestOnPath(p: Point, points: Point[], closed: boolean): Point {
  if (!points.length) return p;
  if (points.length === 1) return points[0];
  const n = points.length;
  const segs = closed ? n : n - 1;
  let best: Point = points[0];
  let bestD = Infinity;
  for (let i = 0; i < segs; i++) {
    const a = points[i], b = points[(i + 1) % n];
    const ex = b.x - a.x, ey = b.y - a.y;
    const l2 = ex * ex + ey * ey || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2));
    const q = { x: a.x + t * ex, y: a.y + t * ey };
    const d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
    if (d < bestD) { bestD = d; best = q; }
  }
  return best;
}

function meanNearest(from: Point[], to: Point[], closed: boolean): number {
  if (!from.length) return 0;
  let s = 0;
  for (const p of from) {
    const q = nearestOnPath(p, to, closed);
    s += Math.hypot(p.x - q.x, p.y - q.y);
  }
  return s / from.length;
}

function innerScore(src: GradingPiece, tgt: GradingPiece, angle: number, dx: number, dy: number): number {
  const sPaths = src.paths.filter((_, i) => i !== src.outer && i !== src.seam);
  const tPaths = tgt.paths.filter((_, i) => i !== tgt.outer && i !== tgt.seam);
  if (!sPaths.length || !tPaths.length) return 0;
  // Сопоставим внутренние элементы по типу (замкнутые/открытые) и ближайшему центру.
  const a = sPaths.map((p) => centroid(translate(rotate(p.points, angle * RAD), dx, dy)));
  const b = tPaths.map((p) => centroid(p.points));
  let total = 0, count = 0;
  for (const q of b) {
    let best = Infinity;
    for (const p of a) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
    if (Number.isFinite(best)) { total += best; count++; }
  }
  return count ? total / count : 0;
}

function principalAngle(points: Point[]): number {
  const c = centroid(points);
  let xx = 0, yy = 0, xy = 0;
  for (const p of points) {
    const x = p.x - c.x, y = p.y - c.y;
    xx += x * x; yy += y * y; xy += x * y;
  }
  return (0.5 * Math.atan2(2 * xy, xx - yy)) / RAD; // градусы
}

/** ICP по одной только трансляции: поворот уже задан. */
function alignTranslation(src: Point[], tgt: Point[], angleDeg: number): Alignment {
  const angle = angleDeg * RAD;
  const r = rotate(src, angle);
  const sc = centroid(r), tc = centroid(tgt);
  let dx = tc.x - sc.x, dy = tc.y - sc.y;
  let score = Infinity;
  for (let it = 0; it < 28; it++) {
    let sx = 0, sy = 0;
    for (const p of r) {
      const q = nearestOnPath({ x: p.x + dx, y: p.y + dy }, tgt, true);
      sx += q.x - (p.x + dx); sy += q.y - (p.y + dy);
    }
    if (!r.length) break;
    const mx = sx / r.length, my = sy / r.length;
    dx += mx; dy += my;
    const n1 = meanNearest(translate(r, dx, dy), tgt, true);
    const n2 = meanNearest(tgt, translate(r, dx, dy), true);
    score = 0.5 * (n1 + n2);
    if (Math.hypot(mx, my) < 1e-5) break;
  }
  return { angle: angleDeg, dx, dy, score };
}

/** Опора выравнивания — точка базовой детали (путь и индекс вершины). */
export interface GradeAnchor { path: number; vertex: number }

/** После обычного выравнивания совмещает одну выбранную точку точно с её базовой точкой. */
function withAnchor(src: GradingPiece, tgt: GradingPiece, a: Alignment, anchor?: GradeAnchor): Alignment {
  if (!anchor) return a;
  const tp = tgt.paths[anchor.path]?.points[anchor.vertex];
  if (!tp) return a;
  let sp: Point[] | undefined;
  let closed = false;
  if (anchor.path === tgt.outer) { sp = src.paths[src.outer]?.points; closed = src.paths[src.outer]?.closed ?? false; }
  // Опорные точки контура: совмещаем именно шов с швом, а не шов с припуском.
  else if (tgt.seam !== null && anchor.path === tgt.seam && src.seam !== null) { sp = src.paths[src.seam]?.points; closed = src.paths[src.seam]?.closed ?? false; }
  // Для внутренних линий (например, середина пояса) путь с тем же номером есть у всех размеров.
  else if (src.paths[anchor.path] && tgt.paths[anchor.path]) { sp = src.paths[anchor.path].points; closed = src.paths[anchor.path].closed; }
  if (!sp?.length) return a;
  // Важно: совмещаем именно ВЕРШИНУ-метку с вершиной, а не просто ближайшую точку на отрезке.
  // Иначе конец центральной линии пояса может «попасть» внутрь линии и концы не совпадут.
  const tx = tp.x - a.dx, ty = tp.y - a.dy;
  let q = rotate([sp[0]], a.angle * RAD)[0], bd = Infinity;
  for (const v of rotate(sp, a.angle * RAD)) {
    const d = (v.x - tx) ** 2 + (v.y - ty) ** 2;
    if (d < bd) { bd = d; q = v; }
  }
  return { ...a, dx: tp.x - q.x, dy: tp.y - q.y };
}

/** Выравнивает исходную деталь по базовой: перебор кратных 90° и осей PCA. */
export function alignPiece(src: GradingPiece, tgt: GradingPiece, forcedAngle?: number, anchor?: GradeAnchor): Alignment {
  const so = src.paths[src.outer].points;
  const to = tgt.paths[tgt.outer].points;
  if (forcedAngle !== undefined && Number.isFinite(forcedAngle)) return withAnchor(src, tgt, alignTranslation(so, to, forcedAngle), anchor);
  const as = principalAngle(so), at = principalAngle(to);
  const candidates = new Set<number>([0, 90, 180, 270]);
  const diffs = [at - as, at - as + 180, at - as + 90, at - as + 270];
  for (const d of diffs) {
    // Оси PCA для почти квадратных деталей могут «перескочить» на 90°;
    // поэтому оба варианта уже входят в набор выше.
    let a = ((d % 360) + 360) % 360;
    // В раскладках лекала почти всегда повёрнуты на кратные 90°. Лёгкий перекос
    // от деформации приращения не должен превращаться в поворот всей детали.
    const snap = Math.round(a / 90) * 90;
    if (Math.abs(a - snap) <= 1.5) a = ((snap % 360) + 360) % 360;
    candidates.add(Math.round(a * 100) / 100);
  }
  let best: Alignment | null = null;
  for (const angle of candidates) {
    const a = alignTranslation(so, to, angle);
    const extra = innerScore(src, tgt, angle, a.dx, a.dy);
    a.score += extra * 0.25;
    if (!best || a.score < best.score) best = a;
  }
  return withAnchor(src, tgt, best ?? alignTranslation(so, to, 0), anchor);
}

function matchPaths(src: GradingPiece, tgt: GradingPiece, a: Alignment): { map: (number | null)[]; aligned: Point[][] } {
  const aligned = src.paths.map((p) => translate(rotate(p.points, a.angle * RAD), a.dx, a.dy));
  const map: (number | null)[] = new Array(tgt.paths.length).fill(null);
  const used = new Set<number>();
  // внешний контур и линия шва — всегда друг другу
  if (tgt.outer < tgt.paths.length) { map[tgt.outer] = src.outer; used.add(src.outer); }
  if (tgt.seam !== null && src.seam !== null) { map[tgt.seam] = src.seam; used.add(src.seam); }
  // остальные — жадным сопоставлением по центру, длине и замкнутости
  const srcRest = src.paths.map((p, i) => i).filter((i) => !used.has(i));
  const tgtRest = tgt.paths.map((p, i) => i).filter((i) => map[i] === null);
  // Короткие надсечки — парные близнецы (две соседние метки у одной дуги).
  // Жадный выбор «ближайшего центра» после сдвига по опоре легко меняет их
  // местами. У них устойчивый порядок в PDF — берём метку с тем же номером.
  for (const ti of tgtRest) {
    const tp = tgt.paths[ti], si = ti < src.paths.length ? ti : -1;
    if (si < 0 || used.has(si) || map[si] !== null) continue;
    const sp = src.paths[si];
    if (tp.closed || sp.closed || tp.points.length < 2 || sp.points.length < 2) continue;
    const tl = pathLength(tp.points, false), sl = pathLength(sp.points, false);
    if (tl > 2 || sl > 2 || Math.abs(tl - sl) > 0.2) continue;
    map[ti] = si; used.add(si);
  }
  const tgtRest2 = tgt.paths.map((p, i) => i).filter((i) => map[i] === null);
  const pairs: { t: number; s: number; cost: number }[] = [];
  for (const ti of tgtRest2) {
    const tp = tgt.paths[ti];
    const tc = centroid(tp.points), tl = pathLength(tp.points, tp.closed);
    for (const si of srcRest) {
      const sp = src.paths[si];
      if (sp.closed !== tp.closed) continue;
      const sc = centroid(aligned[si]), sl = pathLength(sp.points, sp.closed);
      const areaPenalty = tp.closed ? Math.abs(Math.sqrt(Math.abs(pathArea(tp.points))) - Math.sqrt(Math.abs(pathArea(sp.points)))) : 0;
      const cost = Math.hypot(tc.x - sc.x, tc.y - sc.y) + 0.35 * Math.abs(tl - sl) + 0.15 * areaPenalty + 0.02 * Math.abs(tp.points.length - sp.points.length);
      pairs.push({ t: ti, s: si, cost });
    }
  }
  pairs.sort((p, q) => p.cost - q.cost);
  for (const { t, s } of pairs) {
    if (map[t] !== null || used.has(s)) continue;
    map[t] = s; used.add(s);
  }
  return { map, aligned };
}

/** Решение системы 3×3 (нормальные уравнения МНК для аффинного поля Δ). */
function solve3(A: number[][], b: number[]): number[] | null {
  const m = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    if (Math.abs(m[piv][col]) < 1e-9) return null;
    [m[col], m[piv]] = [m[piv], m[col]];
    for (let r = col + 1; r < 3; r++) {
      const f = m[r][col] / m[col][col];
      for (let c = col; c < 4; c++) m[r][c] -= f * m[col][c];
    }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    x[i] = (m[i][3] - m[i][1] * x[1] - m[i][2] * x[2]) / m[i][i];
  }
  return x;
}

/** Гауссово исключение с выбором ведущего элемента для системы n×n. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length, m = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    if (Math.abs(m[piv][col]) < 1e-10) return null;
    [m[col], m[piv]] = [m[piv], m[col]];
    for (let r = col + 1; r < n; r++) {
      const f = m[r][col] / m[col][col];
      for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = m[i][n];
    for (let j = i + 1; j < n; j++) s -= m[i][j] * x[j];
    x[i] = s / m[i][i];
  }
  return x;
}

/**
 * Для проймы спинки поточечное Δ 50→52 содержит мелкий шум. На участках с
 * короткими рёбрами он после ×3 даёт «дрожащую» линию (углы скачут на десятки
 * градусов). Заменяем Δ на его МНК-аффинную составляющую: тогда размер получается
 * аффинным преобразованием 52-го, все углы и плавность контура сохраняются.
 */
function affineFitPieceDelta(tgt: GradingPiece, paths: PathIncrement[], samplePaths: number[], anchorPoint?: Point): ((p: Point) => Point) | null {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, sdx = 0, sdy = 0, sxdx = 0, sxdy = 0, sydx = 0, sydy = 0;
  for (const pi of samplePaths) {
    const pts = tgt.paths[pi].points, delta = paths[pi].delta;
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i].x, y = pts[i].y, dx = delta[i].x, dy = delta[i].y;
      sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y;
      sdx += dx; sdy += dy; sxdx += x * dx; sxdy += x * dy; sydx += y * dx; sydy += y * dy;
      n++;
    }
  }
  if (n < 8) return null;
  const A = [[n, sx, sy], [sx, sxx, sxy], [sy, sxy, syy]];
  const cx = solve3(A, [sdx, sxdx, sydx]);
  const cy = solve3(A, [sdy, sxdy, sydy]);
  if (!cx || !cy) return null;
  let ax = 0, ay = 0;
  if (anchorPoint) {
    ax = cx[0] + cx[1] * anchorPoint.x + cx[2] * anchorPoint.y;
    ay = cy[0] + cy[1] * anchorPoint.x + cy[2] * anchorPoint.y;
  }
  return (p) => ({
    x: cx[0] + cx[1] * p.x + cx[2] * p.y - ax,
    y: cy[0] + cy[1] * p.x + cy[2] * p.y - ay,
  });
}

/**
 * Пройма спинки: база — гладкое аффинное поле контура, но надсечки должны
 * попадать туда, куда их ведёт их собственный размер 50→52 (а не туда, куда
 * их сдвинул бы только аффинный перенос). Добавляем к аффинному полю гладкую
 * гауссову поправку, точно попадающую в центры надсечек и в опору.
 * Так контур остаётся плавным, а надсечки — на схеме градации и на контуре.
 */
function arcAt(P: Point[], s: number): Point {
  let total = 0;
  for (let i = 0; i < P.length; i++) total += Math.hypot(P[(i + 1) % P.length].x - P[i].x, P[(i + 1) % P.length].y - P[i].y);
  s = ((s % total) + total) % total;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], l = Math.hypot(b.x - a.x, b.y - a.y);
    if (s <= l) return { x: a.x + (b.x - a.x) * (s / l), y: a.y + (b.y - a.y) * (s / l) };
    s -= l;
  }
  return P[0];
}

/** Точка на замкнутой ломаной по доле её периметра (0..1). */
function pointAtPerimeterFraction(P: Point[], fraction: number): Point {
  let total = 0;
  for (let i = 0; i < P.length; i++) total += Math.hypot(P[(i + 1) % P.length].x - P[i].x, P[(i + 1) % P.length].y - P[i].y);
  if (total < 1e-12) return { ...P[0] };
  let s = ((fraction % 1) + 1) % 1 * total;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (s <= len) { const t = len > 1e-12 ? s / len : 0; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; }
    s -= len;
  }
  return { ...P[0] };
}

/**
 * Плавная «морфизация» замкнутых контуров детали по длине дуги:
 * вершина 52-го сопоставляется с точкой исходного размера на той же доле
 * периметра. В отличие от поточечного nearest-поля это не теряет шаг
 * градации и не даёт угловых артефактов на обтачках, где вершины PDF
 * расставлены неравномерно.
 */
function morphClosedPathsFromSource(tgt: GradingPiece, paths: PathIncrement[], aligned: Point[][]): void {
  for (let pi = 0; pi < tgt.paths.length; pi++) {
    const tp = tgt.paths[pi];
    if (!tp.closed) continue;
    const rec = paths[pi];
    if (rec.source === null) continue;
    const S = aligned[rec.source];
    if (!S || S.length < 2) continue;
    const T = tp.points;
    let totalT = 0;
    for (let i = 0; i < T.length; i++) totalT += Math.hypot(T[(i + 1) % T.length].x - T[i].x, T[(i + 1) % T.length].y - T[i].y);
    let sT = 0;
    for (let i = 0; i < T.length; i++) {
      if (i > 0) { const prev = T[i - 1]; sT += Math.hypot(T[i].x - prev.x, T[i].y - prev.y); }
      const q = pointAtPerimeterFraction(S, totalT > 1e-12 ? sT / totalT : 0);
      rec.delta[i] = { x: T[i].x - q.x, y: T[i].y - q.y };
    }
  }
}

/**
 * Обтачка горловины переда: у неё верхний и нижний концы — короткие ровные
 * торцы, которые в 50→52 просто переносятся (не растягиваются), а длинные
 * стороны меняют длину. Поэтому Δ на торцах берём по одноимённым вершинам
 * исходного размера, а вдоль дуг между углами интерполируем по длине.
 * Это сохраняет шаг и наклон верхнего угла; опорная вершина фиксируется.
 */
function morphFacingSeamFromLandmarks(
  tgt: GradingPiece,
  paths: PathIncrement[],
  aligned: Point[][],
  anchor?: GradeAnchor,
): boolean {
  if (tgt.seam === null) return false;
  const pi = tgt.seam;
  const tp = tgt.paths[pi], rec = paths[pi];
  if (rec.source === null) return false;
  const S = aligned[rec.source];
  const P = tp.points, n = P.length;
  if (!S || S.length !== n) return false;
  const corner: boolean[] = P.map((q, i) => {
    if (anchor && anchor.path === pi && anchor.vertex === i) return true;
    const a = P[(i - 1 + n) % n], b = P[(i + 1) % n];
    const a1 = Math.atan2(q.y - a.y, q.x - a.x), a2 = Math.atan2(b.y - q.y, b.x - q.x);
    let turn = Math.abs(a2 - a1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
    return turn > (10 * Math.PI) / 180;
  });
  const cornerIdx: number[] = [];
  for (let i = 0; i < n; i++) if (corner[i]) cornerIdx.push(i);
  if (cornerIdx.length < 2) return false;
  const cd = new Map<number, { x: number; y: number }>();
  for (const i of cornerIdx) {
    cd.set(i, anchor && anchor.path === pi && anchor.vertex === i
      ? { x: 0, y: 0 }
      : { x: P[i].x - S[i].x, y: P[i].y - S[i].y });
  }
  for (let ci = 0; ci < cornerIdx.length; ci++) {
    const i0 = cornerIdx[ci], i1 = cornerIdx[(ci + 1) % cornerIdx.length];
    const d0 = cd.get(i0)!, d1 = cd.get(i1)!;
    rec.delta[i0] = { ...d0 };
    let total = 0, j = i0;
    while (j !== i1) {
      const k = (j + 1) % n;
      total += Math.hypot(P[k].x - P[j].x, P[k].y - P[j].y);
      j = k;
    }
    if (total < 1e-9) continue;
    let s = 0; j = i0;
    for (let step = 0; step < n; step++) {
      const k = (j + 1) % n;
      s += Math.hypot(P[k].x - P[j].x, P[k].y - P[j].y);
      if (k === i1) break;
      const t = s / total;
      rec.delta[k] = { x: d0.x + (d1.x - d0.x) * t, y: d0.y + (d1.y - d0.y) * t };
      j = k;
    }
  }
  return true;
}

/**
 * Обтачка горловины спинки — симметричная дуга. У размеров 40–50 в ней
 * 97–100 вершин, поэтому сопоставлять по номеру нельзя: поле «ближайших точек»
 * после переноса опоры на шов давало изломы и перекос левой стороны.
 * Считаем Δ только в реальных углах (по ближайшему углу источника) и плавно
 * интерполируем по длине дуги; опорная вершина на оси симметрии фиксируется.
 */
function morphBackFacingFromLandmarks(
  tgt: GradingPiece,
  paths: PathIncrement[],
  aligned: Point[][],
  anchor?: GradeAnchor,
): void {
  const turnAt = (Q: Point[], i: number) => {
    const n = Q.length;
    const a = Q[(i - 1 + n) % n], q = Q[i], c = Q[(i + 1) % n];
    let t = Math.atan2(c.y - q.y, c.x - q.x) - Math.atan2(q.y - a.y, q.x - a.x);
    t = ((t * 180) / Math.PI + 540) % 360 - 180;
    return t;
  };
  for (let pi = 0; pi < tgt.paths.length; pi++) {
    const tp = tgt.paths[pi], rec = paths[pi];
    if (!tp.closed || rec.source === null) continue;
    const S = aligned[rec.source];
    if (!S || S.length < 4 || tp.points.length < 4) continue;
    const P = tp.points, n = P.length;
    const corners: number[] = [], srcCorners: number[] = [];
    for (let i = 0; i < n; i++) if (Math.abs(turnAt(P, i)) > 10) corners.push(i);
    for (let i = 0; i < S.length; i++) if (Math.abs(turnAt(S, i)) > 10) srcCorners.push(i);
    if (corners.length < 2 || srcCorners.length < 2) continue;
    const control = [...corners];
    if (anchor && anchor.path === pi && !control.includes(anchor.vertex)) control.push(anchor.vertex);
    control.sort((a, b) => a - b);
    const cd = new Map<number, { x: number; y: number }>();
    for (const i of corners) {
      if (anchor && anchor.path === pi && anchor.vertex === i) { cd.set(i, { x: 0, y: 0 }); continue; }
      let bj = -1, bd = Infinity;
      for (const j of srcCorners) {
        const d = (P[i].x - S[j].x) ** 2 + (P[i].y - S[j].y) ** 2;
        if (d < bd) { bd = d; bj = j; }
      }
      cd.set(i, bj >= 0 ? { x: P[i].x - S[bj].x, y: P[i].y - S[bj].y } : { x: 0, y: 0 });
    }
    if (anchor && anchor.path === pi) cd.set(anchor.vertex, { x: 0, y: 0 });
    for (let ci = 0; ci < control.length; ci++) {
      const i0 = control[ci], i1 = control[(ci + 1) % control.length];
      const d0 = cd.get(i0) ?? { x: 0, y: 0 }, d1 = cd.get(i1) ?? { x: 0, y: 0 };
      rec.delta[i0] = { ...d0 };
      let total = 0, j = i0;
      while (j !== i1) {
        const k = (j + 1) % n;
        total += Math.hypot(P[k].x - P[j].x, P[k].y - P[j].y);
        j = k;
      }
      if (total < 1e-9) continue;
      let s = 0; j = i0;
      for (let step = 0; step < n; step++) {
        const k = (j + 1) % n;
        s += Math.hypot(P[k].x - P[j].x, P[k].y - P[j].y);
        if (k === i1) break;
        const t = s / total;
        rec.delta[k] = { x: d0.x + (d1.x - d0.x) * t, y: d0.y + (d1.y - d0.y) * t };
        j = k;
      }
    }
  }
}

/**
 * Гасит Δ в вершинах, совпадающих с красной опорой, но не «обрубает» соседей:
 * поправка распределяется по длине дуги гауссовым весом. Так середина талии,
 * нижний угол рукава и центр шва обтачки остаются точно на опоре и при этом
 * без излома.
 */
function pinAnchorCoincidentVertices(tgt: GradingPiece, paths: PathIncrement[], anchor?: GradeAnchor): void {
  if (!anchor) return;
  const ap = tgt.paths[anchor.path]?.points[anchor.vertex];
  if (!ap) return;
  for (let pi = 0; pi < tgt.paths.length; pi++) {
    const tp = tgt.paths[pi], f = paths[pi].delta, pts = tp.points, n = pts.length;
    const hits: number[] = [];
    for (let i = 0; i < n; i++) if (Math.hypot(pts[i].x - ap.x, pts[i].y - ap.y) < 0.001) hits.push(i);
    if (!hits.length) continue;
    if (!tp.closed || n < 5) { for (const i of hits) f[i] = { x: 0, y: 0 }; continue; }
    const sigma = 4;
    for (const center of hits) {
      const cx = -f[center].x, cy = -f[center].y;
      if (Math.abs(cx) < 1e-9 && Math.abs(cy) < 1e-9) { f[center] = { x: 0, y: 0 }; continue; }
      for (const dir of [1, -1]) {
        let d = 0;
        for (let k = 1; k < n; k++) {
          const prev = (center + dir * (k - 1) + n) % n, j = (center + dir * k + n) % n;
          d += Math.hypot(pts[j].x - pts[prev].x, pts[j].y - pts[prev].y);
          if (d > 3 * sigma) break;
          const z = d / sigma;
          const w = Math.exp(-z * z);
          f[j].x += cx * w; f[j].y += cy * w;
        }
      }
      f[center] = { x: 0, y: 0 };
    }
  }
}

/**
 * Внешний контур (припуск на шов) ведём тем же полем Δ, что и линию шва.
 * Так ширина припуска и форма его уголков одинаковы во всех размерах —
 * припуск остаётся точной копией шва, а не градируется отдельным полем.
 */
export function deriveOuterFromSeam(tgt: GradingPiece, paths: PathIncrement[]): void {
  if (tgt.seam === null) return;
  const sd = paths[tgt.seam]?.delta, od = paths[tgt.outer]?.delta;
  const S = tgt.paths[tgt.seam].points, O = tgt.paths[tgt.outer].points;
  if (!sd || !od) return;
  for (let oi = 0; oi < od.length; oi++) {
    const q = O[oi];
    let best = Infinity, bj = 0, bt = 0;
    for (let j = 0; j < S.length; j++) {
      const k = (j + 1) % S.length, a = S[j], b = S[k];
      const vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy || 1e-12;
      let t = ((q.x - a.x) * vx + (q.y - a.y) * vy) / l2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(q.x - (a.x + t * vx), q.y - (a.y + t * vy));
      if (d < best) { best = d; bj = j; bt = t; }
    }
    const k = (bj + 1) % S.length;
    od[oi].x = sd[bj].x * (1 - bt) + sd[k].x * bt;
    od[oi].y = sd[bj].y * (1 - bt) + sd[k].y * bt;
  }
}

/**
 * Надсечки рукава — пары коротких линий: внутренняя на шве (PATH 0–7) и
 * внешняя на припуске (PATH 10–17). Ведём обе линии по Δ шва (припуск
 * выводится из того же поля — см. deriveOuterFromSeam): тогда пара не
 * разъезжается и обе метки остаются точно на своих контурах.
 */
export function syncSleeveMarks(tgt: GradingPiece, paths: PathIncrement[]): void {
  if (normalizeName(tgt.name) !== "рукав 2 дет") return;
  const seam = tgt.seam;
  if (seam === null) return;
  const nearest = (pt: Point, pts: Point[]): number => {
    let bi = -1, bd = 0.05;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - pt.x, pts[i].y - pt.y);
      if (d < bd) { bd = d; bi = i; }
    }
    return bi;
  };
  for (let i = 0; i < 8; i++) {
    const m1 = tgt.paths[i];
    if (!m1 || m1.closed) continue;
    const si = nearest(m1.points[0], tgt.paths[seam].points);
    const d = si >= 0 ? paths[seam]?.delta[si] : undefined;
    if (!d) continue;
    for (const pi of [i, i + 10]) {
      const mark = paths[pi]?.delta;
      if (mark) for (const q of mark) { q.x = d.x; q.y = d.y; }
    }
  }
}

function arcProject(P: Point[], p: Point): number {
  let best = Infinity, bestS = 0, before = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], vx = b.x - a.x, vy = b.y - a.y;
    const l2 = vx * vx + vy * vy, l = Math.sqrt(l2);
    let t = l2 ? ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = (p.x - (a.x + vx * t)) ** 2 + (p.y - (a.y + vy * t)) ** 2;
    if (d < best) { best = d; bestS = before + t * l; }
    before += l;
  }
  return bestS;
}

function regularizeBackPieceWithNotches(tgt: GradingPiece, paths: PathIncrement[], _aligned?: Point[][], anchorPoint?: Point) {
  const samplePaths = [tgt.seam ?? tgt.outer];
  const fit = affineFitPieceDelta(tgt, paths, samplePaths, anchorPoint);
  if (!fit) return;
  // Деталь целиком — на прежнем гладком аффинном поле.
  for (let pi = 0; pi < tgt.paths.length; pi++) {
    const pts = tgt.paths[pi].points;
    for (let i = 0; i < pts.length; i++) { const d = fit(pts[i]); paths[pi].delta[i].x = d.x; paths[pi].delta[i].y = d.y; }
  }
  const seam = tgt.seam ?? tgt.outer;
  const T = tgt.paths[seam].points;
  const T58 = T.map((q) => { const d = fit(q); return { x: q.x + 3 * d.x, y: q.y + 3 * d.y }; });
  const lineHits = (p0: Point, dir: Point, poly: Point[]): number[] => {
    const out: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const ex = b.x - a.x, ey = b.y - a.y, det = dir.x * ey - dir.y * ex;
      if (Math.abs(det) < 1e-12) continue;
      const rx = a.x - p0.x, ry = a.y - p0.y;
      const t = (rx * ey - ry * ex) / det, u = (rx * dir.y - ry * dir.x) / det;
      if (u >= -1e-6 && u <= 1 + 1e-6) out.push(t);
    }
    return out;
  };
  for (let pi = 0; pi < tgt.paths.length; pi++) {
    if (pi === tgt.outer || pi === seam) continue;
    const ip = tgt.paths[pi];
    if (ip.closed || ip.points.length < 2) continue;
    let len = 0;
    for (let k = 1; k < ip.points.length; k++) len += Math.hypot(ip.points[k].x - ip.points[k - 1].x, ip.points[k].y - ip.points[k - 1].y);
    if (len < 0.2 || len > 2) continue;
    const P = ip.points, p0 = P[0];
    const dir = { x: P[1].x - P[0].x, y: P[1].y - P[0].y };
    const d2 = dir.x * dir.x + dir.y * dir.y;
    if (d2 < 1e-10) continue;
    const hitBase = lineHits(p0, dir, T), hit58 = lineHits(p0, dir, T58);
    if (!hitBase.length || !hit58.length) continue;
    let tBase = hitBase[0]; for (const t of hitBase) if (Math.abs(t) < Math.abs(tBase)) tBase = t;
    let t58 = hit58[0]; for (const t of hit58) if (Math.abs(t - tBase) < Math.abs(t58 - tBase)) t58 = t;
    // Сдвигаем метку вдоль её собственной линии: её пересечение с новым
    // контуром становится новой опорной точкой метки.
    for (let j = 0; j < P.length; j++) {
      const tj = ((P[j].x - p0.x) * dir.x + (P[j].y - p0.y) * dir.y) / d2;
      const nk = t58 + (tj - tBase);
      const np = { x: p0.x + dir.x * nk, y: p0.y + dir.y * nk };
      paths[pi].delta[j].x = (np.x - P[j].x) / 3;
      paths[pi].delta[j].y = (np.y - P[j].y) / 3;
    }
  }
}

/**
 * Спинка 2 дет: контур без изменения общего поля Δ.
 * 1) Нижняя горизонтальная сторона должна оставаться горизонтальной: для её
 *    вершин берём ближайшую ВЕРШИНУ исходного контура, а не точку на ребре.
 * 2) Там, где угол 58-го резко отличается от угла 52-го (мелкое дрожание
 *    контура), слегка осредняем ТОЛЬКО эту вершину контура. Общий масштаб
 *    приращений и положение остальных вершин не меняются.
 * Надсечки это не затрагивает — они уже посчитаны по своим Δ.
 */
function stabilizeBackContour(tgt: GradingPiece, paths: PathIncrement[], aligned: Point[][], pi: number, anchorVertex = -1, tolerance = 5, snapBottom = true) {
  const tp = tgt.paths[pi], pts = tp.points, delta = paths[pi].delta, n = pts.length;
  if (n < 8) return;
  const srcIdx = paths[pi].source;
  if (srcIdx === null) return;
  const S = aligned[srcIdx];
  const bottom = new Array(n).fill(false);
  if (snapBottom) {
    let minY = Infinity; for (const q of pts) minY = Math.min(minY, q.y);
    for (let i = 0; i < n; i++) if (pts[i].y < minY + 0.6) bottom[i] = true;
    for (let i = 0; i < n; i++) if (bottom[i]) {
      let bj = 0, bd = Infinity;
      for (let j = 0; j < S.length; j++) { const d = (S[j].x - pts[i].x) ** 2 + (S[j].y - pts[i].y) ** 2; if (d < bd) { bd = d; bj = j; } }
      delta[i].x = pts[i].x - S[bj].x; delta[i].y = pts[i].y - S[bj].y;
    }
  }
  const Q = pts.map((q, i) => ({ x: q.x + 3 * delta[i].x, y: q.y + 3 * delta[i].y }));
  const turn = (P: Point[], i: number) => {
    const a = P[(i - 1 + n) % n], q = P[i], c = P[(i + 1) % n];
    const t = Math.atan2(c.y - q.y, c.x - q.x) - Math.atan2(q.y - a.y, q.x - a.x);
    return ((t * 180 / Math.PI + 540) % 360) - 180;
  };
  const tb = pts.map((_, i) => turn(pts, i));
  const qturns = (k: number) => {
    const pk = pts.map((q, i) => ({ x: q.x + k * (Q[i].x - q.x) / 3, y: q.y + k * (Q[i].y - q.y) / 3 }));
    return pk.map((_, i) => turn(pk, i));
  };
  for (let iter = 0; iter < 60; iter++) {
    const t1 = qturns(1), t2 = qturns(2), t3 = qturns(3);
    const bad: number[] = [];
    for (let i = 0; i < n; i++) {
      if (i === anchorVertex || bottom[i] || Math.abs(tb[i]) >= 30) continue;
      if (Math.abs(t1[i] - tb[i]) > tolerance || Math.abs(t2[i] - tb[i]) > tolerance || Math.abs(t3[i] - tb[i]) > tolerance) bad.push(i);
    }
    if (!bad.length) break;
    const old = Q.map((q) => ({ x: q.x, y: q.y }));
    for (const i of bad) {
      const a = old[(i - 1 + n) % n], c = old[(i + 1) % n], q = old[i];
      Q[i].x = 0.25 * a.x + 0.5 * q.x + 0.25 * c.x;
      Q[i].y = 0.25 * a.y + 0.5 * q.y + 0.25 * c.y;
    }
  }
  for (let i = 0; i < n; i++) { delta[i].x = (Q[i].x - pts[i].x) / 3; delta[i].y = (Q[i].y - pts[i].y) / 3; }
}

/** Считает приращение от src к tgt. Поле задано в вершинах tgt; глобальный сдвиг убран. */
export function computeIncrement(src: GradingPiece, tgt: GradingPiece, forcedAngle?: number, anchor?: GradeAnchor, forcedAlignment?: Alignment): IncrementResult {
  // Для опорной метки важно, чтобы сопоставление путей шло уже при том
  // выравнивании, которое ставит метку на место. Иначе симметричные надсечки
  // могут поменяться местами (автосдвиг до опоры даёт другой центр).
  const a = forcedAlignment ?? alignPiece(src, tgt, forcedAngle, anchor);
  const { map, aligned } = matchPaths(src, tgt, a);
  const paths: PathIncrement[] = tgt.paths.map((tp, ti) => {
    const si = map[ti];
    if (si === null) return { target: ti, source: null, delta: tp.points.map(() => ({ x: 0, y: 0 })) };
    const sp = src.paths[si];
    // Если число вершин контура совпадает, это те же конструктивные точки —
    // сопоставляем их НАПРЯМУЮ по номеру. «Ближайшая точка на контуре» даёт
    // дрожащее поле Δ: при ×3 прямая линия талии становится ломаной, а
    // симметричный пояс перестаёт быть симметричным.
    // Прямое сопоставление по номеру вершины — только для КОНТУРА юбок и поясов:
    // там точки в PDF идут в одном порядке. У переда/спинки/рукава нумерация может
    // быть сдвинута. Внутренние метки/надсечки — короткие линии; их порядок вершин
    // может отличаться, поэтому для них остаётся сопоставление по ближайшей точке.
    const isContour = ti === tgt.outer || ti === tgt.seam;
    const indexWise = isContour && /нижняя часть|пояс/i.test(tgt.name) && sp.points.length === tp.points.length;
    const delta = tp.points.map((p, j) => {
      const q = indexWise ? aligned[si][j] : nearestOnPath(p, aligned[si], sp.closed);
      return { x: p.x - q.x, y: p.y - q.y };
    });
    return { target: ti, source: si, delta };
  });
  const outerDelta = paths[tgt.outer]?.delta ?? [];
  if (!anchor) {
    // Без опорной точки убираем общий сдвиг: новый размер должен остаться примерно
    // на том же месте, а не уехать относительно соседних деталей.
    let mx = 0, my = 0;
    for (const d of outerDelta) { mx += d.x; my += d.y; }
    if (outerDelta.length) { mx /= outerDelta.length; my /= outerDelta.length; }
    for (const r of paths) for (const d of r.delta) { d.x -= mx; d.y -= my; }
  }
  // Очень короткие рёбра (≈0.5 мм) при экстраполяции могут вывернуться из-за
  // разницы приращений в соседних вершинах. Усредняем поле на таких рёбрах.
  for (let pi = 0; pi < tgt.paths.length; pi++) {
    const pts = tgt.paths[pi].points, f = paths[pi].delta, n = pts.length;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const j = tgt.paths[pi].closed ? (i + 1) % n : i + 1;
        if (j >= n) continue;
        if (Math.hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y) < 0.05) {
          const ax = (f[i].x + f[j].x) / 2, ay = (f[i].y + f[j].y) / 2;
          f[i] = { x: ax, y: ay }; f[j] = { x: ax, y: ay };
        }
      }
    }
  }
  // Плавные участки контура должны оставаться плавными: единичный шум в Δ
  // соседних вершин при умножении на 3 даёт видимый излом (например, линия
  // талии юбки). Слегка усредняем поле только в НЕугловых вершинах, чтобы
  // не скруглять углы и не менять углы детали.
  for (let pi = 0; pi < tgt.paths.length; pi++) {
    const tp = tgt.paths[pi], f = paths[pi].delta, np = tp.points.length;
    if (np < 5) continue;
    const corner = tp.points.map((q, i) => {
      if (anchor && pi === anchor.path && i === anchor.vertex) return true; // опора не сглаживается
      if (!tp.closed && (i === 0 || i === np - 1)) return true;
      const a = tp.points[(i - 1 + np) % np], b = tp.points[(i + 1) % np];
      const a1 = Math.atan2(q.y - a.y, q.x - a.x), a2 = Math.atan2(b.y - q.y, b.x - q.x);
      let turn = Math.abs(a2 - a1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
      return turn > (10 * Math.PI) / 180;
    });
    for (let pass = 0; pass < 2; pass++) {
      if (!tp.closed) continue; // у открытых контуров внутренние сегменты не трогаем
      const old = f.map((d) => ({ x: d.x, y: d.y }));
      for (let i = 0; i < np; i++) {
        if (corner[i]) continue;
        const p = (i - 1 + np) % np, nx = (i + 1) % np;
        f[i].x = 0.25 * old[p].x + 0.5 * old[i].x + 0.25 * old[nx].x;
        f[i].y = 0.25 * old[p].y + 0.5 * old[i].y + 0.25 * old[nx].y;
      }
    }
  }
  // Короткие надсечки градируем как СВОЮ метку: сравниваем её центр с центром
  // одноместной надсечки 50-го размера (после выравнивания). Тогда она уезжает
  // на то же место по шву, что и положено по схеме градации 50→52, а форма и
  // длина самой метки не меняются, даже если вершины в PDF записаны в обратном
  // порядке. Это не «прилипание к ближайшей вершине» — именно перенос метки.
  for (let pi = 0; pi < tgt.paths.length; pi++) {
    if (pi === tgt.outer || pi === tgt.seam) continue;
    const ip = tgt.paths[pi];
    if (ip.closed || ip.points.length < 2) continue;
    let len = 0;
    for (let k = 1; k < ip.points.length; k++) len += Math.hypot(ip.points[k].x - ip.points[k - 1].x, ip.points[k].y - ip.points[k - 1].y);
    if (len < 0.2 || len > 2) continue; // только короткие метки-надсечки
    const rec = paths[pi];
    if (rec.source === null) continue;
    const tc = centroid(ip.points), sc = centroid(aligned[rec.source]);
    const d = { x: tc.x - sc.x, y: tc.y - sc.y };
    for (const q of rec.delta) { q.x = d.x; q.y = d.y; }
  }
  if (normalizeName(tgt.name) === "спинка 2 дет") {
    const seam = tgt.seam ?? tgt.outer;
    stabilizeBackContour(tgt, paths, aligned, seam, anchor && anchor.path === seam ? anchor.vertex : -1, 2, true);
    if (tgt.seam !== null && tgt.outer !== seam) stabilizeBackContour(tgt, paths, aligned, tgt.outer, -1, 5, true);
  } else if (normalizeName(tgt.name) === "перед 2 дет" || normalizeName(tgt.name).includes("вытачек переда")) {
    const seam = tgt.seam ?? tgt.outer;
    // Угол на боку талии (P7, вершина 54): при сопоставлении по ближайшей
    // точке бралось ребро, а не вершина 50-го — угол 58-го становился 91°
    // вместо 85°. Ставим вершину по ближайшей ВЕРШИНЕ источника.
    const sIdx = paths[seam].source;
    if (sIdx !== null) {
      const S = aligned[sIdx], pts = tgt.paths[seam].points, i = 54;
      let bj = 0, bd = Infinity;
      for (let j = 0; j < S.length; j++) { const d = (S[j].x - pts[i].x) ** 2 + (S[j].y - pts[i].y) ** 2; if (d < bd) { bd = d; bj = j; } }
      paths[seam].delta[i].x = pts[i].x - S[bj].x; paths[seam].delta[i].y = pts[i].y - S[bj].y;
    }
    stabilizeBackContour(tgt, paths, aligned, seam, anchor && anchor.path === seam ? anchor.vertex : -1, 5, false);
    if (tgt.seam !== null && tgt.outer !== seam) stabilizeBackContour(tgt, paths, aligned, tgt.outer, -1, 5, false);
  } else if (normalizeName(tgt.name).startsWith("обтачка горловины переда")) {
    // Обтачка горловины переда: вершины в PDF расставлены неравномерно,
    // поэтому и nearest-поле, и аффинное приближение теряли шаг градации
    // (особенно в нижней части) или меняли угол. Внешний контур ведём по доле
    // периметра, а сам шов — по угловым меткам 50→52 (см. helper выше).
    morphClosedPathsFromSource(tgt, paths, aligned);
    morphFacingSeamFromLandmarks(tgt, paths, aligned, anchor);
  } else if (normalizeName(tgt.name).startsWith("обтачка горловины спинки")) {
    // Симметричная дуга с разным числом вершин у размеров: ведём Δ по углам
    // и длине дуги, чтобы не получить перекос и излом после смены опоры.
    morphBackFacingFromLandmarks(tgt, paths, aligned, anchor);
  } else if (normalizeName(tgt.name) === "рукав 2 дет") {
    const seam = tgt.seam ?? tgt.outer;
    stabilizeBackContour(tgt, paths, aligned, seam, -1, 5, false);
    if (tgt.seam !== null && tgt.outer !== seam) stabilizeBackContour(tgt, paths, aligned, tgt.outer, -1, 5, false);
    // Нижняя часть оката (50–63) получилась чуть более вогнутой, чем у 52-го.
    // Подтягиваем её к хорде на 20%: конец кривой не смещается, длина оката
    // меняется лишь на сотые доли см, а угол становится мягче.
    const pts = tgt.paths[seam].points, delta = paths[seam].delta;
    if (pts.length >= 64) {
      const Q = pts.map((q, i) => ({ x: q.x + 3 * delta[i].x, y: q.y + 3 * delta[i].y }));
      const i0 = 50, i1 = 63, A = Q[i0], Z = Q[i1], vx = Z.x - A.x, vy = Z.y - A.y, l2 = vx * vx + vy * vy || 1;
      if (l2 > 1e-9) for (let i = i0 + 1; i < i1; i++) {
        const t = ((Q[i].x - A.x) * vx + (Q[i].y - A.y) * vy) / l2;
        const px = A.x + t * vx, py = A.y + t * vy;
        const nx = px + 0.8 * (Q[i].x - px), ny = py + 0.8 * (Q[i].y - py);
        delta[i].x = (nx - pts[i].x) / 3; delta[i].y = (ny - pts[i].y) / 3;
      }
    }
  }
  // Финальное сглаживание поля Δ на плавных участках: частные поправки выше
  // (например, stabilizeBackContour) могут снова внести знакопеременный
  // «бугор» вдоль длинного среза. Именно он давал излом нижнего среза переда
  // и «гуляющую» пройму спинки. Между углами поле Δ проводим линейно ПО ДЛИНЕ
  // ДУГИ: тогда новые размеры повторяют плавную форму 52-го, а не дрожат на
  // коротких рёбрах полилинии. Только для основных деталей лифа/юбок: у обтачек
  // и поясов своя форма поля, и глобальная линейность её ломала.
  const smoothName = normalizeName(tgt.name);
  const smoothMainPieces = new Set(["перед 2 дет", "м/р вытачек переда", "спинка 2 дет", "рукав 2 дет", "нижняя часть переда 1 дет", "нижняя часть спинки 2 дет"]);
  if (smoothMainPieces.has(smoothName)) for (let pi = 0; pi < tgt.paths.length; pi++) {
    const tp = tgt.paths[pi], f = paths[pi].delta, np = tp.points.length;
    if (!tp.closed || np < 5) continue;
    const corner = tp.points.map((q, i) => {
      if (anchor && pi === anchor.path && i === anchor.vertex) return true;
      const aa = tp.points[(i - 1 + np) % np], bb = tp.points[(i + 1) % np];
      const a1 = Math.atan2(q.y - aa.y, q.x - aa.x), a2 = Math.atan2(bb.y - q.y, bb.x - q.x);
      let turn = Math.abs(a2 - a1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
      return turn > (10 * Math.PI) / 180;
    });
    const cornerIdx: number[] = [];
    for (let i = 0; i < np; i++) if (corner[i]) cornerIdx.push(i);
    if (cornerIdx.length < 2) continue;
    for (let ci = 0; ci < cornerIdx.length; ci++) {
      const i0 = cornerIdx[ci], i1 = cornerIdx[(ci + 1) % cornerIdx.length];
      const d0 = f[i0], d1 = f[i1];
      // Длина дуги между соседними углами.
      let total = 0, j = i0;
      while (j !== i1) {
        const k = (j + 1) % np;
        total += Math.hypot(tp.points[k].x - tp.points[j].x, tp.points[k].y - tp.points[j].y);
        j = k;
      }
      if (total < 1e-9) continue;
      let s = 0; j = i0;
      for (let step = 0; step < np; step++) {
        const k = (j + 1) % np;
        s += Math.hypot(tp.points[k].x - tp.points[j].x, tp.points[k].y - tp.points[j].y);
        if (k === i1) break;
        const t = s / total;
        f[k].x = d0.x + (d1.x - d0.x) * t;
        f[k].y = d0.y + (d1.y - d0.y) * t;
        j = k;
      }
    }
  }
  // Красная опорная точка может лежать на пересечении нескольких линий
  // (например, у переда — середина талии на срезе).
  // После сглаживания гасим совпадающие вершины плавно, чтобы не было излома.
  pinAnchorCoincidentVertices(tgt, paths, anchor);
  // Припуск ведём тем же полем, что шов (после сглаживания шва), и только
  // затем привязываем короткие надсечки рукава к этому же полю.
  deriveOuterFromSeam(tgt, paths);
  syncSleeveMarks(tgt, paths);
  let sum = 0, max = 0, n = 0;
  for (const d of outerDelta) { const v = Math.hypot(d.x, d.y); sum += v; max = Math.max(max, v); n++; }
  const so = src.paths[src.outer].points;
  const alignedOuter = translate(rotate(so, a.angle * RAD), a.dx, a.dy);
  const bS = bounds(alignedOuter), bT = bounds(tgt.paths[tgt.outer].points);
  return {
    targetPieceId: tgt.id,
    sourcePieceId: src.id,
    alignment: a,
    paths,
    avg: n ? sum / n : 0,
    max,
    dWidth: bT.maxX - bT.minX - (bS.maxX - bS.minX),
    dHeight: bT.maxY - bT.minY - (bS.maxY - bS.minY),
  };
}

/** Создаёт новый размер из базовой детали и приращения: P_new = P + k × ΔP. */
export function applyIncrement(target: GradingPiece, inc: IncrementResult, k: number): GradingPiece {
  return {
    ...target,
    id: target.id + ":" + k,
    paths: target.paths.map((p, i) => ({
      ...p,
      points: p.points.map((pt, j) => {
        const d = inc.paths[i]?.delta[j];
        return { x: pt.x + k * (d?.x ?? 0), y: pt.y + k * (d?.y ?? 0) };
      }),
    })),
  };
}

export function applyIncrementToPiece(target: GradingPiece, inc: IncrementResult, k: number): GradingPiece {
  return applyIncrement(target, inc, k);
}

const polyline = (points: Point[]) => ({
  points,
  angle1: 0,
  angle2: 0,
  length: 0,
});

/** Превращает импортированную деталь в Piece мастерской: раскройный контур — припуск, линия шва — контур. */
export function pieceFromGrading(src: GradingPiece, color = 1): Piece {
  const toClosed = (p: Point[]) => {
    const q = normalizeClosed(p);
    return clockwise(q);
  };
  const outer = src.paths[src.outer]?.points ?? [];
  const seamPts = src.seam !== null ? src.paths[src.seam]?.points ?? null : null;
  const allowancePoints = outer.length ? toClosed(outer) : [];
  const outlinePoints = seamPts && seamPts.length ? toClosed(seamPts) : allowancePoints;
  const used = new Set<number>([src.outer]);
  if (src.seam !== null) used.add(src.seam);
  const inner = src.paths.filter((_, i) => !used.has(i)).map((p) => {
    const text = p.closed ? [...normalizeClosed(p.points), p.points[0]] : p.points;
    return polyline(text);
  }).filter((p) => p.points.length >= 2);
  // Замкнутый outline должен быть с повтором первой точки.
  const closePts = (pts: Point[]) => [...pts, pts[0]];
  const outline = primitive(closePts(outlinePoints));
  const allowance = seamPts ? primitive(closePts(allowancePoints)) : null;
  return {
    kind: "piece",
    name: src.name,
    count: src.count,
    color,
    outline,
    allowance,
    inner,
    innerPoints: [],
    texts: [],
    notches: [],
    grain: null,
    area: Math.abs(pathArea(outlinePoints)),
    center: centroid(outlinePoints),
  };
}

function primitive(points: Point[]) {
  return { points, angle1: 0, angle2: 0, length: 0 };
}

export function alignScore(src: GradingPiece, tgt: GradingPiece): number {
  return alignPiece(src, tgt).score;
}

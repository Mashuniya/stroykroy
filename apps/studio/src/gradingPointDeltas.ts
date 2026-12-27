import { normalizeName, type GradingPiece } from "./gradingModel";
import { GRADING_POINTS } from "./gradingPoints";
import {
  assemblyPlacementTransform, deltaToAssembly, sheetDeltaFromAssembly,
  type AssemblyPlacementKey,
} from "./gradingAssembly";
import { computeAnchoredIncrement, waistAnchorFor } from "./gradingAnchor";
import { syncSleeveMarks, type IncrementResult } from "./gradingIncrement";

export interface PointDeltaValue { dx: number; dy: number }
/** Ручная правка может менять только одну координату; вторая остаётся автоматической. */
export type PointOverrideValue = Partial<PointDeltaValue>;

/** Все Δ на карте — с точностью 0,1 см (1 мм), как и поля ввода раздела 6. */
export const pointDeltaRound = (v: number) => Math.round((v + Math.sign(v) * 1e-9) * 10) / 10;

/** Вид точки в GRADING_POINTS → имя базовой детали 52-го размера. */
export const GRADING_POINT_KIND_PIECE: Record<string, string> = {
  F: "ПЕРЕД 2 ДЕТ",
  B: "СПИНКА 2 ДЕТ",
  LF: "НИЖНЯЯ ЧАСТЬ ПЕРЕДА 1 ДЕТ",
  LB: "НИЖНЯЯ ЧАСТЬ СПИНКИ 2 ДЕТ",
  SL: "РУКАВ 2 ДЕТ",
};

/** Вид точки → копия собранного изделия (система координат GRADING_POINTS). */
export const GRADING_POINT_KIND_PLACEMENT: Record<string, AssemblyPlacementKey> = {
  F: "front",
  B: "back",
  LF: "frontSkirt",
  LB: "backSkirt",
  SL: "sleeve",
};

export const GRADING_POINT_KIND_LABEL: Record<string, string> = {
  F: "перед",
  B: "спинка",
  LF: "юбка переда",
  LB: "юбка спинки",
  SL: "рукав",
};

export function gradingPieceForKind(pieces: GradingPiece[], kind: string): GradingPiece | undefined {
  const name = GRADING_POINT_KIND_PIECE[kind];
  if (!name) return undefined;
  const key = normalizeName(name);
  return pieces.find((p) => normalizeName(p.name) === key);
}

/**
 * Базовые Δ всех 29 контрольных точек для перехода 50→52 в координатах
 * собранного изделия. Для каждой детали начало отсчёта — её красная опорная
 * точка (waistAnchorFor), ровно та, по которой деталь выравнивается в
 * findIncrements и на превью. Поэтому Δ(опоры) = (0, 0), а у П3 и С4 уже нет
 * искусственных нулей: они считаются как обычные точки.
 */
export function computePointBaseline(input: {
  toPieces: GradingPiece[];
  sourceFor: (base: GradingPiece) => GradingPiece | undefined;
  forcedAngleFor?: (base: GradingPiece) => number | undefined;
  globalAngle?: number;
}): Record<string, PointDeltaValue> {
  const out: Record<string, PointDeltaValue> = {};
  for (const kind of Object.keys(GRADING_POINT_KIND_PIECE)) {
    const placement = GRADING_POINT_KIND_PLACEMENT[kind];
    if (!placement) continue;
    const base = gradingPieceForKind(input.toPieces, kind);
    if (!base) continue;
    const src = input.sourceFor(base);
    if (!src) continue;
    let inc: IncrementResult;
    try {
      inc = computeAnchoredIncrement(
        src,
        base,
        input.forcedAngleFor?.(base),
        input.globalAngle ?? 0,
        waistAnchorFor(base),
      );
    } catch {
      continue;
    }
    for (const g of GRADING_POINTS) {
      if (g.kind !== kind) continue;
      const d = inc.paths[g.path]?.delta[g.vertex];
      const p = base.paths[g.path]?.points[g.vertex];
      if (!d || !p) continue;
      const asm = deltaToAssembly(placement, p, d);
      out[g.code] = { dx: pointDeltaRound(asm.x), dy: pointDeltaRound(asm.y) };
    }
  }
  return out;
}

/**
 * Налагает правки Δ из раздела 6 на уже готовое поле приращения базовой детали.
 * Значение в редакторе задано в координатах сборки, поэтому переводим его
 * обратно в координаты листа 52 и подставляем в нужную вершину контура/метки.
 */
export function applyPointOverrides(
  inc: IncrementResult,
  base: GradingPiece,
  overrides: Record<string, PointOverrideValue>,
): IncrementResult {
  const baseKey = normalizeName(base.name);
  // Какие вершины контура заняты другими контрольными точками: через них
  // плавную поправку не протаскиваем, чтобы правка одной точки не меняла
  // молча Δ соседней контрольной точки.
  const controlVertices = new Map<number, Set<number>>();
  const anchor = waistAnchorFor(base);
  const anchorPoint = anchor ? base.paths[anchor.path]?.points[anchor.vertex] : undefined;
  for (const g of GRADING_POINTS) {
    if (normalizeName(GRADING_POINT_KIND_PIECE[g.kind] ?? "") !== baseKey) continue;
    let set = controlVertices.get(g.path);
    if (!set) { set = new Set<number>(); controlVertices.set(g.path, set); }
    set.add(g.vertex);
  }
  // Сама красная опора и все вершины, совпадающие с ней, — тоже «замки»:
  // правка соседней контрольной точки не должна сдвигать начало отсчёта
  // (у рукава это теперь нижняя центральная метка, у переда — талия на срезе).
  if (anchorPoint) {
    for (let pi = 0; pi < base.paths.length; pi++) {
      const pts = base.paths[pi].points;
      for (let vi = 0; vi < pts.length; vi++) {
        if (Math.hypot(pts[vi].x - anchorPoint.x, pts[vi].y - anchorPoint.y) >= 0.001) continue;
        let set = controlVertices.get(pi);
        if (!set) { set = new Set<number>(); controlVertices.set(pi, set); }
        set.add(vi);
      }
    }
  }
  let changed = false;
  const seamBefore = base.seam !== null ? inc.paths[base.seam]?.delta.map((q) => ({ x: q.x, y: q.y })) : undefined;
  const outerBefore = inc.paths[base.outer]?.delta.map((q) => ({ x: q.x, y: q.y }));
  for (const g of GRADING_POINTS) {
    const ov = overrides[g.code];
    if (!ov) continue;
    if (normalizeName(GRADING_POINT_KIND_PIECE[g.kind] ?? "") !== baseKey) continue;
    const rec = inc.paths[g.path];
    const p = base.paths[g.path]?.points[g.vertex];
    const placement = GRADING_POINT_KIND_PLACEMENT[g.kind];
    if (!rec?.delta[g.vertex] || !p || !placement) continue;
    // Красная опорная точка сборки — нулевой отсчёт: как бы старая правка
    // ни была сохранена, её Δ не может уводить опору от красного кольца.
    if (anchorPoint && Math.hypot(p.x - anchorPoint.x, p.y - anchorPoint.y) < 0.001) continue;
    const cur = rec.delta[g.vertex];
    // Не заданная рукой координата остаётся исходной (не округлённой) Δ поля.
    const curAsm = deltaToAssembly(placement, p, cur);
    const desired = { dx: ov.dx ?? curAsm.x, dy: ov.dy ?? curAsm.y };
    const target = sheetDeltaFromAssembly(placement, p, { x: desired.dx, y: desired.dy });
    const cx = target.x - cur.x, cy = target.y - cur.y;
    if (Math.abs(cx) > 1e-9 || Math.abs(cy) > 1e-9) {
      const pts = base.paths[g.path].points;
      const locked = new Set(controlVertices.get(g.path) ?? []);
      locked.delete(g.vertex);
      const weights = smoothVertexWeights(pts, base.paths[g.path].closed, g.vertex, locked);
      for (let j = 0; j < rec.delta.length && j < weights.length; j++) {
        const w = weights[j];
        if (w <= 0) continue;
        rec.delta[j].x += cx * w;
        rec.delta[j].y += cy * w;
      }
      // Сама контрольная точка должна попасть в заданное Δ точно.
      rec.delta[g.vertex] = { x: target.x, y: target.y };
    }
    changed = true;
  }
  // Правка точки шва должна тянуть за собой и внешний контур припуска.
  // Для каждой вершины припуска берём ближайшую точку шва и добавляем ту же
  // поправку Δ (линейно по ребру шва). Тогда при включённых припусках шов и
  // наружный контур остаются согласованными.
  if (changed && base.seam !== null && seamBefore) {
    const sm = base.seam, om = base.outer;
    const sd = inc.paths[sm]?.delta, od = inc.paths[om]?.delta;
    if (sd && od) {
      const S = base.paths[sm].points, n = S.length;
      for (let oi = 0; oi < od.length; oi++) {
        const q = base.paths[om].points[oi];
        let best = Infinity, bj = 0, bt = 0;
        for (let j = 0; j < n; j++) {
          const k = (j + 1) % n, a = S[j], b = S[k];
          const vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy || 1e-12;
          let t = ((q.x - a.x) * vx + (q.y - a.y) * vy) / l2;
          t = Math.max(0, Math.min(1, t));
          const d = Math.hypot(q.x - (a.x + t * vx), q.y - (a.y + t * vy));
          if (d < best) { best = d; bj = j; bt = t; }
        }
        const k = (bj + 1) % n;
        const c0x = sd[bj].x - seamBefore[bj].x, c0y = sd[bj].y - seamBefore[bj].y;
        const c1x = sd[k].x - seamBefore[k].x, c1y = sd[k].y - seamBefore[k].y;
        od[oi].x += c0x * (1 - bt) + c1x * bt;
        od[oi].y += c0y * (1 - bt) + c1y * bt;
      }
    }
  }
  // Короткие надсечки рукава едут за изменением своего контура (шов или
  // припуск): иначе после правки Р1 они остались бы на прежнем месте.
  // Приращение считаем от исходного Δ надсечки — другие метки не смещаются.
  if (changed && baseKey === "рукав 2 дет" && base.seam !== null && seamBefore) {
    for (const contour of [base.seam, base.outer]) {
      const before = contour === base.seam ? seamBefore : outerBefore;
      if (!before) continue;
      const Q = base.paths[contour].points;
      const contourAfter = inc.paths[contour]?.delta;
      if (!contourAfter) continue;
      const markPaths = contour === base.seam ? [0, 1, 2, 3, 4, 5, 6, 7] : [10, 11, 12, 13, 14, 15, 16, 17];
      for (const pi of markPaths) {
        const mark = inc.paths[pi]?.delta;
        const mp = base.paths[pi]?.points?.[0];
        if (!mark || !mp) continue;
        let bj = -1, bd = 0.05;
        for (let j = 0; j < Q.length; j++) {
          const d = Math.hypot(Q[j].x - mp.x, Q[j].y - mp.y);
          if (d < bd) { bd = d; bj = j; }
        }
        if (bj < 0) continue;
        const dx = contourAfter[bj].x - before[bj].x;
        const dy = contourAfter[bj].y - before[bj].y;
        for (const q of mark) { q.x += dx; q.y += dy; }
      }
    }
  }
  if (changed) {
    // В findIncrements контрольные точки лежат на линии шва, а раньше «ср./макс.»
    // считались только по внешнему контуру — правка Δ меняла чертёж, но не числа
    // в таблице. Считаем статистику по шву и контуру вместе, чтобы правка была
    // видна и численно.
    const contourPaths = new Set<number>([base.outer]);
    if (base.seam !== null) contourPaths.add(base.seam);
    let sum = 0, mx = 0, n = 0;
    for (const pi of contourPaths) {
      for (const q of inc.paths[pi]?.delta ?? []) {
        const v = Math.hypot(q.x, q.y);
        sum += v; mx = Math.max(mx, v); n++;
      }
    }
    inc.avg = n ? sum / n : 0;
    inc.max = mx;
  }
  // Все надсечки рукава перепривязываем к своим контурам: после правки Р1
  // внутренняя метка оката едет со швом, внешняя — с контуром припуска.
  if (baseKey === "рукав 2 дет") syncSleeveMarks(base, inc.paths);
  return inc;
}

// Плавная локальная правка одной вершины полилинии: точка двигается точно,
// соседние вершины — вместе с ней (угол/направление отрезков сохраняются),
// затем поправка плавно затухает ПО ДЛИНЕ ДУГИ (а не по номеру вершины —
// иначе на коротких/длинных рёбрах появляется «извилистость» проймы).
// На пути стоят «замки» — другие контрольные точки: до них поправка не доходит.
const SMOOTH_SIGMA_CM = 8;

function smoothVertexWeights(points: { x: number; y: number }[], closed: boolean, center: number, locked: Set<number>): number[] {
  const length = points.length;
  const w = new Array<number>(length).fill(0);
  w[center] = 1;
  if (length < 2) return w;
  // Ядро — расстояние до ближайших соседних вершин, чтобы направление
  // примыкающих отрезков у контрольной точки сохранилось.
  let core = 0;
  for (const dir of [1, -1]) {
    let j = center + dir;
    if (closed) j = ((j % length) + length) % length;
    if (j < 0 || j >= length || locked.has(j)) continue;
    core = Math.max(core, Math.hypot(points[j].x - points[center].x, points[j].y - points[center].y));
  }
  for (const dir of [1, -1]) {
    let s = 0;
    let prev = center;
    for (let k = 1; k < length; k++) {
      let j = center + dir * k;
      if (closed) j = ((j % length) + length) % length;
      else if (j < 0 || j >= length) break;
      if (j === center) break;
      s += Math.hypot(points[j].x - points[prev].x, points[j].y - points[prev].y);
      prev = j;
      if (locked.has(j)) break;
      const z = Math.max(0, s - core) / SMOOTH_SIGMA_CM;
      const weight = Math.exp(-z * z);
      w[j] = Math.max(w[j], weight);
    }
  }
  return w;
}

/**
 * Δ поля приращения, переведённые обратно в координаты сборки, — то, что
 * реально лежит в increments после применения правок. Нужно для числового
 * контроля в редакторе: поле «задано» и поле «в findIncrements» должны совпасть.
 */
export function pointValuesFromIncrements(
  pieces: GradingPiece[],
  increments: Record<string, IncrementResult>,
): Record<string, PointDeltaValue> {
  const out: Record<string, PointDeltaValue> = {};
  for (const kind of Object.keys(GRADING_POINT_KIND_PIECE)) {
    const placement = GRADING_POINT_KIND_PLACEMENT[kind];
    if (!placement) continue;
    const base = gradingPieceForKind(pieces, kind);
    if (!base) continue;
    const inc = increments[base.id];
    if (!inc) continue;
    for (const g of GRADING_POINTS) {
      if (g.kind !== kind) continue;
      const d = inc.paths[g.path]?.delta[g.vertex];
      const p = base.paths[g.path]?.points[g.vertex];
      if (!d || !p) continue;
      const asm = deltaToAssembly(placement, p, d);
      out[g.code] = { dx: pointDeltaRound(asm.x), dy: pointDeltaRound(asm.y) };
    }
  }
  return out;
}

export interface PointAnchorMarker {
  kind: string;
  label: string;
  x: number;
  y: number;
  /** Код контрольной точки, если красная опора совпадает с одной из 29 точек. */
  code?: string;
}

/** Где на собранном 52-м изделии стоят красные опорные точки деталей. */
export function pointAnchorsFor(pieces: GradingPiece[]): PointAnchorMarker[] {
  const out: PointAnchorMarker[] = [];
  for (const kind of Object.keys(GRADING_POINT_KIND_PIECE)) {
    const placement = GRADING_POINT_KIND_PLACEMENT[kind];
    if (!placement) continue;
    const base = gradingPieceForKind(pieces, kind);
    if (!base) continue;
    const anchor = waistAnchorFor(base);
    if (!anchor) continue;
    const p = base.paths[anchor.path]?.points[anchor.vertex];
    if (!p) continue;
    const q = assemblyPlacementTransform(placement)(p);
    // Опора может быть одной из 29 точек: у спинки это та же вершина шва (С6),
    // у юбок — внутренняя метка, совпадающая с Ю2/З1 по месту. У рукава опора
    // теперь нижний передний угол Р4, поэтому Р1 свободна для правки.
    // Сначала ищем ту же вершину пути, затем — ближайшую точку по координатам.
    const sameVertex = GRADING_POINTS.find((g) => g.kind === kind && g.path === anchor.path && g.vertex === anchor.vertex);
    const hit = sameVertex ?? GRADING_POINTS.find((g) => g.kind === kind && Math.hypot(g.x - q.x, g.y - q.y) < 0.08);
    out.push({
      kind,
      label: GRADING_POINT_KIND_LABEL[kind] ?? kind,
      x: hit?.x ?? q.x,
      y: hit?.y ?? q.y,
      code: hit?.code,
    });
  }
  return out;
}

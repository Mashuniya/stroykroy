import type { Point } from "@stroykroy/pattern-engine";
import {
  type GradingPath, type GradingPiece, normalizeClosed, parseCount, pathArea, pickPieceName, pickSizeText,
} from "./gradingModel";

type Mat = [number, number, number, number, number, number];
const I: Mat = [1, 0, 0, 1, 0, 0];

function mul(A: Mat, B: Mat): Mat {
  return [
    A[0] * B[0] + A[2] * B[1],
    A[1] * B[0] + A[3] * B[1],
    A[0] * B[2] + A[2] * B[3],
    A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4],
    A[1] * B[4] + A[3] * B[5] + A[5],
  ];
}
const applyMat = (m: Mat, p: Point): Point => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

interface GNode {
  parent: GNode | null;
  children: GNode[];
  paths: GradingPath[];
  texts: string[];
  ctm: Mat;
}

const newNode = (parent: GNode | null, ctm: Mat): GNode => ({ parent, children: [], paths: [], texts: [], ctm });

function glyphText(g: unknown): string {
  if (!g || typeof g !== "object") return "";
  const o = g as { unicode?: string; fontChar?: string };
  return typeof o.unicode === "string" ? o.unicode : typeof o.fontChar === "string" ? o.fontChar : "";
}
function textFromShow(args: unknown[]): string {
  const arr = args?.[0];
  if (!Array.isArray(arr)) return "";
  let s = "";
  for (const a of arr) {
    if (Array.isArray(a)) s += a.map(glyphText).join("");
    else if (typeof a === "string") s += a;
    else s += glyphText(a);
  }
  return s;
}

/** Собирает точки одного constructPath (может содержать несколько подконтуров). */
function buildSubpaths(ops: number[], coords: number[], ctm: Mat, O: Record<string, number>, pageH: number): GradingPath[] {
  const out: GradingPath[] = [];
  let cur: GradingPath | null = null;
  let x = 0, y = 0, j = 0;
  const PT = 2.54 / 72; // пункты → сантиметры
  const toPage = (px: number, py: number) => {
    const q = applyMat(ctm, { x: px, y: py });
    return { x: q.x * PT, y: (pageH - q.y) * PT }; // Y вверх (PDF) → Y вниз (мастерская)
  };
  const finish = () => {
    if (cur && cur.points.length >= 2) out.push(cur);
    cur = null;
  };
  const cubic = (p0: Point, c1: Point, c2: Point, p3: Point) => {
    const n = 12;
    for (let t = 1; t <= n; t++) {
      const u = 1 - t / n;
      const q = {
        x: u * u * u * p0.x + 3 * u * u * (t / n) * c1.x + 3 * u * (t / n) * (t / n) * c2.x + (t / n) ** 3 * p3.x,
        y: u * u * u * p0.y + 3 * u * u * (t / n) * c1.y + 3 * u * (t / n) * (t / n) * c2.y + (t / n) ** 3 * p3.y,
      };
      if (!cur) cur = { points: [], closed: false };
      cur.points.push(q);
    }
  };
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op === O.rectangle) {
      const a = toPage(coords[j++], coords[j++]), b = toPage(coords[j++], coords[j++]);
      finish();
      out.push({ points: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], closed: true });
      cur = null;
      continue;
    }
    if (op === O.moveTo) {
      const p = toPage(coords[j++], coords[j++]);
      finish();
      cur = { points: [p], closed: false };
      x = p.x; y = p.y;
    } else if (op === O.lineTo) {
      const p = toPage(coords[j++], coords[j++]);
      if (!cur) cur = { points: [], closed: false };
      cur.points.push(p); x = p.x; y = p.y;
    } else if (op === O.curveTo) {
      const p0 = { x, y };
      const c1 = toPage(coords[j++], coords[j++]);
      const c2 = toPage(coords[j++], coords[j++]);
      const p3 = toPage(coords[j++], coords[j++]);
      if (!cur) cur = { points: [], closed: false };
      cubic(p0, c1, c2, p3); x = p3.x; y = p3.y;
    } else if (op === O.curveTo2) {
      const p0 = { x, y };
      const c2 = toPage(coords[j++], coords[j++]);
      const p3 = toPage(coords[j++], coords[j++]);
      if (!cur) cur = { points: [], closed: false };
      cubic(p0, p0, c2, p3); x = p3.x; y = p3.y;
    } else if (op === O.curveTo3) {
      const p0 = { x, y };
      const c1 = toPage(coords[j++], coords[j++]);
      const p3 = toPage(coords[j++], coords[j++]);
      if (!cur) cur = { points: [], closed: false };
      cubic(p0, c1, p3, p3); x = p3.x; y = p3.y;
    } else if (op === O.closePath) {
      if (cur) cur.closed = true;
    }
  }
  finish();
  // нормализуем замкнутые контуры: убираем повтор первой точки
  for (const p of out) if (p.closed) p.points = normalizeClosed(p.points);
  return out;
}

function allPaths(n: GNode): GradingPath[] {
  const out = [...n.paths];
  for (const c of n.children) out.push(...allPaths(c));
  return out;
}
function allTexts(n: GNode): string[] {
  const out = [...n.texts];
  for (const c of n.children) out.push(...allTexts(c));
  return out;
}
function hasClosed(n: GNode): boolean {
  return n.paths.some((p) => p.closed) || n.children.some(hasClosed);
}

function makePieceFromNode(n: GNode, pageW: number, pageH: number, size?: string | null): GradingPiece | null {
  let paths = allPaths(n);
  // страница-рамка (в векторных PDF CorelDRAW вокруг всего листа) не является лекалом
  paths = paths.filter((p) => {
    if (!p.closed || p.points.length < 4) return true;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const q of p.points) { minX = Math.min(minX, q.x); minY = Math.min(minY, q.y); maxX = Math.max(maxX, q.x); maxY = Math.max(maxY, q.y); }
    return !(maxX - minX > pageW * 0.95 && maxY - minY > pageH * 0.95);
  });
  const closed = paths.map((p, i) => ({ i, p, a: Math.abs(pathArea(p.points)) })).filter((x) => x.p.closed && x.p.points.length >= 3).sort((a, b) => b.a - a.a);
  if (!closed.length) return null;
  const outer = closed[0].i;
  const seam = closed.length > 1 && closed[1].a / Math.max(1e-6, closed[0].a) > 0.45 ? closed[1].i : null;
  const texts = allTexts(n);
  const name = pickPieceName(texts) || `Деталь ${paths.length}`;
  return {
    id: "",
    name,
    count: parseCount(name),
    paths,
    outer,
    seam,
    sourceSize: size ?? undefined,
  };
}

function collectPieces(n: GNode, pageW: number, pageH: number): GradingNodePieceResult[] {
  const childPieces = n.children.flatMap((c) => collectPieces(c, pageW, pageH));
  if (childPieces.length) return childPieces;
  if (!hasClosed(n)) return [];
  const texts = allTexts(n);
  if (!pickPieceName(texts)) return [];
  const piece = makePieceFromNode(n, pageW, pageH);
  return piece ? [{ node: n, piece }] : [];
}

interface GradingNodePieceResult { node: GNode; piece: GradingPiece }

/**
 * Превращает operator list страницы PDF в детали. Поддерживает «группы» q/Q:
 * каждая группа с замкнутым контуром и осмысленной подписью считается деталью.
 */
export interface PdfPageExtraction { pieces: GradingPiece[]; texts: string[] }

export function piecesFromOperatorList(
  fnArray: number[], argsArray: unknown[], O: Record<string, number>, pageWpt: number, pageHpt: number,
): PdfPageExtraction {
  const root = newNode(null, I);
  let cur = root;
  let lastPaths: GradingPath[] = [];
  const pageH = pageHpt;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i], args = argsArray[i] as unknown[];
    if (fn === O.save) {
      const c = newNode(cur, [...cur.ctm] as Mat);
      cur.children.push(c); cur = c;
    } else if (fn === O.restore) {
      if (cur.parent) cur = cur.parent;
    } else if (fn === O.transform) {
      const m = args as unknown as number[];
      cur.ctm = mul(cur.ctm, [m[0], m[1], m[2], m[3], m[4], m[5]]);
    } else if (fn === O.constructPath) {
      const pathOps = (args?.[0] as number[]) ?? [];
      const coords = (args?.[1] as number[]) ?? [];
      const subs = buildSubpaths(pathOps, coords, cur.ctm, O, pageH);
      cur.paths.push(...subs);
      lastPaths = subs;
    } else if (fn === O.closePath) {
      // обрабатывается внутри constructPath; сюда попадает только как отдельная операция
      if (lastPaths.length) lastPaths[lastPaths.length - 1].closed = true;
    } else if (fn === O.closeStroke || fn === O.closeFillStroke || fn === O.closeEOFillStroke) {
      if (lastPaths.length) lastPaths[lastPaths.length - 1].closed = true;
    } else if (fn === O.fill || fn === O.eoFill || fn === O.fillStroke || fn === O.eoFillStroke) {
      // заливка замыкает последний подконтур
      if (lastPaths.length && !lastPaths[lastPaths.length - 1].closed) lastPaths[lastPaths.length - 1].closed = true;
    }
    if (fn === O.stroke || fn === O.closeStroke || fn === O.fill || fn === O.eoFill || fn === O.fillStroke || fn === O.eoFillStroke || fn === O.closeFillStroke || fn === O.closeEOFillStroke || fn === O.endPath) {
      // нормализация уже замкнутых контуров
      for (const p of lastPaths) if (p.closed) p.points = normalizeClosed(p.points);
      lastPaths = [];
    }
    if (fn === O.showText || fn === O.showSpacedText || fn === O.nextLineShowText || fn === O.nextLineSetSpacingShowText) {
      const s = textFromShow(args);
      if (s.trim()) cur.texts.push(s);
    }
  }
  const pageW = pageWpt * (2.54 / 72);
  const pageHcm = pageHpt * (2.54 / 72);
  const found = collectPieces(root, pageW, pageHcm);
  // Если группировки q/Q нет, но на странице есть осмысленные детали, collectPieces
  // может ничего не вернуть. В таком случае не угадываем: пусть пользователь увидит предупреждение.
  const all = found.map((x, i) => ({ ...x.piece, id: `p${i}` }));
  return { pieces: all, texts: found.flatMap((x) => allTexts(x.node)) };
}

/** Размер, подписанный на самих лекалах (например, «52»). */
export function sizeTextFromTexts(texts: string[]): string | null {
  return pickSizeText(texts);
}

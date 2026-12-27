import type { Point } from "@stroykroy/pattern-engine";

/** Один контур/линия импортированной детали. Точки — в сантиметрах, Y вниз. */
export interface GradingPath {
  points: Point[];
  closed: boolean;
  layer?: string;
}

/** Деталь в том виде, в каком её отдал импорт PDF/DXF. */
export interface GradingPiece {
  id: string;
  name: string;
  count?: number;
  paths: GradingPath[];
  /** индекс внешнего (раскройного) контура */
  outer: number;
  /** индекс линии шва, если она есть отдельно от раскройного контура */
  seam: number | null;
  sourceSize?: string;
}

export interface GradingSet {
  id: string;
  fileName: string;
  sizeLabel: string;
  sizeValue: number | null;
  color: string;
  pieces: GradingPiece[];
}

export const GRADING_SET_COLORS = ["#1f77b4", "#d62728", "#2ca02c", "#9467bd", "#ff7f0e", "#17becf", "#8c564b", "#e377c2", "#7f7f7f", "#bcbd22"];

export const normalizeSpace = (s: string) => s.replace(/\s+/g, " ").trim();
export const normalizeName = (s: string) =>
  normalizeSpace(s)
    .toLowerCase()
    .replace(/[«»"'`.,;:()\[\]{}]/g, " ")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

export function pathArea(points: Point[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

export function normalizeClosed(points: Point[]): Point[] {
  if (points.length > 2) {
    const a = points[0], b = points[points.length - 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) return points.slice(0, -1);
  }
  return points;
}

export function clockwise(points: Point[]): Point[] {
  return pathArea(points) >= 0 ? points : [...points].reverse();
}

export function centroid(points: Point[]): Point {
  if (!points.length) return { x: 0, y: 0 };
  let x = 0, y = 0;
  for (const p of points) { x += p.x; y += p.y; }
  return { x: x / points.length, y: y / points.length };
}

export function pathLength(points: Point[], closed: boolean): number {
  let n = 0;
  for (let i = 1; i < points.length; i++) n += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  if (closed && points.length > 2) n += Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y);
  return n;
}

export function bounds(points: Point[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  return { minX, minY, maxX, maxY };
}

const PIECE_WORDS = /(ПЕРЕД|СПИНК|РУКАВ|ПОЯС|ОБТАЧК|ВОРОТНИК|НИЖНЯЯ|ПРОВЕРКА|М\/Р|ДЕТАЛ|ПОЛОЧК|БОЧОК|КАРМАН|МАНЖЕТ|ПЛАНК|ОБОРК|ВОЛАН|КОКЕТК|ЮБК|БРЮК|ЧАСТЬ|СТОЙК|КАПЮШОН|ПОДБОРТ|ЛИСТОЧ|КЛАПАН|ХЛЯСТИК|ШЛЕВК)/i;

function isExcludedLabel(s: string): boolean {
  const t = normalizeSpace(s);
  if (!t) return true;
  if (/^[-–—\d\s.,]+$/.test(t)) return true;
  if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(t)) return true;
  if (/__/.test(t)) return true;
  if (/^[A-Z0-9]{3,}[_-]/.test(t)) return true;
  if (/^(ОСНОВА|КЛЕЕВАЯ|КОСАЯ|СЛЕВА|ШАБЛОН|ТКАНЬ|МАТЕРИАЛ|СТЕЖКА|ПОДГИБКА|ДУБЛЕРИН|ФЛИЗЕЛИН)\b/i.test(t)) return true;
  if (/^(ПЕЧАТЬ|РАЗМЕР|РОСТ|ДАТА)\b/i.test(t)) return true;
  return false;
}

/** Выбирает из подписей детали наиболее вероятное название (без артикула, размера и служебных строк). */
export function pickPieceName(texts: string[]): string {
  const candidates = [...new Set(texts.map(normalizeSpace).filter((s) => !isExcludedLabel(s)))];
  if (!candidates.length) return "";
  const scored = candidates.map((s) => ({
    s,
    score: (PIECE_WORDS.test(s) ? 1000 : 0) + Math.min(999, s.length),
  }));
  scored.sort((a, b) => b.score - a.score || b.s.length - a.s.length);
  return scored[0].s;
}

export function pickSizeText(texts: string[]): string | null {
  const map = new Map<string, number>();
  for (const raw of texts) {
    const t = normalizeSpace(raw);
    if (!/^\d{2,3}$/.test(t)) continue;
    const n = Number(t);
    // размеры одежды, а не рост и не артикул; рост обычно 150–200
    if (n < 30 || n > 70) continue;
    map.set(t, (map.get(t) ?? 0) + 1);
  }
  const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]);
  return sorted.length ? sorted[0][0] : null;
}

export function parseCount(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const m = /(\d+)\s*(?:дет|дет\.|шт)/i.exec(s);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function uniquePiecesByName<T extends { name: string }>(pieces: T[]): T[] {
  const n = new Map<string, number>();
  for (const p of pieces) {
    const k = normalizeName(p.name);
    const idx = (n.get(k) ?? 0) + 1;
    n.set(k, idx);
    if (idx > 1) p.name = `${p.name} (${idx})`;
  }
  return pieces;
}

export function readFileSizeLabel(name: string): { label: string; value: number | null } {
  const base = name.replace(/\.[^.]+$/, "");
  const nums = base.match(/\d+/g) ?? [];
  // размер — первое число в диапазоне 30..70 (рост 150..220 в этот диапазон не попадает)
  for (const n of nums) {
    const v = Number(n);
    if (v >= 30 && v <= 70) return { label: String(v), value: v };
  }
  return { label: base, value: null };
}

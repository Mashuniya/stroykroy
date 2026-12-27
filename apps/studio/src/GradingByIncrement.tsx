import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { leko } from "@stroykroy/pattern-engine";
import { loadPdfFont } from "./pdfFont";
import {
  GRADING_SET_COLORS, normalizeName, readFileSizeLabel,
  type GradingPath, type GradingPiece, type GradingSet,
} from "./gradingModel";
import {
  alignPiece, applyIncrement, pieceFromGrading,
  type Alignment, type IncrementResult,
} from "./gradingIncrement";
import { anchorAlignment, computeAnchoredIncrement, waistAnchorFor } from "./gradingAnchor";
import { importPdfFile } from "./gradingImportPdf";
import { importDxfFile } from "./gradingImportDxf";
import { assembleOrder2, assemblySvg } from "./gradingAssembly";
import GradingPointEditor from "./GradingPointEditor";
import { GRADING_POINTS } from "./gradingPoints";
import {
  applyPointOverrides, computePointBaseline, GRADING_POINT_KIND_PIECE, pointAnchorsFor,
  pointDeltaRound, pointValuesFromIncrements,
  type PointDeltaValue, type PointOverrideValue,
} from "./gradingPointDeltas";
import {
  loadGradingWorks, newGradingWorkId, saveGradingWorks,
  type GradingWorkData, type SavedGradingWork,
} from "./gradingWorks";

export { anchorAlignment } from "./gradingAnchor";

type EnginePiece = ReturnType<typeof pieceFromGrading>;
interface GeneratedSet { label: string; k: number; pieces: GradingPiece[]; enginePieces: EnginePiece[]; missing: number; }
interface PreviewLayer { id: string; label: string; color: string; paths: GradingPath[]; outer: number; isBase: boolean; }
interface NewSize { label: string; k: number; }
type ExportKind = "pdf" | "pdfA4" | "pdfA3" | "pdfA0" | "pdfRoll" | "dxf" | "plt" | "spec";

/** Зеркалирование детали по вертикальной оси через её центр (только для печатной раскладки). */
function mirrorPieceX(pc: EnginePiece): EnginePiece {
  const cx = pc.center.x;
  const mp = (p: { x: number; y: number }) => ({ ...p, x: 2 * cx - p.x });
  const mpoly = (pl: typeof pc.outline) => ({ ...pl, points: pl.points.map(mp) });
  return {
    ...pc,
    outline: mpoly(pc.outline),
    allowance: pc.allowance ? mpoly(pc.allowance) : null,
    inner: pc.inner.map(mpoly),
    innerPoints: pc.innerPoints.map(mp),
    notches: pc.notches.map(mpoly),
    texts: pc.texts.map((t) => ({ ...t, point: mp(t.point), angle: -t.angle })),
    grain: pc.grain ? { ...pc.grain, p1: mp(pc.grain.p1), p2: mp(pc.grain.p2) } : null,
  };
}

/** Подписи с исходного образца 52-170: заголовок, материал и тех. заметки. */
const SAMPLE_LABEL_HEADER = "DR145W__Платье Анжелика_19.06.23";
const SAMPLE_LABEL_EXTRA: { name: string; material?: string; notes?: string[] }[] = [
  { name: "НИЖНЯЯ ЧАСТЬ ПЕРЕДА 1 ДЕТ", material: "ОСНОВА(лицо)", notes: ["СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА"] },
  { name: "НИЖНЯЯ ЧАСТЬ СПИНКИ 2 ДЕТ", material: "ОСНОВА(лицо)", notes: ["КЛЕЕВАЯ КРОМКА", "СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА"] },
  { name: "ПРОВЕРКА 10*10" },
  { name: "М/Р ВЫТАЧЕК ПЕРЕДА", material: "ШАБЛОН", notes: ["СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА"] },
  { name: "ПЕРЕД 2 ДЕТ", material: "ОСНОВА(лицо)", notes: ["СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА"] },
  { name: "ОБТАЧКА ГОРЛОВИНЫ СПИНКИ 1 ДЕТ+КЛЕЕВАЯ", material: "ОСНОВА(лицо)+КЛЕЕВАЯ", notes: ["КОСАЯ КЛЕЕВАЯ КРОМКА ПО ГОРЛОВИНЕ"] },
  { name: "ОБТАЧКА ГОРЛОВИНЫ ПЕРЕДА 2 ДЕТ+КЛЕЕВАЯ", material: "ОСНОВА(лицо)+КЛЕЕВАЯ", notes: ["КОСАЯ КЛЕЕВАЯ КРОМКА"] },
  { name: "СПИНКА 2 ДЕТ", material: "ОСНОВА(лицо)", notes: ["СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА", "ВЫТАЧКА"] },
  { name: "РУКАВ 2 ДЕТ", material: "ОСНОВА(лицо)" },
  { name: "ПОЯС СПИНКИ 1 ДЕТ+ КЛЕЕВАЯ", material: "ОСНОВА(лицо)" },
  { name: "ПОЯС ПЕРЕДА 1 ДЕТ+ КЛЕЕВАЯ", material: "ОСНОВА(лицо)+КЛЕЕВАЯ" },
  { name: "М/Р ЯРЛЫКА ОБТАЧКИ ГОРЛОВИНЫ СПИНКИ", material: "ШАБЛОН" },
  { name: "ВНУТРЕННИЙ ПОЯС ПЕРЕДА 1 ДЕТ= КЛЕЕВАЯ", material: "ОСНОВА(лицо)+КЛЕЕВАЯ" },
  { name: "ВНУТРЕННИЙ ПОЯС СПИНКИ 1 ДЕТ+ КЛЕЕВАЯ", material: "ОСНОВА(лицо)+КЛЕЕВАЯ" },
];
const SAMPLE_LABEL_BY_NORM = new Map(SAMPLE_LABEL_EXTRA.map((x) => [normalizeName(x.name), x]));
type SampleNote = { text: string; x: number; y: number; angle: number; height: number };
/** Технологические надписи с образца 52-170: координаты в см, угол — как в PDF-геометрии (ось Y вниз). */
const SAMPLE_NOTES: { name: string; items: SampleNote[] }[] = [
  { name: "НИЖНЯЯ ЧАСТЬ ПЕРЕДА 1 ДЕТ", items: [{ text: "СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА", x: 87.05, y: 167.78, angle: 106.3, height: 0.556 }] },
  { name: "НИЖНЯЯ ЧАСТЬ СПИНКИ 2 ДЕТ", items: [
    { text: "КЛЕЕВАЯ КРОМКА", x: 7.72, y: 176.39, angle: -90, height: 0.556 },
    { text: "СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА", x: 30.17, y: 105.82, angle: 73.9, height: 0.556 },
  ] },
  { name: "М/Р ВЫТАЧЕК ПЕРЕДА", items: [{ text: "СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА", x: 83.38, y: 56.08, angle: 74.9, height: 0.556 }] },
  { name: "ПЕРЕД 2 ДЕТ", items: [{ text: "СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА", x: 26.12, y: 99.61, angle: -105.1, height: 0.556 }] },
  { name: "ОБТАЧКА ГОРЛОВИНЫ СПИНКИ 1 ДЕТ+КЛЕЕВАЯ", items: [{ text: "КОСАЯ КЛЕЕВАЯ КРОМКА ПО ГОРЛОВИНЕ", x: 5.69, y: 79.16, angle: -90, height: 0.279 }] },
  { name: "ОБТАЧКА ГОРЛОВИНЫ ПЕРЕДА 2 ДЕТ+КЛЕЕВАЯ", items: [{ text: "КОСАЯ КЛЕЕВАЯ КРОМКА", x: 20.32, y: 72.74, angle: 116.2, height: 0.556 }] },
  { name: "СПИНКА 2 ДЕТ", items: [
    { text: "СЛЕВА П/МОЛНИЯ+КЛЕЕВАЯ КРОМКА", x: 5.1, y: 22.53, angle: 98, height: 0.556 },
    { text: "ВЫТАЧКА", x: 4.42, y: 34.53, angle: -180, height: 0.556 },
  ] },
];
const SAMPLE_NOTES_BY_NORM = new Map(SAMPLE_NOTES.map((x) => [normalizeName(x.name), x.items]));
function withSampleLabel(pc: EnginePiece): EnginePiece {
  const meta = SAMPLE_LABEL_BY_NORM.get(normalizeName(pc.name));
  if (!meta) return pc;
  return {
    ...pc,
    labelExact: true,
    labelHeader: SAMPLE_LABEL_HEADER,
    labelMaterial: meta.material,
    labelNotes: meta.notes,
  } as EnginePiece;
}

type Point2 = { x: number; y: number };
function solve3(a: number[][], b: number[]): number[] | null {
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    if (Math.abs(m[piv][c]) < 1e-7) return null;
    [m[c], m[piv]] = [m[piv], m[c]];
    const d = m[c][c];
    for (let k = c; k < 4; k++) m[c][k] /= d;
    for (let r = 0; r < 3; r++) if (r !== c) { const f = m[r][c]; for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k]; }
  }
  return [m[0][3], m[1][3], m[2][3]];
}

/**
 * Готовая ориентация детали «как в сборке»: в раскладке печати деталь может лежать
 * вверх ногами или боком ради экономии бумаги. Возвращает аффинное преобразование
 * из координат печатной раскладки в положение собранного изделия.
 */
function orientationFor(base: GradingPiece, pieces?: GradingPiece[]): ((p: Point2) => Point2) | null {
  const view = assembleOrder2([base]);
  if (!view.copies.length) {
    // Служебная копия «М/Р ВЫТАЧЕК ПЕРЕДА» не входит в сборку, но это тот же
    // перед, лежащий на листе печати вверх ногами. Поворачиваем её как перед.
    if (normalizeName(base.name).includes("вытачек переда")) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of base.paths) for (const q of p.points) { minX = Math.min(minX, q.x); minY = Math.min(minY, q.y); maxX = Math.max(maxX, q.x); maxY = Math.max(maxY, q.y); }
      const sx = minX + maxX, sy = minY + maxY;
      return (p) => ({ x: sx - p.x, y: sy - p.y });
    }
    // «М/Р ЯРЛЫКА ОБТАЧКИ ГОРЛОВИНЫ СПИНКИ» — та же обтачка, иначе повёрнутая
    // на печатном листе. Берём ориентацию основной обтачки и доворачиваем к ней.
    if (normalizeName(base.name).includes("ярлыка обтачки горловины")) {
      const donor = pieces?.find((p) => normalizeName(p.name).startsWith("обтачка горловины спинки"));
      const donorOrient = donor ? orientationFor(donor, pieces) : null;
      if (donor) {
        const al = alignPiece(base, donor);
        const cx = base.paths[base.outer].points.reduce((s, q) => s + q.x, 0) / base.paths[base.outer].points.length;
        const cy = base.paths[base.outer].points.reduce((s, q) => s + q.y, 0) / base.paths[base.outer].points.length;
        const r = al.angle * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
        return (p) => {
          const dx = p.x - cx, dy = p.y - cy;
          return donorOrient ? donorOrient({ x: cx + dx * c - dy * s, y: cy + dx * s + dy * c }) : { x: p.x, y: p.y };
        };
      }
    }
    return null;
  }
  const copy = view.copies.find((c) => /верхняя|половина 1|полочка 1/.test(c.label)) ?? view.copies[0];
  const kept = base.paths.filter((_, i) => i !== base.outer);
  if (kept.length !== copy.paths.length) return null;
  const from: Point2[] = [], to: Point2[] = [];
  for (let i = 0; i < kept.length; i++) {
    if (kept[i].points.length !== copy.paths[i].points.length) continue;
    for (let j = 0; j < kept[i].points.length; j++) { from.push(kept[i].points[j]); to.push(copy.paths[i].points[j]); }
  }
  if (from.length < 5) return null;
  // x' = a·x + b·y + c, y' = d·x + e·y + f — решаем МНК.
  const AtA = Array.from({ length: 3 }, () => [0, 0, 0]);
  const AtBx = [0, 0, 0], AtBy = [0, 0, 0];
  for (let i = 0; i < from.length; i++) {
    const v = [from[i].x, from[i].y, 1];
    for (let r = 0; r < 3; r++) {
      AtBx[r] += v[r] * to[i].x; AtBy[r] += v[r] * to[i].y;
      for (let c = 0; c < 3; c++) AtA[r][c] += v[r] * v[c];
    }
  }
  const mx = solve3(AtA, AtBx), my = solve3(AtA, AtBy);
  if (!mx || !my) return null;
  return (p) => ({ x: mx[0] * p.x + mx[1] * p.y + mx[2], y: my[0] * p.x + my[1] * p.y + my[2] });
}

/** Длины верхнего и нижнего срезов пояса в уже собранной (правильной) ориентации. */
function beltEdgeLengths(points: Point2[]): { top: number; bottom: number } {
  const ys = points.map((q) => q.y);
  const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
  let top = 0, bottom = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    // Длинные срезы пояса почти горизонтальны; короткие торцы — почти вертикальны.
    if (Math.abs(dx) < Math.abs(dy)) continue;
    const l = Math.hypot(dx, dy);
    if ((a.y + b.y) / 2 < mid) top += l; else bottom += l;
  }
  return { top, bottom };
}

const EXPORT_FORMATS: { kind: ExportKind; label: string; title: string }[] = [
  { kind: "pdf", label: "⬇ PDF 1:1", title: "PDF в натуральную величину на одном листе" },
  { kind: "pdfA4", label: "⬇ PDF A4", title: "PDF по листам A4 с метками склейки" },
  { kind: "pdfA3", label: "⬇ PDF A3", title: "PDF по листам A3 с метками склейки" },
  { kind: "pdfA0", label: "⬇ PDF A0", title: "PDF на листах A0 для широкоформатного плоттера" },
  { kind: "pdfRoll", label: "⬇ PDF рулон", title: "PDF для рулонного плоттера: детали уложены в ширину печати" },
  { kind: "dxf", label: "⬇ DXF AAMA", title: "DXF AAMA вместе с файлом градации .rul" },
  { kind: "plt", label: "⬇ PLT", title: "PLT (HPGL) для перьевого плоттера" },
  { kind: "spec", label: "⬇ Спецификация", title: "Спецификация деталей (PDF A4)" },
];

const lsGet = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };

const btn = { fontSize: 12, padding: "4px 10px", borderRadius: 4, border: "1px solid #c7d6cd", background: "#fff", cursor: "pointer" } as const;
const primary = { ...btn, background: "#2f6f4f", color: "#fff", borderColor: "#2f6f4f" } as const;
const section = { marginBottom: 14, border: "1px solid #c7d6cd", borderRadius: 6, padding: "9px 11px", background: "#f9fbfa" } as const;
const h3 = { margin: "0 0 7px", fontSize: 13.5, color: "#2f6f4f" } as const;
const muted = { fontSize: 11.5, color: "#5a6b62", lineHeight: 1.45 } as const;
const seamTh: CSSProperties = { border: "1px solid #d5e2da", padding: "3px 5px", fontSize: 11, fontWeight: 600, whiteSpace: "nowrap" };
const seamTd: CSSProperties = { border: "1px solid #e2ebe5", padding: "3px 5px", textAlign: "right", whiteSpace: "nowrap" };

const GENERATED_PREVIEW_COLORS = ["#e11d48", "#7c3aed", "#0d9488", "#db2777", "#a16207", "#2563eb"];
const num = (s: string) => { const t = s.trim().replace(",", "."); return /^-?\d+(?:\.\d+)?$/.test(t) ? Number(t) : null; };
const fmt = (n: number) => Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
const sizeOf = (s: GradingSet) => s.sizeLabel || s.fileName;
const setTitle = (s: GradingSet) => { const size = s.sizeLabel; return size && !s.fileName.includes(size) ? `${s.fileName} · размер ${size}` : s.fileName; };

function sortRecolor(list: GradingSet[]): GradingSet[] {
  const sorted = [...list].sort((a, b) => {
    if (a.sizeValue !== null && b.sizeValue !== null) return a.sizeValue - b.sizeValue;
    if (a.sizeValue !== null) return -1;
    if (b.sizeValue !== null) return 1;
    return 0;
  });
  return sorted.map((s, i) => ({ ...s, color: GRADING_SET_COLORS[i % GRADING_SET_COLORS.length] }));
}

function recommendPair(sets: GradingSet[]): [string, string] | null {
  if (sets.length < 2) return null;
  const numeric = sets.filter((s) => s.sizeValue !== null).sort((a, b) => (a.sizeValue as number) - (b.sizeValue as number));
  if (numeric.length >= 2) return [numeric[numeric.length - 2].id, numeric[numeric.length - 1].id];
  return [sets[sets.length - 2].id, sets[sets.length - 1].id];
}

function autoMapPieces(fromSet: GradingSet | undefined, toSet: GradingSet | undefined): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (!fromSet || !toSet) return out;
  const byName = new Map<string, GradingPiece[]>();
  for (const p of fromSet.pieces) {
    const k = normalizeName(p.name);
    const arr = byName.get(k) ?? [];
    arr.push(p); byName.set(k, arr);
  }
  for (const base of toSet.pieces) {
    const cands = byName.get(normalizeName(base.name)) ?? [];
    if (cands.length === 1) out[base.id] = cands[0].id;
    else if (cands.length > 1) {
      let best: { id: string; score: number } | null = null;
      for (const c of cands) {
        const score = alignPiece(c, base).score;
        if (!best || score < best.score) best = { id: c.id, score };
      }
      out[base.id] = best?.id ?? null;
    } else out[base.id] = null;
  }
  return out;
}

function matchInSet(base: GradingPiece, set: GradingSet): GradingPiece | undefined {
  const key = normalizeName(base.name);
  const cands = set.pieces.filter((p) => normalizeName(p.name) === key);
  if (cands.length <= 1) return cands[0];
  let best: { p: GradingPiece; s: number } | undefined;
  for (const c of cands) {
    const s = alignPiece(c, base).score;
    if (!best || s < best.s) best = { p: c, s };
  }
  return best?.p;
}

/** Перенести детали размера в систему базового 52-го: сборка ниже задана в её координатах. */
function alignListToTemplate(pieces: GradingPiece[], template: GradingPiece[]): GradingPiece[] {
  return template.map((tpl) => {
    const key = normalizeName(tpl.name);
    const cands = pieces.filter((p) => normalizeName(p.name) === key);
    if (!cands.length) return null;
    let src = cands[0];
    if (cands.length > 1) src = cands.reduce((a, b) => alignPiece(b, tpl).score < alignPiece(a, tpl).score ? b : a);
    const a = alignPiece(src, tpl);
    return { ...src, paths: transformPaths(src, a) };
  }).filter((p): p is GradingPiece => !!p);
}

function transformPaths(piece: GradingPiece, a: Alignment): GradingPath[] {
  const r = (a.angle * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return piece.paths.map((path) => ({
    ...path,
    points: path.points.map((p) => ({ x: p.x * c - p.y * s + a.dx, y: p.x * s + p.y * c + a.dy })),
  }));
}

/** Для превью: с припусками — все контуры; без них — только линия шва и внутренние линии. */
function previewGeometry(piece: GradingPiece, withAllowance: boolean): { paths: GradingPath[]; outer: number } {
  if (withAllowance || piece.seam === null) return { paths: piece.paths, outer: piece.outer };
  const paths = piece.paths.filter((_, i) => i !== piece.outer);
  const outer = piece.seam - (piece.outer < piece.seam ? 1 : 0);
  return { paths, outer };
}

function svgEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function previewSvg(layers: PreviewLayer[]): string {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of layers) for (const p of l.paths) for (const q of p.points) {
    minX = Math.min(minX, q.x); minY = Math.min(minY, q.y); maxX = Math.max(maxX, q.x); maxY = Math.max(maxY, q.y);
  }
  if (!Number.isFinite(minX)) return "";
  const w = Math.max(0.1, maxX - minX), h = Math.max(0.1, maxY - minY), pad = Math.max(w, h) * 0.035 + 0.2;
  const vx = minX - pad, vy = minY - pad, vw = w + 2 * pad, vh = h + 2 * pad;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx.toFixed(3)} ${vy.toFixed(3)} ${vw.toFixed(3)} ${vh.toFixed(3)}" width="100%" height="500" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Совмещение деталей разных размеров">`];
  out.push(`<rect x="${vx.toFixed(3)}" y="${vy.toFixed(3)}" width="${vw.toFixed(3)}" height="${vh.toFixed(3)}" fill="#fff"/>`);
  const ordered = [...layers.filter((l) => !l.isBase), ...layers.filter((l) => l.isBase)];
  for (const l of ordered) {
    const sw = l.isBase ? 2 : 1.2;
    out.push(`<g fill="none" stroke="${svgEscape(l.color)}" stroke-linejoin="round" stroke-linecap="round" data-overlay-set="${svgEscape(l.id)}">`);
    l.paths.forEach((p, i) => {
      if (p.points.length < 2) return;
      const d = p.points.map((q, j) => `${j === 0 ? "M" : "L"}${q.x.toFixed(3)} ${q.y.toFixed(3)}`).join(" ") + (p.closed ? " Z" : "");
      out.push(`<path d="${d}" stroke-width="${(i === l.outer ? sw : sw * 0.55).toFixed(2)}" opacity="${i === l.outer ? 1 : 0.65}" vector-effect="non-scaling-stroke"/>`);
    });
    out.push("</g>");
  }
  out.push("</svg>");
  return out.join("");
}

function parseNewSizes(text: string, fromValue: number | null, toValue: number | null): { items: NewSize[]; error?: string } {
  let tokens = text.split(/[,\n;]+/).map((s) => s.trim()).filter(Boolean);
  if (tokens.length === 1 && /\s/.test(tokens[0]) && tokens[0].split(/\s+/).every((s) => /^-?\d+(?:[.,]\d+)?$/.test(s))) {
    tokens = tokens[0].split(/\s+/);
  }
  if (!tokens.length) return { items: [], error: "Укажите новые размеры (например, 54, 56, 58)." };
  const step = fromValue !== null && toValue !== null && toValue !== fromValue ? toValue - fromValue : null;
  const items: NewSize[] = [];
  let auto = 0;
  for (const token of tokens) {
    const eq = /^(.+?)\s*[=:]\s*(-?\d+(?:[.,]\d+)?)$/.exec(token);
    let label = token, k: number | null = null;
    if (eq) { label = eq[1].trim(); k = Number(eq[2].replace(",", ".")); }
    else {
      const n = num(token);
      if (n !== null && step !== null) { label = token; k = (n - (toValue as number)) / step; }
      else if (n !== null && step === null) { label = token; k = ++auto; }
      else if (step === null) { label = token; k = ++auto; }
      else return { items: [], error: `Не удалось понять «${token}». Укажите размер числом или «метка=множитель» (например, 54=1).` };
    }
    if (!label) return { items: [], error: "Пустая метка нового размера." };
    if (k === null || !Number.isFinite(k)) return { items: [], error: `Не удалось посчитать приращение для «${token}».` };
    if (items.some((x) => x.label === label)) return { items: [], error: `Размер «${label}» указан дважды.` };
    items.push({ label, k });
  }
  return { items };
}

function fileNameWithSize(set: GradingSet, label: string, ext: string): string {
  const stem = set.fileName.replace(/\.[^.]+$/, "");
  if (set.sizeValue !== null) {
    const re = new RegExp(`(^|[^0-9])${String(set.sizeValue).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])`);
    if (re.test(stem)) return stem.replace(re, `$1${label}`) + ext;
  }
  return `${stem} ${label}${ext}`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Сверка длин соединяемых срезов. Все величины — по линии шва, в см. */
interface SeamCheckRow {
  label: string;
  kind: "original" | "new";
  skirtF: number | null; skirtB: number | null;
  sideF: number | null; sideB: number | null;
  armF: number | null; armB: number | null;
  /** Окат отдельно: передняя часть Р2→Р1 и задняя Р1→Р3 (Р1 — верхняя метка). */
  capF: number | null; capB: number | null;
}
const seamCodesFor = (name: string): string[] => {
  if (name === "перед 2 дет") return ["П2", "П3", "П4", "П5", "П7"];
  if (name === "спинка 2 дет") return ["С3", "С4", "С5"];
  if (name === "рукав 2 дет") return ["Р2", "Р1", "Р3"];
  if (name === "нижняя часть переда 1 дет") return ["Ю1", "Ю2", "Ю3", "Ю4"];
  if (name === "нижняя часть спинки 2 дет") return ["З2", "З3"];
  return [];
};
const seamPieceNames = ["перед 2 дет", "спинка 2 дет", "рукав 2 дет", "нижняя часть переда 1 дет", "нижняя часть спинки 2 дет"];
const dist2 = (a: Point2, b: Point2) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
/** Дуговой параметр (см от начала контура) ближайшей точки полилинии. */
function seamArcPos(P: Point2[], p: Point2, closed: boolean): { s: number; d: number } {
  let total = 0, best = Infinity, bestS = 0, cum = 0;
  const n = P.length, segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = P[i], b = P[(i + 1) % n], vx = b.x - a.x, vy = b.y - a.y;
    const l2 = vx * vx + vy * vy || 1e-12, len = Math.sqrt(l2);
    let t = ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2; t = Math.max(0, Math.min(1, t));
    const q = { x: a.x + t * vx, y: a.y + t * vy }, dd = dist2(p, q);
    if (dd < best) { best = dd; bestS = cum + t * len; }
    cum += len;
  }
  total = cum;
  return { s: bestS % total, d: Math.sqrt(best) };
}
function seamArcBetween(P: Point2[], a: number, b: number, closed = true): number {
  const n = P.length; let total = 0;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) total += Math.hypot(P[(i + 1) % n].x - P[i].x, P[(i + 1) % n].y - P[i].y);
  let d = b - a; if (d < 0) d += total; return d;
}
function inverseAlignPoint(p: Point2, a: Alignment): Point2 {
  const r = -a.angle * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const dx = p.x - a.dx, dy = p.y - a.dy;
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}
/**
 * Считает три пары сопряжения для одного комплекта.
 * direct=true — комплект уже в координатах/топологии базового 52 (сам 52 и новые размеры);
 * direct=false — исходный размер: переносим контрольные точки через то же
 * выравнивание, которым он совмещается с 52.
 */
function seamCheckForPieces(pieces: GradingPiece[], reference: GradingPiece[], direct: boolean): Omit<SeamCheckRow, "label" | "kind"> {
  const byName = (arr: GradingPiece[], name: string) => arr.find((p) => normalizeName(p.name) === name);
  const refBy = (name: string) => byName(reference, name);
  const pos: Record<string, Record<string, number>> = {};
  for (const name of seamPieceNames) {
    const refPiece = refBy(name), src = byName(pieces, name);
    if (!refPiece || !src || refPiece.seam === null || src.seam === null) continue;
    const refPts = refPiece.paths[refPiece.seam].points, srcPts = src.paths[src.seam].points;
    let aa: Alignment = { angle: 0, dx: 0, dy: 0, score: 0 };
    if (!direct) {
      const al = alignPiece(src, refPiece);
      // Для рукава контрольные точки исходных размеров размечаем по прежней
      // внутренней осевой метке оката: она даёт устойчивое продолжение ряда
      // длин 40→52. Видимая красная опора рукава теперь на нижнем углу (Р4),
      // но от неё зависит только перенос/поворот слоя, а не сами длины швов.
      const measureAnchor = normalizeName(refPiece.name) === "рукав 2 дет"
        ? { path: 5, vertex: 0 }
        : waistAnchorFor(refPiece);
      aa = anchorAlignment(src, refPiece, al, measureAnchor) ?? al;
    }
    for (const code of seamCodesFor(name)) {
      const gp = GRADING_POINTS.find((g) => g.code === code && g.path === refPiece.seam);
      if (!gp) continue;
      const bp = refPts[gp.vertex];
      // Для новых размеров вершины уже в системе 52-го и имеют ту же нумерацию,
      // поэтому контрольную точку надо брать в её НОВОМ положении (srcPts),
      // а не проецировать старую координату 52-го на сдвинутый контур:
      // иначе точка цепляется за соседнее ребро и длина шва «уезжает».
      const p = direct ? (srcPts[gp.vertex] ?? bp) : inverseAlignPoint(bp, aa);
      pos[name] = pos[name] ?? {};
      pos[name][code] = seamArcPos(srcPts, p, src.paths[src.seam].closed).s;
    }
  }
  const arc = (name: string, c1: string, c2: string): number | null => {
    const src = byName(pieces, name); if (!src || src.seam === null) return null;
    const a = pos[name]?.[c1], b = pos[name]?.[c2]; if (a === undefined || b === undefined) return null;
    return seamArcBetween(src.paths[src.seam].points, a, b, src.paths[src.seam].closed);
  };
  const skirtF0 = (() => {
    const src = byName(pieces, "нижняя часть переда 1 дет"); if (!src || src.seam === null) return null;
    const pts = src.paths[src.seam].points;
    let per = 0; for (let i = 0; i < pts.length; i++) per += Math.hypot(pts[(i + 1) % pts.length].x - pts[i].x, pts[(i + 1) % pts.length].y - pts[i].y);
    const w = arc("нижняя часть переда 1 дет", "Ю1", "Ю2"), h = arc("нижняя часть переда 1 дет", "Ю3", "Ю4");
    return w === null || h === null ? null : (per - 2 * w - 2 * h) / 2;
  })();
  const sideF0 = (() => {
    const a = arc("перед 2 дет", "П7", "П5"), b = arc("перед 2 дет", "П4", "П3");
    return a === null || b === null ? null : a + b;
  })();
  const armF0 = arc("перед 2 дет", "П3", "П2"), armB0 = arc("спинка 2 дет", "С3", "С4");
  // Окат сравниваем НЕ целиком: верхняя метка Р1 делит его на переднюю и
  // заднюю части, каждая сверяется со своей проймой. Нулевая суммарная
  // посадка иначе скрывает перекос (окат переда длиннее, спинки — короче).
  const capF0 = arc("рукав 2 дет", "Р2", "Р1"), capB0 = arc("рукав 2 дет", "Р1", "Р3");
  return {
    skirtF: skirtF0, skirtB: arc("нижняя часть спинки 2 дет", "З2", "З3"),
    sideF: sideF0, sideB: arc("спинка 2 дет", "С4", "С5"),
    armF: armF0, armB: armB0, capF: capF0, capB: capB0,
  };
}

export default function GradingByIncrement({ active = true }: { active?: boolean }) {
  const [expanded, setExpanded] = useState(true);
  const [sets, setSets] = useState<GradingSet[]>([]);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [manualMapping, setManualMapping] = useState<Record<string, string | null>>({});
  const [forceAngles, setForceAngles] = useState<Record<string, number>>({});
  // Общий поворот исходного комплекта: добавляется к углу каждой детали сразу.
  const [globalAngle, setGlobalAngle] = useState(0);
  const [increments, setIncrements] = useState<Record<string, IncrementResult> | null>(null);
  // Правки Δ из раздела 6: код контрольной точки → новое Δ в координатах сборки.
  // Живут отдельно от автоматического поля приращения и накладываются на него
  // в findIncrements (и при пересчёте уже найденного приращения).
  const [pointOverrides, setPointOverrides] = useState<Record<string, PointOverrideValue>>({});
  const [previewId, setPreviewId] = useState("");
  // Масштаб превью наложения размеров: увеличивает SVG в своей прокручиваемой области.
  const [previewZoom, setPreviewZoom] = useState(1);
  const [showGeneratedInPreview, setShowGeneratedInPreview] = useState(true);
  const previewBoxRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => { setPreviewZoom(1); }, [previewId]);
  const [newSizesText, setNewSizesText] = useState("");
  const [newSizesTouched, setNewSizesTouched] = useState(false);
  const [generated, setGenerated] = useState<GeneratedSet[]>([]);
  // Сборка всех деталей изделия в том положении, в котором мы их собрали.
  // "__base__" — базовый комплект (например 52-170), иначе подпись из generated.
  const [assemblyLabel, setAssemblyLabel] = useState("__base__");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Сохранённые работы по градации (IndexedDB): можно вернуться после
  // перезагрузки, открыть снимок и снова скачать из него новые размеры.
  const [savedWorks, setSavedWorks] = useState<SavedGradingWork[]>([]);
  const [workName, setWorkName] = useState("");
  const [worksBusy, setWorksBusy] = useState(false);
  const skipPairResetRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Параметры выгрузки те же, что в основной мастерской, и читаются из тех же ключей.
  const [allowance, setAllowance] = useState(() => lsGet("stroykroy.showAllowance2") !== "0");
  const [seamLine, setSeamLine] = useState(() => lsGet("sk.seamLine") !== "0");
  const [mono, setMono] = useState(() => lsGet("sk.mono") === "1");
  const [numberOnly, setNumberOnly] = useState(() => lsGet("sk.numberOnly") === "1");
  const [pltWidth, setPltWidth] = useState(() => lsGet("sk.pltWidth") ?? "");
  const [pltLen, setPltLen] = useState(() => lsGet("sk.pltLen") ?? "");
  const [rollPrint, setRollPrint] = useState(() => lsGet("sk.rollPrint") ?? "");
  const [rollLen, setRollLen] = useState(() => lsGet("sk.rollLen") ?? "");

  const fromSet = sets.find((s) => s.id === fromId);
  const toSet = sets.find((s) => s.id === toId);
  const autoMapping = useMemo(() => autoMapPieces(fromSet, toSet), [fromSet, toSet]);
  const mapping = useMemo(() => ({ ...autoMapping, ...manualMapping }), [autoMapping, manualMapping]);

  // Сверка соединяемых срезов: исходные размеры (в т.ч. 52) и построенные новые.
  const seamRows = useMemo<SeamCheckRow[]>(() => {
    const refSet = sets.find((s) => s.sizeValue === 52);
    if (!refSet) return [];
    const rows: SeamCheckRow[] = [];
    const src = [...sets].filter((s) => s.sizeValue !== null).sort((a, b) => (a.sizeValue ?? 0) - (b.sizeValue ?? 0));
    for (const s of src) {
      rows.push({ label: `${s.sizeLabel}${s.id === refSet.id ? " — базовый" : ""}`, kind: "original", ...seamCheckForPieces(s.pieces, refSet.pieces, s.id === refSet.id) });
    }
    for (const g of generated) rows.push({ label: `новый ${g.label}`, kind: "new", ...seamCheckForPieces(g.pieces, refSet.pieces, true) });
    return rows;
  }, [sets, generated]);

  // если выбор пары сброшен/невалиден — подставляем два старших размера
  useEffect(() => {
    if (sets.length < 2) { setFromId(""); setToId(""); return; }
    const hasFrom = sets.some((s) => s.id === fromId), hasTo = sets.some((s) => s.id === toId);
    if (hasFrom && hasTo && fromId !== toId) return;
    const rec = recommendPair(sets);
    if (rec) { setFromId(rec[0]); setToId(rec[1]); }
  }, [sets, fromId, toId]);

  // при смене пары ручные сопоставления и расчёт больше не действительны
  useEffect(() => {
    // Восстановление сохранённой работы само выставляет пару и связанные
    // состояния — не затираем их сбросом.
    if (skipPairResetRef.current) { skipPairResetRef.current = false; return; }
    setManualMapping({});
    setForceAngles({});
    setGlobalAngle(0);
    setIncrements(null);
    setGenerated([]);
    setPointOverrides({});
  }, [fromId, toId]);

  // новые размеры по умолчанию: три следующих после базового
  useEffect(() => {
    if (newSizesTouched) return;
    if (fromSet?.sizeValue != null && toSet?.sizeValue != null && toSet.sizeValue > fromSet.sizeValue) {
      const step = toSet.sizeValue - fromSet.sizeValue;
      setNewSizesText([1, 2, 3].map((i) => fmt(toSet.sizeValue as number + step * i)).join(", "));
    } else if (!fromSet || !toSet) {
      setNewSizesText("");
    }
  }, [fromSet, toSet, newSizesTouched]);

  // выбранная для предпросмотра деталь должна существовать в базовом размере
  useEffect(() => {
    if (toSet?.pieces.some((p) => p.id === previewId)) return;
    setPreviewId(toSet?.pieces[0]?.id ?? "");
  }, [toSet, previewId]);

  useEffect(() => {
    try {
      localStorage.setItem("stroykroy.showAllowance2", allowance ? "1" : "0");
      localStorage.setItem("sk.seamLine", seamLine ? "1" : "0");
      localStorage.setItem("sk.mono", mono ? "1" : "0");
      localStorage.setItem("sk.numberOnly", numberOnly ? "1" : "0");
      localStorage.setItem("sk.pltWidth", pltWidth);
      localStorage.setItem("sk.pltLen", pltLen);
      localStorage.setItem("sk.rollPrint", rollPrint);
      localStorage.setItem("sk.rollLen", rollLen);
    } catch { /* хранилище недоступно */ }
  }, [allowance, seamLine, mono, numberOnly, pltWidth, pltLen, rollPrint, rollLen]);

  useEffect(() => {
    let alive = true;
    void loadGradingWorks().then((list) => { if (alive) setSavedWorks(list); });
    return () => { alive = false; };
  }, []);

  const invalidateIncrements = () => {
    setIncrements(null);
    setGenerated([]);
    setPointOverrides({});
  };

  function workDataSnapshot(): GradingWorkData {
    return {
      version: 1,
      sets,
      fromId,
      toId,
      manualMapping,
      forceAngles,
      globalAngle,
      pointOverrides,
      newSizesText,
      newSizesTouched,
      increments,
      generatedSpecs: generated.map((g) => ({ label: g.label, k: g.k })),
      previewId,
      assemblyLabel: assemblyValue,
      showGeneratedInPreview,
    };
  }

  async function saveCurrentWork() {
    if (!sets.length) { setError("Сначала загрузите комплекты лекал — сохранять пока нечего."); return; }
    if (!fromSet || !toSet) { setError("Выберите пару размеров — сохранять пока нечего."); return; }
    setWorksBusy(true); setError("");
    try {
      const now = new Date();
      const edits = Object.keys(pointOverrides).length;
      const autoName = `${sizeOf(fromSet)} → ${sizeOf(toSet)}${generated.length ? ` · новые ${generated.map((g) => g.label).join(", ")}` : ""}${edits ? ` · правок Δ: ${edits}` : ""}`;
      const name = workName.trim() || autoName;
      const work: SavedGradingWork = {
        id: newGradingWorkId(),
        name,
        savedAt: now.toISOString(),
        data: workDataSnapshot(),
      };
      const next = [work, ...savedWorks];
      await saveGradingWorks(next);
      setSavedWorks(next);
      setWorkName("");
      setNotice(`Работа сохранена: «${name}». Открыть её можно в разделе «Сохранённые работы».`);
    } catch (e) {
      setError(`Не удалось сохранить работу: ${e instanceof Error ? e.message : String(e)}`);
    }
    setWorksBusy(false);
  }

  function openSavedWork(work: SavedGradingWork) {
    const d = work.data;
    if (!d || !Array.isArray(d.sets) || !d.sets.length) {
      setError("В сохранённой работе нет комплектов лекал.");
      return;
    }
    const pairChanged = d.fromId !== fromId || d.toId !== toId;
    if (pairChanged) skipPairResetRef.current = true;
    const target = d.sets.find((s) => s.id === d.toId);
    const anchorCodes = new Set(pointAnchorsFor(target?.pieces ?? []).map((a) => a.code).filter((c): c is string => !!c));
    const loadedOverrides: Record<string, PointOverrideValue> = {};
    for (const [code, ov] of Object.entries(d.pointOverrides ?? {})) {
      if (!anchorCodes.has(code)) loadedOverrides[code] = ov;
    }
    setSets(d.sets);
    setFromId(d.fromId);
    setToId(d.toId);
    setManualMapping(d.manualMapping ?? {});
    setForceAngles(d.forceAngles ?? {});
    setGlobalAngle(d.globalAngle ?? 0);
    setPointOverrides(loadedOverrides);
    setNewSizesText(d.newSizesText ?? "");
    setNewSizesTouched(d.newSizesTouched ?? true);
    setIncrements(d.increments ?? null);
    setGenerated(d.increments && target ? buildGeneratedSets(d.generatedSpecs ?? [], d.increments, target.pieces) : []);
    setPreviewId(d.previewId ?? "");
    setAssemblyLabel(d.assemblyLabel ?? "__base__");
    setShowGeneratedInPreview(d.showGeneratedInPreview ?? true);
    setError("");
    setNotice(`Открыта сохранённая работа «${work.name}».`);
  }

  async function deleteSavedWork(id: string) {
    const next = savedWorks.filter((w) => w.id !== id);
    try {
      await saveGradingWorks(next);
      setSavedWorks(next);
      setNotice("Сохранённая работа удалена.");
    } catch (e) {
      setError(`Не удалось удалить работу: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function loadFiles(files: FileList | File[] | null) {
    const arr = Array.from(files ?? []);
    if (!arr.length) return;
    setBusy(true); setError(""); setNotice("");
    const existing = new Set(sets.map((s) => s.fileName));
    const added: GradingSet[] = [];
    const errs: string[] = [];
    for (const f of arr) {
      const low = f.name.toLowerCase();
      if (existing.has(f.name)) { errs.push(`«${f.name}» уже загружен.`); continue; }
      if (!low.endsWith(".pdf") && !low.endsWith(".dxf")) { errs.push(`«${f.name}»: поддерживаются только PDF и DXF.`); continue; }
      try {
        const set = low.endsWith(".pdf") ? await importPdfFile(f, sets.length + added.length) : await importDxfFile(f, sets.length + added.length);
        added.push(set);
      } catch (e) {
        errs.push(`«${f.name}»: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (added.length) {
      setSets((prev) => sortRecolor([...prev, ...added]));
      setNotice(`Загружено комплектов: ${added.length}. Деталей: ${added.reduce((n, s) => n + s.pieces.length, 0)}.`);
      invalidateIncrements();
      setError("");
      if (errs.length) setNotice(`Загружено комплектов: ${added.length}. ${errs.join(" ")}`);
    } else if (errs.length) setError(errs.join(" "));
    setBusy(false);
  }

  function removeSet(id: string) {
    setSets((prev) => sortRecolor(prev.filter((s) => s.id !== id)));
    invalidateIncrements();
    setError(""); setNotice("");
  }

  function editSize(id: string, value: string) {
    setSets((prev) => prev.map((s) => s.id === id ? { ...s, sizeLabel: value, sizeValue: num(value) } : s));
    invalidateIncrements();
    setNotice("");
  }

  function changeMapping(baseId: string, value: string) {
    const auto = autoMapping[baseId] ?? null;
    const next = value || null;
    setManualMapping((prev) => {
      const copy = { ...prev };
      if (next === auto) delete copy[baseId];
      else copy[baseId] = next;
      return copy;
    });
    // при смене пары поворот для этой детали снова определяется автоматически
    setForceAngles((prev) => { const copy = { ...prev }; delete copy[baseId]; return copy; });
    invalidateIncrements();
    setNotice("");
  }

  function sourcePieceFor(base: GradingPiece): GradingPiece | undefined {
    const id = mapping[base.id];
    return id ? fromSet?.pieces.find((p) => p.id === id) : undefined;
  }

  function buildIncrementMap(overrides: Record<string, PointOverrideValue>): {
    result: Record<string, IncrementResult>;
    missing: string[];
  } | null {
    if (!fromSet || !toSet) return null;
    const result: Record<string, IncrementResult> = {};
    const missing: string[] = [];
    // Δ из раздела 6 относятся именно к паре 50→52 и к приращению базового 52-го.
    const usePointOverrides = fromSet.sizeValue === 50 && toSet.sizeValue === 52 && Object.keys(overrides).length > 0;
    for (const base of toSet.pieces) {
      const src = sourcePieceFor(base);
      if (!src) { missing.push(base.name); continue; }
      try {
        const anchor = toSet.sizeValue === 52 ? waistAnchorFor(base) : undefined;
        let inc = computeAnchoredIncrement(src, base, forceAngles[base.id], globalAngle, anchor);
        if (usePointOverrides) inc = applyPointOverrides(inc, base, overrides);
        result[base.id] = inc;
      } catch { missing.push(base.name); }
    }
    return { result, missing };
  }

  function buildGeneratedSets(
    specs: NewSize[],
    incs: Record<string, IncrementResult>,
    targetPieces: GradingPiece[] = toSet?.pieces ?? [],
  ): GeneratedSet[] {
    if (!targetPieces.length) return [];
    const next: GeneratedSet[] = [];
    for (const spec of specs) {
      const pieces: GradingPiece[] = [];
      let missing = 0;
      targetPieces.forEach((base, idx) => {
        const inc = incs[base.id];
        let piece: GradingPiece;
        if (inc) piece = applyIncrement(base, inc, spec.k);
        else {
          missing++;
          piece = { ...base, id: `${base.id}:${spec.label}`, paths: base.paths.map((p) => ({ ...p, points: p.points.map((q) => ({ ...q })) })) };
        }
        // у новых размеров свои id, чтобы не смешивать с исходными
        piece.id = `${base.id}:${spec.label}:${idx}`;
        pieces.push(piece);
      });
      next.push({
        label: spec.label,
        k: spec.k,
        pieces,
        enginePieces: pieces.map((p, i) => pieceFromGrading(p, (i % 15) + 1)),
        missing,
      });
    }
    return next;
  }

  async function findIncrements() {
    if (!fromSet || !toSet) return;
    if (fromSet.sizeValue !== null && toSet.sizeValue !== null && fromSet.sizeValue >= toSet.sizeValue) {
      setError("Базовый размер должен быть больше предыдущего. Поменяйте комплекты местами или исправьте подписи размеров.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    try {
      const built = buildIncrementMap(pointOverrides);
      if (!built) { setBusy(false); return; }
      const { result, missing } = built;
      setIncrements(result);
      // Если новые размеры уже были построены, пересобираем их из нового поля Δ,
      // чтобы правки точек сразу перерисовали контур и превью, а не только таблицу.
      setGenerated((prev) => prev.length
        ? buildGeneratedSets(prev.map((g) => ({ label: g.label, k: g.k })), result)
        : []);
      const n = Object.keys(result).length;
      if (!n) setError("Не удалось сопоставить ни одной детали. Сопоставьте детали вручную.");
      else {
        setNotice(`Приращение найдено для ${n} из ${toSet.pieces.length} деталей.${missing.length ? ` Без пары: ${missing.length}.` : ""}`);
        if (!previewId && toSet.pieces[0]) setPreviewId(toSet.pieces[0].id);
      }
    } catch (e) {
      setError(`Ошибка расчёта приращения: ${e instanceof Error ? e.message : String(e)}`);
    }
    setBusy(false);
  }

  const parsedSizes = useMemo(() => parseNewSizes(newSizesText, fromSet?.sizeValue ?? null, toSet?.sizeValue ?? null), [newSizesText, fromSet, toSet]);

  function fillNextSizes() {
    if (fromSet?.sizeValue != null && toSet?.sizeValue != null && toSet.sizeValue > fromSet.sizeValue) {
      const step = toSet.sizeValue - fromSet.sizeValue;
      setNewSizesText([1, 2, 3].map((i) => fmt(toSet.sizeValue as number + step * i)).join(", "));
      setNewSizesTouched(false);
      setGenerated([]);
    }
  }

  async function multiply() {
    if (!toSet || !increments) { setError("Сначала найдите приращение."); return; }
    if (parsedSizes.error) { setError(parsedSizes.error); return; }
    if (!parsedSizes.items.length) { setError("Укажите новые размеры."); return; }
    setBusy(true); setError(""); setNotice("");
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    try {
      const next = buildGeneratedSets(parsedSizes.items, increments);
      setGenerated(next);
      // Автоматический контроль после размножения: сразу называем размеры и
      // пары, где длины разошлись больше 0,5 мм, чтобы не искать это глазами.
      const warnings: string[] = [];
      for (const g of next) {
        const m = seamCheckForPieces(g.pieces, toSet.pieces, true);
        const ds = m.skirtF !== null && m.skirtB !== null ? m.skirtF - m.skirtB : 0;
        const dt = m.sideF !== null && m.sideB !== null ? m.sideF - m.sideB : 0;
        const easeF = m.capF !== null && m.armF !== null ? m.capF - m.armF : null;
        const easeB = m.capB !== null && m.armB !== null ? m.capB - m.armB : null;
        const badEase = (easeF !== null && easeF < -0.005) || (easeB !== null && easeB < -0.005);
        if (Math.abs(ds) > 0.05 || Math.abs(dt) > 0.05 || badEase) {
          warnings.push(`${g.label}: юбка Δ ${ds.toFixed(2)}, бок топа Δ ${dt.toFixed(2)}${easeF !== null ? `, посадка П ${easeF.toFixed(2)}` : ""}${easeB !== null ? `, посадка С ${easeB.toFixed(2)}` : ""}${badEase ? " — окат короче проймы (посадка по пройме)" : ""}`);
        }
      }
      setNotice(`Готово: ${next.length} новых комплектов.${next.some((g) => g.missing) ? " Есть детали без приращения — они перенесены без изменений." : ""}${warnings.length ? ` Контроль длин: ${warnings.join("; ")}.` : " Контроль длин: расхождений больше нормы нет."} Это пока контроль, а не автоматическая правка.`);
    } catch (e) {
      setError(`Ошибка размножения: ${e instanceof Error ? e.message : String(e)}`);
    }
    setBusy(false);
  }

  async function downloadSet(g: GeneratedSet, kind: ExportKind) {
    if (!toSet) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const font = kind === "dxf" || kind === "plt" ? undefined : await loadPdfFont();
      const title = `${toSet.fileName.replace(/\.[^.]+$/, "")} · размер ${g.label}`;
      // Обтачка горловины переда для печатной раскладки зеркалится: так она
      // ложится параллельно полочке. Остальные детали не отражаем.
      const sourceCenters = new Map<string, { x: number; y: number }>();
      for (const sp of toSet.pieces) {
        try {
          const ep = pieceFromGrading(sp);
          sourceCenters.set(normalizeName(sp.name), ep.center);
        } catch { /* деталь без геометрии — пропускаем */ }
      }
      const printPieces = g.enginePieces.map((pc) => {
        const mirrored = pc.name.includes("ОБТАЧКА ГОРЛОВИНЫ ПЕРЕДА");
        const q = withSampleLabel(mirrored ? mirrorPieceX(pc) : pc);
        const notes = SAMPLE_NOTES_BY_NORM.get(normalizeName(pc.name));
        const sc = sourceCenters.get(normalizeName(pc.name));
        if (!notes || !sc) return q;
        const texts = notes.map((n) => {
          const dx = n.x - sc.x, dy = n.y - sc.y;
          let x = q.center.x + dx, angle = n.angle;
          if (mirrored) { x = q.center.x - dx; angle = 180 - angle; }
          return { kind: "text" as const, text: n.text, point: { x, y: q.center.y + dy }, width: 0, height: n.height, angle };
        });
        return { ...q, texts };
      });
      const baseOpts = { allowance, separate: true, title, size: g.label, seamLine, mono, numberOnly, font };
      // Печатная раскладка: не зависим от координат исходного PDF (они дают
      // огромные пустые промежутки), кладём детали компактно с зазором 2 мм.
      // Длинные пояса и обтачки поворачиваем на 90° и подтягиваем к юбке/полочке.
      let layout = leko.arrangePieces(printPieces, { ...baseOpts, gap: 0.2, rotate: true });
      if (kind === "pdfA4" || kind === "pdfA3") {
        layout = leko.arrangeForSheets(printPieces, kind === "pdfA4" ? "A4" : "A3", { ...baseOpts, gap: 0.2, rotate: true });
      }
      const opts = { ...baseOpts, gap: 0.2, transforms: layout };
      const base = fileNameWithSize(toSet, g.label, "");
      if (kind === "dxf") {
        const text = leko.exportDxf(printPieces, { ...opts, target: "aama" });
        downloadBlob(new Blob([text], { type: "application/dxf" }), `${base}.dxf`);
        // CLO3D и другие САПР читают DXF AAMA вместе с файлом градации .rul того же имени
        setTimeout(() => downloadBlob(new Blob([leko.exportAamaRule()], { type: "text/plain" }), `${base}.rul`), 400);
      } else if (kind === "plt") {
        const pw = num(pltWidth) ?? 0;
        const pl = num(pltLen) ?? 0;
        if (pw > 0) {
          const fit = leko.plotterFit(printPieces, { ...opts, width: pw });
          setNotice(fit.bands > 1
            ? `PLT: чертёж выше рулона ${pw} см (${fit.split.join(", ")}), поэтому разрезан на ${fit.bands} полосы по ширине рулона с рамкой-линией склейки. Длина рулона: ${Math.ceil(fit.length)} см.`
            : `PLT: детали уложены в рулон ${pw} см, длина рулона ${Math.ceil(fit.length)} см.`);
        }
        downloadBlob(new Blob([leko.exportPlt(printPieces, pw > 0 ? { ...opts, plotterWidth: pw, plotterLength: pl > 0 ? pl : undefined } : opts)], { type: "application/vnd.hp-HPGL" }), `${base}.plt`);
      } else if (kind === "pdfRoll") {
        const print = num(rollPrint) ?? 0;
        const len = num(rollLen) ?? 0;
        const width = print > 0 ? print : 91.1;
        setNotice(`PDF рулон: ширина печати ${width} см, ${len ? `длина страницы до ${len} см, пустой хвост отрезан` : "длина по чертежу"}${rollPrint.trim() ? "" : ". Ширина не задана — взято 91,1 см"}.`);
        const pdf = leko.exportPdfRoll(printPieces, { ...opts, plotterWidth: width, plotterLength: len > 0 ? len : undefined });
        downloadBlob(new Blob([pdf as unknown as BlobPart], { type: "application/pdf" }), `${base} рулон ${Math.round(width * 10)}.pdf`);
      } else if (kind === "spec") {
        const pdf = leko.exportSpecPdf(printPieces, { font, title: `${title} · спецификация` });
        downloadBlob(new Blob([pdf as unknown as BlobPart], { type: "application/pdf" }), `${base} Спецификация.pdf`);
      } else {
        const pdf = kind === "pdf" ? leko.exportPdf(printPieces, opts) : leko.exportPdfSheets(printPieces, kind === "pdfA3" ? "A3" : kind === "pdfA0" ? "A0" : "A4", opts);
        const suffix = kind === "pdf" ? "" : kind === "pdfA3" ? " A3" : kind === "pdfA0" ? " A0" : " A4";
        downloadBlob(new Blob([pdf as unknown as BlobPart], { type: "application/pdf" }), `${base}${suffix}.pdf`);
      }
    } catch (e) {
      const label = EXPORT_FORMATS.find((f) => f.kind === kind)?.label.replace("⬇ ", "") ?? "файл";
      setError(`Не удалось сохранить ${label}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  const preview = useMemo(() => {
    if (!toSet) return { svg: "", layers: [] as PreviewLayer[], missing: [] as string[] };
    const base = toSet.pieces.find((p) => p.id === previewId) ?? toSet.pieces[0];
    if (!base) return { svg: "", layers: [] as PreviewLayer[], missing: [] as string[] };
    const layers: PreviewLayer[] = [];
    const missing: string[] = [];
    // Привязываем размеры к середине талии (для 52-го: Ю2/З1 на юбках, центр переда/С6 на топе).
    const anchor = toSet.sizeValue === 52 ? waistAnchorFor(base) : undefined;
    const beltLike = normalizeName(base.name).includes("пояс");
    const orient = toSet.sizeValue === 52 ? orientationFor(base, toSet.pieces) : null;
    const fromSrc = fromSet && beltLike ? sourcePieceFor(base) : undefined;
    // У поясов форма почти симметрична: автоповорот иногда переворачивает размер на 180°.
    // Берём угол исходного размера и исправляем только такие «развёрнутые» варианты.
    const fromAngle = fromSrc ? alignPiece(fromSrc, base, forceAngles[base.id]).angle : undefined;
    for (const s of sets) {
      if (s.id === toSet.id) continue;
      let src: GradingPiece | undefined;
      if (s.id === fromSet?.id) src = sourcePieceFor(base);
      else src = matchInSet(base, s);
      if (!src) { missing.push(sizeOf(s)); continue; }
      let a = alignPiece(src, base, s.id === fromSet?.id ? forceAngles[base.id] : undefined);
      if (s.id !== fromSet?.id && fromAngle !== undefined) {
        const diff = ((a.angle - fromAngle) % 360 + 360) % 360;
        if (Math.abs(diff - 180) < 45) a = alignPiece(src, base, a.angle + 180);
      }
      // Общий поворот исходного комплекта — добавка к углу каждой его детали.
      if (s.id === fromSet?.id && globalAngle !== 0) a = alignPiece(src, base, a.angle + globalAngle);
      a = anchorAlignment(src, base, a, anchor);
      const g = previewGeometry(src, allowance);
      if (beltLike && orient) {
        // После ориентирования проверяем правило пояса: верхний срез не длиннее нижнего.
        // Если наоборот — переориентируем сам размер (180°) и заново ставим его на опору.
        const probe = transformPaths({ ...src, ...g }, a).map((p) => ({ ...p, points: p.points.map(orient) }));
        const contour = probe[g.outer];
        if (contour) {
          const { top, bottom } = beltEdgeLengths(contour.points);
          if (top > bottom + 1e-6) {
            const b = alignPiece(src, base, a.angle + 180);
            a = anchorAlignment(src, base, b, anchor);
          }
        }
      }
      layers.push({ id: s.id, label: sizeOf(s), color: s.color, paths: transformPaths({ ...src, ...g }, a), outer: g.outer, isBase: false });
    }
    if (showGeneratedInPreview && generated.length) {
      const baseIndex = toSet.pieces.findIndex((p) => p.id === base.id);
      generated.forEach((g, gi) => {
        const gp = g.pieces[baseIndex];
        if (!gp) return;
        const gg = previewGeometry(gp, allowance);
        layers.push({
          id: `new:${g.label}`, label: `новый ${g.label}`, color: GENERATED_PREVIEW_COLORS[gi % GENERATED_PREVIEW_COLORS.length],
          paths: gg.paths, outer: gg.outer, isBase: false,
        });
      });
    }
    const gBase = previewGeometry(base, allowance);
    layers.push({ id: toSet.id, label: sizeOf(toSet), color: toSet.color, paths: gBase.paths, outer: gBase.outer, isBase: true });
    // Показываем деталь в той ориентации, в которой она лежит в собранном изделии,
    // а не как разложена на печатном листе (там поворот нужен только для экономии бумаги).
    if (orient) for (const l of layers) l.paths = l.paths.map((p) => ({ ...p, points: p.points.map(orient) }));
    const rawAp = anchor ? base.paths[anchor.path]?.points[anchor.vertex] : undefined;
    const ap = rawAp ? (orient ? orient(rawAp) : rawAp) : undefined;
    let svg = previewSvg(layers);
    if (ap) {
      // Видимая метка опоры: все размеры обязаны пройти через неё.
      svg = svg.replace("</svg>", `<g data-grading-anchor pointer-events="none"><circle cx="${ap.x.toFixed(3)}" cy="${ap.y.toFixed(3)}" r="1.15" fill="none" stroke="#c0392b" stroke-width="1.8" vector-effect="non-scaling-stroke"/><circle cx="${ap.x.toFixed(3)}" cy="${ap.y.toFixed(3)}" r="0.3" fill="#c0392b"/></g></svg>`);
    }
    return { svg, layers, missing };
  }, [sets, toSet, fromSet, previewId, mapping, forceAngles, globalAngle, allowance, generated, showGeneratedInPreview]);

  function fitPreviewToBox() {
    const el = previewBoxRef.current;
    const m = preview.svg.match(/viewBox="([^"]+)"/);
    if (!el || !m) return;
    const [, , vw, vh] = m[1].trim().split(/\s+/).map(Number);
    const availW = el.clientWidth || 1000;
    const availH = 610; // высота области превью за вычетом небольшого отступа
    const z = Math.min(1, (availH * vw) / (availW * vh));
    setPreviewZoom(Math.max(0.05, Math.floor(z * 100) / 100));
  }

  // Вся сборка одного размера: перед (2 полочки), спинка (2 половины), юбки,
  // рукав, пояса, обтачки и внутренние пояса — на тех местах, где мы их собрали.
  // Раскладка задана в координатах 52-го; другие размеры (и новые) сначала
  // переносим в эту систему, чтобы не зависеть от поворота их печатного листа.
  const template52 = useMemo(() => sets.find((s) => s.sizeValue === 52)?.pieces ?? null, [sets]);
  const assembly = useMemo(() => {
    if (!toSet) return null;
    const raw = assemblyLabel === "__base__"
      ? toSet.pieces
      : (generated.find((g) => g.label === assemblyLabel)?.pieces ?? toSet.pieces);
    if (!template52 && toSet.sizeValue !== 52) return null;
    const pieces = template52 ? alignListToTemplate(raw, template52) : raw;
    const view = assembleOrder2(pieces);
    return { ...view, svg: assemblySvg(view.copies) };
  }, [toSet, generated, assemblyLabel, template52]);
  const assemblyValue = assemblyLabel === "__base__" || generated.some((g) => g.label === assemblyLabel) ? assemblyLabel : "__base__";
  // Для точечной карты нужна именно сборка базового 52-го (не выбранный новый размер).
  const pointMapCopies = useMemo(() => toSet ? assembleOrder2(toSet.pieces).copies : [], [toSet]);

  // Базовые Δ 29 точек считаются тем же опорным выравниванием и той же деталью,
  // что и findIncrements. Ноль у каждой детали — её красная опорная точка сборки.
  const pointBaseline = useMemo<Record<string, PointDeltaValue>>(() => {
    if (!fromSet || !toSet || fromSet.sizeValue !== 50 || toSet.sizeValue !== 52) return {};
    try {
      return computePointBaseline({
        toPieces: toSet.pieces,
        sourceFor: sourcePieceFor,
        forcedAngleFor: (base) => forceAngles[base.id],
        globalAngle,
      });
    } catch { return {}; }
    // sourcePieceFor зависит от fromSet/mapping; все они перечислены здесь.
  }, [fromSet, toSet, mapping, forceAngles, globalAngle]);

  const pointAnchors = useMemo(
    () => toSet && toSet.sizeValue === 52 ? pointAnchorsFor(toSet.pieces) : [],
    [toSet],
  );
  const anchorPointCodes = useMemo(
    () => new Set(pointAnchors.map((a) => a.code).filter((c): c is string => !!c)),
    [pointAnchors],
  );

  const pointValues = useMemo<Record<string, PointDeltaValue>>(() => {
    const out: Record<string, PointDeltaValue> = {};
    for (const g of GRADING_POINTS) {
      const base = pointBaseline[g.code] ?? { dx: pointDeltaRound(g.dx), dy: pointDeltaRound(g.dy) };
      const ov = pointOverrides[g.code];
      out[g.code] = { dx: ov?.dx ?? base.dx, dy: ov?.dy ?? base.dy };
    }
    return out;
  }, [pointBaseline, pointOverrides]);

  // Числовой контроль: что на самом деле лежит в уже найденном поле приращения.
  const appliedPointValues = useMemo<Record<string, PointDeltaValue> | null>(() => {
    if (!increments || !fromSet || !toSet || fromSet.sizeValue !== 50 || toSet.sizeValue !== 52) return null;
    try { return pointValuesFromIncrements(toSet.pieces, increments); }
    catch { return null; }
  }, [increments, fromSet, toSet]);

  function baselineForPoint(code: string): PointDeltaValue | undefined {
    const g = GRADING_POINTS.find((x) => x.code === code);
    if (!g) return undefined;
    return pointBaseline[code] ?? { dx: pointDeltaRound(g.dx), dy: pointDeltaRound(g.dy) };
  }

  function changePointDelta(code: string, value: PointDeltaValue) {
    if (anchorPointCodes.has(code)) {
      setNotice(`${code} — красная опорная точка сборки: её Δ всегда 0,0, менять его нельзя.`);
      return;
    }
    const base = baselineForPoint(code);
    const rounded = { dx: pointDeltaRound(value.dx), dy: pointDeltaRound(value.dy) };
    setPointOverrides((prev) => {
      const next = { ...prev };
      const cur: PointOverrideValue = { ...(next[code] ?? {}) };
      // Правка одной координаты не должна округлять и сдвигать вторую:
      // если поле вернулось к автоматическому значению, убираем именно его.
      if (base && Math.abs(rounded.dx - base.dx) < 1e-9) delete cur.dx;
      else cur.dx = rounded.dx;
      if (base && Math.abs(rounded.dy - base.dy) < 1e-9) delete cur.dy;
      else cur.dy = rounded.dy;
      if (cur.dx === undefined && cur.dy === undefined) delete next[code];
      else next[code] = cur;
      return next;
    });
    setNotice(`Δ ${code} изменено: ΔX = ${fmt(rounded.dx)}, ΔY = ${fmt(rounded.dy)}.${increments ? " Приращение findIncrements и новые размеры пересчитаны." : " Нажмите «Найти приращение», чтобы применить."}`);
  }

  function resetPointDelta(code: string) {
    setPointOverrides((prev) => {
      if (!(code in prev)) return prev;
      const next = { ...prev };
      delete next[code];
      return next;
    });
    setNotice(`Δ ${code} возвращено к автоматическому значению.${increments ? " Приращение и новые размеры пересчитаны." : ""}`);
  }

  // Правка Δ точки должна сразу доходить до уже найденного приращения и до
  // построенных новых размеров: пересобираем field Δ и generated/preview.
  useEffect(() => {
    if (!increments || !fromSet || !toSet) return;
    if (fromSet.sizeValue !== 50 || toSet.sizeValue !== 52) return;
    const built = buildIncrementMap(pointOverrides);
    if (!built) return;
    setIncrements(built.result);
    setGenerated((prev) => prev.length
      ? buildGeneratedSets(prev.map((g) => ({ label: g.label, k: g.k })), built.result)
      : []);
    // Пересчёт нужен только при смене ручных Δ; остальные входы уже учтены в increments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointOverrides]);

  const stepLabel = fromSet?.sizeValue != null && toSet?.sizeValue != null ? toSet.sizeValue - fromSet.sizeValue : null;

  if (!active) return null;

  const rootStyle: CSSProperties = expanded
    ? { position: "fixed", inset: 0, zIndex: 2000, background: "#fff", overflowY: "auto", padding: "12px 18px" }
    : { maxWidth: 1180 };

  return (
    <div data-grading-tool style={rootStyle}>
      <div style={{ maxWidth: expanded ? 1500 : undefined, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <h2 style={{ margin: "0 0 4px", fontSize: 17, color: "#2f6f4f" }}>Градация по приращению</h2>
        <button style={btn} onClick={() => setExpanded((v) => !v)} title={expanded ? "Вернуть инструмент в левую панель мастерской" : "Развернуть инструмент на весь экран"}>{expanded ? "✕ Свернуть" : "⛶ На весь экран"}</button>
      </div>
      <p style={muted}>
        Загрузите несколько комплектов лекал разных размеров (векторные PDF или DXF/DXF AAMA), совместите детали,
        найдите приращение между двумя размерами и получите следующие размеры. Приращение переносится с базового
        размера на новые, включая контуры, линию шва, внутренние линии и вытачки.
      </p>
      {error && <div role="alert" style={{ padding: "7px 9px", background: "#fdecea", border: "1px solid #c0392b", borderRadius: 4, color: "#8a2a1f", fontSize: 12.5, marginBottom: 10 }}>{error}</div>}
      {notice && <div style={{ padding: "7px 9px", background: "#eef5f0", border: "1px solid #b7cbbf", borderRadius: 4, color: "#2f5c45", fontSize: 12.5, marginBottom: 10 }}>{notice}</div>}

      <div style={section} data-grading-works>
        <h3 style={h3}>Сохранённые работы</h3>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
          <button
            type="button"
            data-grading-save-work
            style={primary}
            disabled={worksBusy || !sets.length || !fromSet || !toSet}
            onClick={() => void saveCurrentWork()}
            title="Сохранить загруженные лекала, правки Δ и построенные новые размеры в браузере"
          >💾 Сохранить работу</button>
          <input
            value={workName}
            onChange={(e) => setWorkName(e.target.value)}
            placeholder="Название работы (необязательно)"
            style={{ fontSize: 12.5, width: 280 }}
            disabled={worksBusy}
          />
          <span style={muted}>
            Работа сохраняется в браузере (IndexedDB) и остаётся после перезагрузки.
            После «Открыть» восстанавливаются лекала, правки Δ и новые размеры — их снова можно смотреть и скачивать.
          </span>
        </div>
        {savedWorks.length === 0 ? (
          <div style={muted}>Пока нет сохранённых работ.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", fontSize: 12, width: "100%" }}>
              <thead>
                <tr style={{ color: "#5a6b62", textAlign: "left" }}>
                  <th style={{ padding: "3px 6px" }}>Работа</th>
                  <th style={{ padding: "3px 6px" }}>Сохранено</th>
                  <th style={{ padding: "3px 6px" }}>Состав</th>
                  <th style={{ padding: "3px 6px" }} />
                </tr>
              </thead>
              <tbody>
                {savedWorks.map((w) => {
                  const d = w.data;
                  const sizes = (d.generatedSpecs ?? []).map((s) => s.label).join(", ");
                  const edits = Object.keys(d.pointOverrides ?? {}).length;
                  const pairFrom = d.sets.find((s) => s.id === d.fromId);
                  const pairTo = d.sets.find((s) => s.id === d.toId);
                  return (
                    <tr key={w.id} style={{ borderTop: "1px solid #e1ebe5" }}>
                      <td style={{ padding: "3px 6px" }}>{w.name}</td>
                      <td style={{ padding: "3px 6px", whiteSpace: "nowrap" }}>{new Date(w.savedAt).toLocaleString("ru-RU")}</td>
                      <td style={{ padding: "3px 6px" }}>
                        {d.sets.length} компл.
                        {pairFrom && pairTo ? ` · ${sizeOf(pairFrom)} → ${sizeOf(pairTo)}` : ""}
                        {sizes ? ` · новые: ${sizes}` : " · новые не построены"}
                        {edits ? ` · правок Δ: ${edits}` : ""}
                      </td>
                      <td style={{ padding: "3px 6px", textAlign: "right", whiteSpace: "nowrap" }}>
                        <button
                          type="button"
                          data-grading-open-work={w.id}
                          style={{ ...btn, padding: "2px 7px" }}
                          disabled={worksBusy}
                          onClick={() => openSavedWork(w)}
                        >Открыть</button>{" "}
                        <button
                          type="button"
                          data-grading-delete-work={w.id}
                          style={{ ...btn, padding: "2px 7px" }}
                          disabled={worksBusy}
                          onClick={() => void deleteSavedWork(w.id)}
                          title="Удалить сохранённую работу"
                        >×</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div style={section}>
        <h3 style={h3}>1. Комплекты лекал</h3>
        <input ref={fileRef} type="file" multiple accept=".pdf,.dxf,.PDF,.DXF" style={{ display: "none" }} data-grading-files onChange={(e) => { const f = Array.from(e.target.files ?? []); e.currentTarget.value = ""; void loadFiles(f); }} />
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button style={primary} disabled={busy} onClick={() => fileRef.current?.click()}>＋ Загрузить PDF / DXF</button>
          <span style={muted}>Можно выбрать сразу все размеры. Для PDF нужны векторные страницы с группами и подписями деталей; для DXF — блоки (DXF AAMA).</span>
          {busy && <span style={muted}>Обработка…</span>}
        </div>
        {sets.length > 0 && (
          <div style={{ overflowX: "auto", marginTop: 9 }}>
            <table style={{ borderCollapse: "collapse", fontSize: 12, width: "100%" }}>
              <thead>
                <tr style={{ color: "#5a6b62", textAlign: "left" }}>
                  <th style={{ padding: "3px 6px" }}>Файл</th><th style={{ padding: "3px 6px" }}>Деталей</th>
                  <th style={{ padding: "3px 6px" }}>Размер</th><th style={{ padding: "3px 6px" }} />
                </tr>
              </thead>
              <tbody>
                {sets.map((s) => (
                  <tr key={s.id} style={{ borderTop: "1px solid #e1ebe5" }}>
                    <td style={{ padding: "3px 6px" }}><span style={{ display: "inline-block", width: 10, height: 10, background: s.color, borderRadius: 2, marginRight: 6 }} />{s.fileName}</td>
                    <td style={{ padding: "3px 6px" }}>{s.pieces.length}</td>
                    <td style={{ padding: "3px 6px" }}><input value={s.sizeLabel} onChange={(e) => editSize(s.id, e.target.value)} style={{ width: 64, fontSize: 12 }} placeholder="размер" title="Размер, который подписан на этом комплекте. Числовой размер нужен для автоматического расчёта следующих размеров." /></td>
                    <td style={{ padding: "3px 6px", textAlign: "right" }}><button style={{ ...btn, padding: "2px 7px" }} disabled={busy} onClick={() => removeSet(s.id)} title="Убрать комплект">×</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {sets.length >= 2 && (
        <div style={section}>
          <h3 style={h3}>2. Совмещение и оцифровка</h3>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "end", marginBottom: 8 }}>
            <label style={{ fontSize: 12.5, color: "#3d4f45" }}>Приращение от
              <select value={fromId} onChange={(e) => { setFromId(e.target.value); setNotice(""); }} style={{ display: "block", marginTop: 2, minWidth: 240, fontSize: 12 }}>
                <option value="">— выберите —</option>
                {sets.map((s) => <option key={s.id} value={s.id}>{setTitle(s)}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12.5, color: "#3d4f45" }}>к базовому
              <select value={toId} onChange={(e) => { setToId(e.target.value); setNotice(""); }} style={{ display: "block", marginTop: 2, minWidth: 240, fontSize: 12 }}>
                <option value="">— выберите —</option>
                {sets.map((s) => <option key={s.id} value={s.id}>{setTitle(s)}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12.5, color: "#3d4f45" }}>Деталь для показа
              <select value={previewId} onChange={(e) => setPreviewId(e.target.value)} style={{ display: "block", marginTop: 2, minWidth: 260, fontSize: 12 }} disabled={!toSet}>
                {(toSet?.pieces ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12.5, color: "#3d4f45" }} title="Добавляется к углу каждой детали исходного размера сразу; ручные углы строк сбрасываются">
              Поворот всего исходного
              <select value={globalAngle} onChange={(e) => {
                const v = Number(e.target.value);
                setGlobalAngle(v); setForceAngles({}); invalidateIncrements();
                setNotice(v === 0 ? "Общий поворот исходного комплекта сброшен. Нажмите «Найти приращение»." : `Весь исходный комплект повёрнут на ${v}° — это добавлено к углу каждой детали. Ручные углы строк сброшены; нажмите «Найти приращение».`);
              }} style={{ display: "block", marginTop: 2, minWidth: 90, fontSize: 12 }}>
                {[0, 90, 180, 270].map((a) => <option key={a} value={a}>{a}°</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12, color: "#3d4f45", display: "inline-flex", alignItems: "center", gap: 4, marginBottom: 2 }} title="Снять — на превью останутся только линии шва, без внешнего контура припуска. Это же значение действует для выгрузки.">
              <input data-preview-allowance type="checkbox" checked={allowance} onChange={(e) => setAllowance(e.target.checked)} />
              припуски на швы
            </label>
          </div>
          <div style={{ margin: "0 0 6px", fontSize: 12.5, display: "flex", gap: 14, flexWrap: "wrap" }}>
            <a href="#grading-assembly" style={{ color: "#2f6f4f" }}>↓ Показать все детали в сборке изделия</a>
            {fromSet?.sizeValue === 50 && toSet?.sizeValue === 52 && <a href="#grading-points" style={{ color: "#2f6f4f" }}>↓ Точки градации со стрелками</a>}
          </div>
          <div style={{ ...muted, marginBottom: 6 }}>
            Для посадки и сопряжения снимите «припуски на швы» — на превью и в выгрузке останутся только линии шва.
            «Поворот всего исходного» разворачивает все детали исходного размера сразу — это добавка к автоуглу каждой детали.
            Для базы 52 слои выровнены по середине: перед — центральная метка талии, спинка `С6`,
            юбки — `Ю2` и `З1`, пояса — середина переда/спинки, обтачки — точка на линии шва на оси середины,
            рукав — нижний передний угол `Р4`. Поэтому `Р1` рукава теперь свободна для правки посадки.
            Общая опорная точка отмечена на превью красным кольцом.
          </div>
          {fromId === toId && !!fromId && <div style={{ color: "#8a2a1f", fontSize: 12.5, marginBottom: 6 }}>Выбран один и тот же размер. Для приращения нужны два разных размера.</div>}
          {toSet && preview.svg ? (
            <>
              <div style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center", fontSize: 12, marginBottom: 5 }}>
                <span>Масштаб:</span>
                <button type="button" style={{ ...btn, padding: "1px 8px" }} onClick={() => setPreviewZoom((z) => Math.max(0.05, Math.round((z - 0.25) * 100) / 100))}>−</button>
                <input type="range" min={0.05} max={5} step={0.05} value={previewZoom} onChange={(e) => setPreviewZoom(Number(e.target.value))} aria-label="Масштаб наложения размеров" style={{ width: 150 }} />
                <b style={{ minWidth: 40, textAlign: "center" }}>{Math.round(previewZoom * 100)}%</b>
                <button type="button" style={{ ...btn, padding: "1px 8px" }} onClick={() => setPreviewZoom((z) => Math.min(5, Math.round((z + 0.25) * 100) / 100))}>+</button>
                <button type="button" style={{ ...btn, padding: "1px 8px" }} onClick={() => setPreviewZoom(1)}>100%</button>
                <button type="button" style={{ ...btn, padding: "1px 8px" }} onClick={fitPreviewToBox} title="Подобрать масштаб так, чтобы вся деталь помещалась в окне">Весь чертёж</button>
                <span style={muted}>Масштаб от 5% до 500%. «Весь чертёж» сам подбирает размер, чтобы деталь помещалась целиком.</span>
                {generated.length > 0 && (
                  <label style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                    <input type="checkbox" checked={showGeneratedInPreview} onChange={(e) => setShowGeneratedInPreview(e.target.checked)} />
                    новые размеры ({generated.map((g) => g.label).join(", ")})
                  </label>
                )}
              </div>
              <div ref={previewBoxRef} style={{ border: "1px solid #cfe0d5", borderRadius: 6, background: "#fff", overflow: "auto", maxHeight: 620 }}>
                <div style={{ width: `${previewZoom * 100}%`, margin: previewZoom < 1 ? "0 auto" : undefined }} dangerouslySetInnerHTML={{ __html: preview.svg.replace(' height="500"', ' style="height:auto;display:block"') }} />
              </div>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 5, fontSize: 11.5 }}>
                {preview.layers.map((l) => (
                  <span key={l.id}><span style={{ display: "inline-block", width: 16, height: 3, background: l.color, verticalAlign: "middle", marginRight: 4 }} />{l.label}{l.isBase ? " (базовый)" : ""}</span>
                ))}
              </div>
              {preview.missing.length > 0 && <div style={{ ...muted, marginTop: 3 }}>Не найдено соответствие для: {preview.missing.join(", ")}.</div>}
            </>
          ) : <div style={muted}>Выберите деталь для совмещения.</div>}
        </div>
      )}

      {seamRows.length > 0 && (
        <div style={{ ...section, marginTop: 8 }}>
          <details open>
            <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>Сверка соединяемых длин — по линиям шва</summary>
            <div style={{ ...muted, margin: "5px 0 7px" }}>
              «Δ» = перед − спинка (для юбки и топа; у топа вытачка на боку полочки считается стачанной — её раствор исключён).
              Окат разделён верхней меткой Р1 на переднюю (Р2→Р1) и заднюю (Р1→Р3) части и сравнивается
              с каждой проймой отдельно: «Посадка П» = окат П − пройма П, «Посадка С» = окат С − пройма С.
              Отрицательная посадка (окат короче проймы, посадка по пройме) выделена красным — её быть не должно.
              «Итого» — только сумма двух посадок; по ней одной судить нельзя: ноль может скрывать перекос переда/спинки.
              Для исходных размеров длины сняты с их собственных лекал после совмещения с 52-м.
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ borderCollapse: "collapse", fontSize: 11.5, minWidth: 900 }}>
                <thead>
                  <tr style={{ background: "#eef5f0" }}>
                    <th style={seamTh}>Размер</th>
                    <th style={seamTh}>Юбка: бок П</th><th style={seamTh}>Юбка: бок С</th><th style={seamTh}>Δ</th>
                    <th style={seamTh}>Топ: бок П</th><th style={seamTh}>Топ: бок С</th><th style={seamTh}>Δ</th>
                    <th style={seamTh}>Пройма П</th><th style={seamTh}>Окат П</th><th style={seamTh}>Посадка П</th>
                    <th style={seamTh}>Пройма С</th><th style={seamTh}>Окат С</th><th style={seamTh}>Посадка С</th>
                    <th style={seamTh}>Итого</th>
                  </tr>
                </thead>
                <tbody>
                  {seamRows.map((r, i) => {
                    const n = (v: number | null) => v === null ? "—" : v.toFixed(2).replace(".", ",");
                    const d = (a: number | null, b: number | null) => a === null || b === null ? "—" : (a - b).toFixed(2).replace(".", ",");
                    const easeF = r.capF === null || r.armF === null ? null : r.capF - r.armF;
                    const easeB = r.capB === null || r.armB === null ? null : r.capB - r.armB;
                    const easeTotal = easeF !== null && easeB !== null ? easeF + easeB : null;
                    const sgn = (v: number | null) => v === null ? "—" : (v >= 0 ? "+" : "") + v.toFixed(2).replace(".", ",");
                    const easeColor = (v: number | null) => v === null ? undefined : v < -0.005 ? "#c0392b" : v > 1 ? "#b45309" : undefined;
                    const bad = (v: string) => v !== "—" && Math.abs(Number(v.replace(",", "."))) > 0.5;
                    const newRow = r.kind === "new";
                    return (
                      <tr key={r.label + i} style={{ background: newRow ? "#f7f7ff" : i % 2 ? "#fafcfa" : "#fff", fontWeight: newRow ? 600 : 400 }}>
                        <td style={seamTd}>{r.label}</td>
                        <td style={seamTd}>{n(r.skirtF)}</td><td style={seamTd}>{n(r.skirtB)}</td><td style={{ ...seamTd, color: bad(d(r.skirtF, r.skirtB)) ? "#b45309" : undefined }}>{d(r.skirtF, r.skirtB)}</td>
                        <td style={seamTd}>{n(r.sideF)}</td><td style={seamTd}>{n(r.sideB)}</td><td style={{ ...seamTd, color: bad(d(r.sideF, r.sideB)) ? "#b45309" : undefined }}>{d(r.sideF, r.sideB)}</td>
                        <td style={seamTd}>{n(r.armF)}</td><td style={seamTd}>{n(r.capF)}</td>
                        <td style={{ ...seamTd, color: easeColor(easeF) }}>{sgn(easeF)}</td>
                        <td style={seamTd}>{n(r.armB)}</td><td style={seamTd}>{n(r.capB)}</td>
                        <td style={{ ...seamTd, color: easeColor(easeB) }}>{sgn(easeB)}</td>
                        <td style={{ ...seamTd, color: easeTotal !== null && easeTotal < -0.005 ? "#c0392b" : undefined }}>{sgn(easeTotal)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}

      {fromSet && toSet && fromId !== toId && (
        <div style={section}>
          <h3 style={h3}>3. Приращение между размерами</h3>
          <div style={{ ...muted, marginBottom: 6 }}>
            Строки — детали базового размера. В столбцах «Из размера» и «Поворот» можно вручную исправить сопоставление и угол, если автоматика ошиблась.
            «Поворот» вращает <b>исходную</b> деталь, базовая остаётся на месте; после смены угла нажмите «Найти приращение».
            При наличии правок Δ из раздела 6 столбец «ср. / макс.» считается по линии шва и контуру уже с их учётом,
            а в столбце «Правки Δ (было → стало)» видно, какие точки и на сколько изменены.
            {stepLabel !== null && <> Шаг: {fmt(Math.abs(stepLabel))} см.</>}
          </div>
          <div style={{ overflowX: "auto", maxHeight: 320, overflowY: "auto", border: "1px solid #dfe8e2", background: "#fff" }}>
            <table style={{ borderCollapse: "collapse", fontSize: 11.5, width: "100%" }}>
              <thead>
                <tr style={{ position: "sticky", top: 0, background: "#f2f7f4", textAlign: "left" }}>
                  <th style={{ padding: "3px 6px" }}>Деталь базового размера</th>
                  <th style={{ padding: "3px 6px" }}>Из размера</th>
                  <th style={{ padding: "3px 6px" }}>Поворот</th>
                  <th style={{ padding: "3px 6px" }}>ΔШ, см</th><th style={{ padding: "3px 6px" }}>ΔВ, см</th>
                  <th style={{ padding: "3px 6px" }}>ср. / макс.</th>
                  <th style={{ padding: "3px 6px" }}>Правки Δ (было → стало)</th>
                </tr>
              </thead>
              <tbody>
                {toSet.pieces.map((p) => {
                  const inc = increments?.[p.id];
                  const edited = GRADING_POINTS.filter((g) => {
                    if (!pointOverrides[g.code]) return false;
                    return normalizeName(GRADING_POINT_KIND_PIECE[g.kind] ?? "") === normalizeName(p.name);
                  }).map((g) => {
                    const baseVal = baselineForPoint(g.code);
                    const cur = pointValues[g.code];
                    if (!baseVal || !cur) return g.code;
                    const parts: string[] = [];
                    if (Math.abs(cur.dx - baseVal.dx) > 1e-9) parts.push(`ΔX ${fmt(baseVal.dx)}→${fmt(cur.dx)}`);
                    if (Math.abs(cur.dy - baseVal.dy) > 1e-9) parts.push(`ΔY ${fmt(baseVal.dy)}→${fmt(cur.dy)}`);
                    return `${g.code}: ${parts.join(", ")}`;
                  });
                  return (
                    <tr key={p.id} style={{ borderTop: "1px solid #e8f0eb" }}>
                      <td style={{ padding: "2px 6px" }}>{p.name}</td>
                      <td style={{ padding: "2px 6px" }}>
                        <select value={mapping[p.id] ?? ""} onChange={(e) => changeMapping(p.id, e.target.value)} style={{ fontSize: 11.5, minWidth: 200, maxWidth: 300 }} disabled={busy}>
                          <option value="">— нет пары —</option>
                          {fromSet.pieces.map((sp) => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
                        </select>
                      </td>
                      <td style={{ padding: "2px 6px" }}>
                        <select value={forceAngles[p.id] ?? ""} onChange={(e) => { const v = e.target.value; setForceAngles((prev) => { const copy = { ...prev }; if (v === "") delete copy[p.id]; else copy[p.id] = Number(v); return copy; }); invalidateIncrements(); setPreviewId(p.id); setNotice(v === "" ? "Поворот снова автоматический. Нажмите «Найти приращение»." : `Поворот исходной детали: ${v}°. Нажмите «Найти приращение».`); }} style={{ fontSize: 11.5 }} disabled={busy} title="Принудительный поворот исходной детали, если автоматическое совмещение выбрало не тот угол">
                          <option value="">авто</option>
                          {[0, 90, 180, 270].map((a) => <option key={a} value={a}>{a}°</option>)}
                        </select>
                      </td>
                      <td style={{ padding: "2px 6px" }}>{inc ? inc.dWidth.toFixed(2) : ""}</td>
                      <td style={{ padding: "2px 6px" }}>{inc ? inc.dHeight.toFixed(2) : ""}</td>
                      <td style={{ padding: "2px 6px" }}>{inc ? `${inc.avg.toFixed(2)} / ${inc.max.toFixed(2)}` : ""}</td>
                      <td style={{ padding: "2px 6px", color: edited.length ? "#b45309" : undefined, fontWeight: edited.length ? 600 : 400, whiteSpace: edited.length ? "normal" : undefined }} title={edited.length ? "Эти точки изменены в разделе 6; их Δ подставлены в поле приращения" : undefined}>{edited.join("; ")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
            <button style={primary} disabled={busy} onClick={() => void findIncrements()}>Найти приращение</button>
            {increments && <span style={muted}>Найдено: {Object.keys(increments).length} из {toSet.pieces.length} деталей.</span>}
          </div>
        </div>
      )}

      <div style={section}>
        <h3 style={h3}>4. Размножить на новые размеры</h3>
        <div style={muted}>Новые размеры через запятую. Если размеры не числовые — можно задать множитель: <code>54=1, 56=2, 58=3</code>.</div>
        <div style={{ marginTop: 4, padding: "4px 7px", background: "#fff3df", border: "1px solid #e0b56a", borderRadius: 4, fontSize: 12, color: "#7a4b10" }}>
          Новые размеры — линейная экстраполяция поля выбранной пары. Сопряжение длин срезов при этом не проверяется: например, на 58 длины пояса и юбки по талии расходятся. Проверяйте длины перед раскроем.
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
          <input value={newSizesText} onChange={(e) => { setNewSizesText(e.target.value); setNewSizesTouched(true); setGenerated([]); }} placeholder="54, 56, 58" style={{ fontSize: 12.5, width: 220 }} disabled={!increments} title="Новые размеры" />
          <button style={btn} disabled={!increments || busy} onClick={fillNextSizes}>следующие 3 размера</button>
          <button style={primary} disabled={!increments || busy || !!parsedSizes.error || !parsedSizes.items.length} onClick={() => void multiply()}>Размножить</button>
        </div>
        {increments && parsedSizes.error && <div style={{ color: "#8a2a1f", fontSize: 12.5, marginTop: 5 }}>{parsedSizes.error}</div>}
        {increments && !parsedSizes.error && parsedSizes.items.length > 0 && (
          <div style={{ ...muted, marginTop: 5 }}>Будет создано: {parsedSizes.items.map((s) => `${s.label} (×${fmt(s.k)})`).join(", ")}.</div>
        )}
        {!increments && <div style={{ ...muted, marginTop: 5 }}>Сначала нажмите «Найти приращение».</div>}
        {generated.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={muted}>Для каждого размера доступны: PDF (1:1, A4, A3, A0, рулон), DXF AAMA (+ файл градации .rul), PLT (HPGL) и спецификация.</div>
            <details data-grading-export-options style={{ marginTop: 7, fontSize: 12 }}>
              <summary style={{ cursor: "pointer", color: "#2f6f4f" }}>Параметры выгрузки (как в основной мастерской)</summary>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "7px 16px", marginTop: 8 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 4 }} title="Выгружать внешний контур по припуску; если снять — только линия шва"><input type="checkbox" checked={allowance} onChange={(e) => setAllowance(e.target.checked)} /> Припуски на швы</label>
                <label style={{ display: "flex", alignItems: "center", gap: 4 }} title="Печатать линию шва в PDF и PLT"><input type="checkbox" checked={seamLine} onChange={(e) => setSeamLine(e.target.checked)} /> Линия шва</label>
                <label style={{ display: "flex", alignItems: "center", gap: 4 }} title="Чёрно-белая печать PDF"><input type="checkbox" checked={mono} onChange={(e) => setMono(e.target.checked)} /> Ч/б PDF</label>
                <label style={{ display: "flex", alignItems: "center", gap: 4 }} title="На лекалах только номер детали и долевая"><input type="checkbox" checked={numberOnly} onChange={(e) => setNumberOnly(e.target.checked)} /> Только № и долевая</label>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "7px 16px", marginTop: 8, alignItems: "center" }}>
                <label>Ширина PLT, см <input value={pltWidth} onChange={(e) => setPltWidth(e.target.value)} style={{ width: 62, fontSize: 12 }} title="Ширина рулона перьевого плоттера; пусто — как на листе" /></label>
                <label>Длина PLT, см <input value={pltLen} onChange={(e) => setPltLen(e.target.value)} style={{ width: 62, fontSize: 12 }} title="Длина листа PLT; пусто — по чертежу" /></label>
                <label>Ширина PDF-рулона, см <input value={rollPrint} onChange={(e) => setRollPrint(e.target.value)} style={{ width: 62, fontSize: 12 }} placeholder="91,1" title="Ширина печати PDF-рулона; пусто — 91,1 см" /></label>
                <label>Длина PDF-рулона, см <input value={rollLen} onChange={(e) => setRollLen(e.target.value)} style={{ width: 62, fontSize: 12 }} title="Длина страницы PDF-рулона; пусто — по чертежу" /></label>
              </div>
            </details>
            {generated.map((g) => (
              <div key={g.label} style={{ padding: "6px 0", borderTop: "1px solid #e1ebe5" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <b>Размер {g.label}</b><span style={muted}>×{fmt(g.k)} · деталей: {g.pieces.length}{g.missing ? ` · без приращения: ${g.missing}` : ""}</span>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 5 }}>
                  {EXPORT_FORMATS.map((f) => (
                    <button key={f.kind} data-export-format={f.kind} style={btn} disabled={busy} onClick={() => void downloadSet(g, f.kind)} title={f.title}>{f.label}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {toSet && assembly && (
        <div style={section} id="grading-assembly" data-grading-assembly>
          <h3 style={h3}>5. Сборка изделия целиком</h3>
          <div style={muted}>
            Все детали кроя в том положении, в котором мы их собрали: перед с запахом, спинка, обе юбки, рукав,
            пояса, обтачки горловины и внутренние пояса. Показана линия шва и внутренние линии; наружные припуски не выводятся.
          </div>
          {generated.length > 0 && (
            <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12.5, marginTop: 7 }}>
              Сборка размера:
              <select value={assemblyValue} onChange={(e) => setAssemblyLabel(e.target.value)} style={{ fontSize: 12 }}>
                <option value="__base__">{toSet.sizeLabel || toSet.fileName.replace(/\.[^.]+$/, "")} — базовый</option>
                {generated.map((g) => <option key={g.label} value={g.label}>размер {g.label}</option>)}
              </select>
            </label>
          )}
          {assembly.missing.length > 0 && (
            <div style={{ ...muted, marginTop: 5 }}>Для сборки не хватает деталей: {assembly.missing.join(", ")}.</div>
          )}
          {assembly.svg && (
            <>
              <div style={{ border: "1px solid #cfe0d5", borderRadius: 6, background: "#fff", overflow: "hidden", marginTop: 7 }} dangerouslySetInnerHTML={{ __html: assembly.svg }} />
              <div style={{ ...muted, marginTop: 5 }}>
                Жёлтая и голубая — перед (верхняя и нижняя полочки); светло-синяя — спинка; зелёная — юбки; сиреневая — рукав;
                жёлтые пояса — наружные; фиолетовые контуры — обтачки; сиреневые — внутренние пояса. Две половины спинки и юбки спинки — зеркальные; рукав показан один, как в нашей сборке.
              </div>
            </>
          )}
          {assembly.copies.length === 0 && !assembly.missing.length && <div style={muted}>Детали для сборки пока не распознаны.</div>}
        </div>
      )}
      {fromSet?.sizeValue === 50 && toSet?.sizeValue === 52 && pointMapCopies.length > 0 && (
        <div style={section} id="grading-points" data-grading-points>
          <h3 style={h3}>6. Приращения в точках — 50 → 52</h3>
          <div style={muted}>
            Собранное изделие 52-170; на нём помечены 29 контрольных точек, которые участвуют в нашей градации.
            Нажми на точку (например, Ю1 или Ю3 на юбке) — появится стрелка, её ΔX и ΔY можно изменить.
            Значения даны для перехода 50→52 от красной опорной точки сборки (начало отсчёта Δ каждой детали).
            Правки Δ реально участвуют в расчёте «Найти приращение» и перерисовывают контуры новых размеров.
          </div>
          <div style={{ marginTop: 7 }}>
            <GradingPointEditor
              key={toSet.id}
              copies={pointMapCopies}
              baseValues={pointBaseline}
              values={pointValues}
              appliedValues={appliedPointValues}
              anchors={pointAnchors}
              onChange={changePointDelta}
              onReset={resetPointDelta}
            />
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

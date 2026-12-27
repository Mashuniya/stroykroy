import DxfParser from "dxf-parser";
import type { Point } from "@stroykroy/pattern-engine";
import {
  type GradingPath, type GradingPiece, type GradingSet, GRADING_SET_COLORS,
  normalizeClosed, parseCount, pathArea, pickPieceName, readFileSizeLabel, uniquePiecesByName,
} from "./gradingModel";

type Entity = Record<string, any>;
type Mat = [number, number, number, number, number, number];
const I: Mat = [1, 0, 0, 1, 0, 0];
const mul = (A: Mat, B: Mat): Mat => [
  A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
  A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
  A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5],
];
const apply = (m: Mat, p: { x: number; y: number }) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const insertMat = (e: Entity): Mat => {
  const r = ((e.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  const sx = e.xScale ?? 1, sy = e.yScale ?? 1;
  return [sx * cos, sx * sin, -sy * sin, sy * cos, e.position?.x ?? 0, e.position?.y ?? 0];
};
const unitToCm = (header: Record<string, unknown> | undefined): number => {
  const u = Number(header?.$INSUNITS ?? 0);
  if (u === 1) return 2.54; // inch
  if (u === 2) return 30.48; // foot
  if (u === 5) return 1; // cm
  if (u === 6) return 100; // m
  return 0.1; // mm — обычный формат AAMA/Modaris
};

function bulgePoints(a: Point, b: Point, bulge: number): Point[] {
  if (!bulge || Math.abs(bulge) < 1e-9) return [];
  const dx = b.x - a.x, dy = b.y - a.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [];
  const theta = 4 * Math.atan(bulge);
  const radius = chord / (2 * Math.sin(Math.abs(theta) / 2));
  const sign = theta >= 0 ? 1 : -1;
  const h = chord / 2 * (1 / Math.tan(Math.abs(theta) / 2)) * sign;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const nx = -dy / chord, ny = dx / chord;
  const cx = mx + nx * h, cy = my + ny * h;
  const start = Math.atan2(a.y - cy, a.x - cx);
  const end = start + theta;
  const n = Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 18)));
  const out: Point[] = [];
  for (let i = 1; i < n; i++) {
    const ang = start + (end - start) * (i / n);
    out.push({ x: cx + Math.cos(ang) * radius, y: cy + Math.sin(ang) * radius });
  }
  return out;
}

function polyPoints(verts: any[], closed: boolean): Point[] {
  const out: Point[] = [];
  if (!verts?.length) return out;
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    if (typeof v.x !== "number") continue;
    out.push({ x: v.x, y: v.y });
    const next = verts[(i + 1) % verts.length];
    if (v.bulge && next && (closed || i < verts.length - 1)) {
      out.push(...bulgePoints({ x: v.x, y: v.y }, { x: next.x, y: next.y }, Number(v.bulge)));
    }
  }
  return out;
}

function arcPoints(e: Entity): Point[] {
  const cx = e.center?.x ?? 0, cy = e.center?.y ?? 0, r = Number(e.radius ?? 0);
  if (!r) return [];
  const a0 = Number(e.startAngle ?? 0), a1 = Number(e.endAngle ?? (e.startAngle ?? 0) + Math.PI * 2);
  let sweep = a1 - a0;
  if (sweep <= 0) sweep += Math.PI * 2;
  const n = Math.max(4, Math.ceil(sweep / (Math.PI / 24)));
  const out: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + sweep * (i / n);
    out.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return out;
}

function textsFromEntity(e: Entity): string[] {
  if (e.type === "TEXT") return e.text ? [String(e.text)] : [];
  if (e.type === "MTEXT") return e.text ? [String(e.text).replace(/\\[A-Za-z][^;]*;/g, "").replace(/[{}]/g, "")] : [];
  return [];
}

function nameFromTexts(ts: string[]): string | null {
  for (const s of ts) {
    const m = /Piece\s+Name\s*:\s*(.+)/i.exec(s);
    if (m) return m[1].trim();
  }
  for (const s of ts) {
    const m = /(?:Деталь|Изделие|Наименование)\s*:\s*(.+)/i.exec(s);
    if (m) return m[1].trim();
  }
  return null;
}
function countFromTexts(ts: string[]): number | undefined {
  for (const s of ts) {
    const m = /Quantity\s*:\s*(\d+)/i.exec(s) ?? /Количество\s*:\s*(\d+)/i.exec(s);
    if (m) return Number(m[1]);
  }
  return undefined;
}

function cleanBlockName(name: string): string {
  return name.replace(/-(?:S|SIZE|РАЗМЕР)[_-]?\d+$/i, "").replace(/[-_]\d+$/, "");
}

interface RawPiece { name: string; count?: number; paths: GradingPath[]; outer: number; seam: number | null; }

function pieceFromEntities(entities: Entity[], M: Mat, unit: number, blockName?: string, extraTexts: string[] = []): RawPiece | null {
  const paths: GradingPath[] = [];
  const texts: string[] = [...extraTexts];
  const textPos: { text: string; point: Point }[] = [];
  const visited = new Set<Entity>();
  const walk = (ents: Entity[], mat: Mat): void => {
    for (const e of ents) {
      if (!e || visited.has(e)) continue;
      visited.add(e);
      if (e.type === "INSERT") {
        const b = (e as any).__block;
        if (b) walk(b.entities ?? [], mul(mat, insertMat(e)));
        continue;
      }
      const layer = String(e.layer ?? "0");
      if (e.type === "POLYLINE" || e.type === "LWPOLYLINE") {
        const closed = !!(e.shape || e.closed);
        let pts = polyPoints(e.vertices, closed);
        if (!pts.length) continue;
        pts = pts.map((p) => apply(mat, p));
        paths.push({ points: pts, closed, layer });
      } else if (e.type === "LINE") {
        const vs = e.vertices ?? [];
        if (vs.length >= 2) {
          const pts = vs.map((p: any) => apply(mat, p));
          paths.push({ points: pts, closed: false, layer });
        }
      } else if (e.type === "ARC" || e.type === "CIRCLE") {
        const pts = arcPoints(e).map((p) => apply(mat, p));
        if (pts.length >= 2) paths.push({ points: pts, closed: e.type === "CIRCLE", layer });
      } else if (e.type === "TEXT" || e.type === "MTEXT") {
        for (const s of textsFromEntity(e)) {
          texts.push(s);
          const p = e.startPoint ?? e.position ?? e.insertionPoint;
          if (p) textPos.push({ text: s, point: apply(mat, p) });
        }
      }
    }
  };
  walk(entities, M);
  // Геометрия в AAMA: 1 — раскрой (с припуском), 14 — линия шва.
  const closed = paths.map((p, i) => ({ i, p, a: p.closed ? Math.abs(pathArea(p.points)) : 0, layer: p.layer ?? "" })).filter((x) => x.p.closed && x.p.points.length >= 3).sort((a, b) => b.a - a.a);
  if (!closed.length) return null;
  const cut = closed.find((x) => x.layer === "1");
  const sew = closed.find((x) => x.layer === "14");
  let outer = closed[0].i, seam: number | null = null;
  if (cut) outer = cut.i;
  if (sew && sew.i !== outer) seam = sew.i;
  else if (!sew && !cut && closed.length > 1 && closed[1].a / Math.max(1e-6, closed[0].a) > 0.45) seam = closed[1].i;
  // Если есть разрезной и шовный контуры — внешний (раскройный) для выравнивания,
  // а в Piece шовный станет outline, раскройный — allowance.
  const name = nameFromTexts(texts) || cleanBlockName(blockName || "") || pickPieceName(texts) || "Деталь";
  return {
    name,
    count: countFromTexts(texts) ?? parseCount(name),
    paths: paths.map((p) => ({ ...p, points: p.closed ? normalizeClosed(p.points) : p.points })),
    outer,
    seam,
  };
}

/** Разбирает ASCII DXF (включая DXF AAMA с блоками и INSERT). */
export function parseDxfText(text: string, fileName: string, setIndex = 0): GradingSet {
  const dxf: any = new DxfParser().parseSync(text);
  if (!dxf) throw new Error(`Не удалось разобрать DXF «${fileName}».`);
  const unit = unitToCm(dxf.header);
  const all: RawPiece[] = [];
  for (const [blockName, block] of Object.entries<any>(dxf.blocks ?? {})) {
    if (!block) continue;
    for (const e of block.entities ?? []) if (e?.type === "INSERT") e.__block = dxf.blocks?.[e.name];
  }
  for (const e of dxf.entities ?? []) {
    if (e?.type === "INSERT") {
      const b = dxf.blocks?.[e.name];
      if (!b) continue;
      const M = insertMat(e);
      const r = pieceFromEntities(b.entities ?? [], M, unit, b.name ?? e.name);
      if (r) all.push(r);
    }
  }
  // DXF без INSERT: пробуем блоки с подписью Piece Name, иначе геометрию из ENTITIES.
  if (!all.length) {
    for (const [blockName, b] of Object.entries<any>(dxf.blocks ?? {})) {
      const ents = b?.entities ?? [];
      const texts = ents.flatMap((e: Entity) => textsFromEntity(e));
      if (texts.some((s: string) => /Piece\s+Name/i.test(s))) {
        const r = pieceFromEntities(ents, I, unit, b.name ?? blockName);
        if (r) all.push(r);
      }
    }
  }
  if (!all.length) {
    // один общий набор сущностей — каждая внешняя замкнутая область становится деталью
    const r = pieceFromEntities(dxf.entities ?? [], I, unit);
    if (r) all.push(r);
  }
  if (!all.length) throw new Error(`В DXF «${fileName}» не найдено замкнутых деталей.`);
  const idBase = `set${setIndex}-${Date.now().toString(36)}`;
  const pieces: GradingPiece[] = all.map((p, i) => ({
    id: `${idBase}-p${i}`,
    name: p.name,
    count: p.count,
    paths: p.paths.map((x) => ({ ...x, points: x.points.map((pt) => ({ x: pt.x * unit, y: -pt.y * unit })) })),
    outer: p.outer,
    seam: p.seam,
  }));
  uniquePiecesByName(pieces);
  const fileSize = readFileSizeLabel(fileName);
  return {
    id: idBase,
    fileName,
    sizeLabel: fileSize.label,
    sizeValue: fileSize.value,
    color: GRADING_SET_COLORS[setIndex % GRADING_SET_COLORS.length],
    pieces,
  };
}

export async function importDxfFile(file: File, setIndex = 0): Promise<GradingSet> {
  return parseDxfText(await file.text(), file.name, setIndex);
}

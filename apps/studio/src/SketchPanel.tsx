import { useRef, useState, useMemo, useEffect } from "react";
import { leko } from "@stroykroy/pattern-engine";
import { sketchToDataUrl, svgToPngDataUrl, dataUrlKb } from "./shopPhoto.js";
import type { Sketch, SketchPt, SketchVariant } from "./constructions.js";

/** Детали построения — то, из чего собирается силуэт. */
type GeomPiece = { name: string; outline: { points: { x: number; y: number }[] }; area?: number };

type Pair = [SketchPt, SketchPt];

/** Преобразование (поворот + масштаб + сдвиг; при mirror — ещё и отражение), которое переводит две точки элемента в две точки основы. Результат — матрица SVG [a b c d e f]. */
export function similarity(e: Pair, b: Pair, mirror = false): number[] | null {
  const ex = e[1].x - e[0].x, ey = e[1].y - e[0].y, bx = b[1].x - b[0].x, by = b[1].y - b[0].y;
  const le = Math.hypot(ex, ey), lb = Math.hypot(bx, by);
  if (le < 1e-6 || lb < 1e-6) return null;
  const s = lb / le;
  if (mirror) {
    const th = Math.atan2(by, bx) + Math.atan2(ey, ex);
    const a = s * Math.cos(th), b2 = s * Math.sin(th);
    return [a, b2, b2, -a, b[0].x - (a * e[0].x + b2 * e[0].y), b[0].y - (b2 * e[0].x - a * e[0].y)];
  }
  const th = Math.atan2(by, bx) - Math.atan2(ey, ex);
  const a = s * Math.cos(th), b2 = s * Math.sin(th);
  return [a, b2, -b2, a, b[0].x - (a * e[0].x - b2 * e[0].y), b[0].y - (b2 * e[0].x + a * e[0].y)];
}
const pairAt = (pts: (SketchPt | null)[] | undefined, i: number): Pair | null => (pts && pts[i] && pts[i + 1] ? [pts[i]!, pts[i + 1]!] : null);

/** Элементы с двумя сторонами: рукав. Точки ставят на правой стороне основы, левая получается зеркально (относительно вертикали через середину рисунка основы). */
export const isSided = (kind: string) => kind === "sleeve";

/** Куда и как приклеить рисунок элемента: список {точки основы, отражать ли рисунок}. */
export function sideFits(kind: string, anchors: (SketchPt | null)[] | undefined, baseW: number): { to: Pair; mirror: boolean }[] {
  if (!anchors) return [];
  if (!isSided(kind)) { const p = pairAt(anchors, 0); return p ? [{ to: p, mirror: false }] : []; }
  if (anchors.length >= 4) { // старая запись: по две точки на каждую пройму
    return [pairAt(anchors, 0), pairAt(anchors, 2)].map((p, i) => p && { to: p, mirror: i === 1 }).filter(Boolean) as { to: Pair; mirror: boolean }[];
  }
  const r = pairAt(anchors, 0);
  if (!r) return [];
  const l: Pair = [{ x: baseW - r[0].x, y: r[0].y }, { x: baseW - r[1].x, y: r[1].y }];
  return [{ to: r, mirror: false }, { to: l, mirror: true }];
}

/** Рисунок элемента для значения опции: нет рисунка под это значение — берётся основной. */
export function resolveSketch(sk: Sketch, value?: string): { src: string; w: number; h: number; points?: (SketchPt | null)[]; behind?: boolean } {
  const v = value !== undefined ? sk.variants?.[value] : undefined;
  return v ? { ...v, behind: sk.behind } : sk;
}
const variantKeys = (sk: Sketch, optValues?: string[]): string[] => {
  if (optValues && optValues.length) return optValues;
  const typed = (sk.variantValues ?? "1,2,3,4,5,6").split(/[,\s;]+/).map((x) => x.trim()).filter(Boolean);
  return typed;
};

export interface SketchCandidate { kind: string; id: string; name: string; sketch?: Sketch }
export interface OptionDef { name: string; title: string; values?: (number | [number, string])[] }

/** Подписи точек на рисунке ОСНОВЫ. */
const BASE_HINT: Record<string, string[]> = {
  sleeve: ["правая пройма: верх", "правая пройма: низ"],
  collar: ["левый край горловины", "правый край горловины"],
  // Калибровка для наложения горловины на сай��е: три точки на рисунке основы.
  // По ним сайт растягивает контур детали на силуэт скетча.
  neck: ["1) левый край изделия", "2) правый край изделия (на той же высоте)"],
};
/** Подписи точек на рисунке ЭЛЕМЕНТА. */
const ELEMENT_HINT: Record<string, string[]> = {
  sleeve: ["верх проймы рукава (у плеча)", "низ проймы рукава (у подмышки)"],
  collar: ["левый край горловины", "правый край горловины"],
};
const baseNames = (kind: string): string[] => BASE_HINT[kind] ?? ["точка 1", "точка 2"];
const elementNames = (kind: string): string[] => ELEMENT_HINT[kind] ?? ["точка 1", "точка 2"];

interface ResolvedLayer { kind: string; sketch: { src: string; w: number; h: number; points?: (SketchPt | null)[]; behind?: boolean } }

/** Наложение элементов на основу — так рисунок соберётся на сайте. */
export function SketchCompose({ base, layers }: { base: Sketch; layers: ResolvedLayer[] }) {
  const items = layers.flatMap((l) => {
    const e = pairAt(l.sketch.points, 0);
    return sideFits(l.kind, base.anchors?.[l.kind], base.w).map((f) => ({ ...l, m: e ? similarity(e, f.to, f.mirror) : null }));
  }).filter((x) => x.m);
  const img = (l: { sketch: { src: string; w: number; h: number }; m: number[] | null }, k: string) =>
    <image key={k} href={l.sketch.src} width={l.sketch.w} height={l.sketch.h} transform={`matrix(${l.m!.join(" ")})`} />;
  // рамка включает всё, что выступает за основу (рукава уходят наружу)
  let x0 = 0, y0 = 0, x1 = base.w, y1 = base.h;
  for (const it of items) {
    const m = it.m!;
    for (const [cx, cy] of [[0, 0], [it.sketch.w, 0], [0, it.sketch.h], [it.sketch.w, it.sketch.h]]) {
      const X = m[0] * cx + m[2] * cy + m[4], Y = m[1] * cx + m[3] * cy + m[5];
      x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
    }
  }
  const pad = 0.02 * Math.max(x1 - x0, y1 - y0);
  return (
    <svg viewBox={`${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`} style={{ width: "100%", background: "#fff", border: "1px solid #c7d6cd", borderRadius: 4 }}>
      {items.filter((x) => x.sketch.behind).map((x, i) => img(x, "b" + i))}
      <image href={base.src} width={base.w} height={base.h} />
      {items.filter((x) => !x.sketch.behind).map((x, i) => img(x, "f" + i))}
    </svg>
  );
}

/** Рисунок с точками: щёлкнуть — поставить выбранную точку, перетащить — сдвинуть, стрелки — на 1 пиксель (Shift — на 5), кнопки ×1…×4 — увеличить. */
function PointEditor({ src, w, h, items, onSet }: {
  src: string; w: number; h: number;
  items: { key: string; label: string; pt: SketchPt | null }[];
  onSet: (key: string, pt: SketchPt) => void;
}) {
  const [active, setActive] = useState(items[0]?.key ?? "");
  const [zoom, setZoom] = useState(1);
  const areaRef = useRef<HTMLDivElement>(null); // чтобы стрелки работали сразу после выбора точки в списке
  const [drag, setDrag] = useState<string | null>(null);
  const moved = useRef(false);
  const cur = items.some((i) => i.key === active) ? active : items[0]?.key ?? "";
  const at = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.round(((e.clientX - r.left) / r.width) * w), y: Math.round(((e.clientY - r.top) / r.height) * h) };
  };
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {items.map((p) => (
          <button key={p.key} data-sketch-point={p.key} onClick={() => { setActive(p.key); areaRef.current?.focus(); }}
            style={{ fontSize: 11, padding: "2px 6px", border: "1px solid " + (cur === p.key ? "#0b7a62" : "#c7d6cd"), background: cur === p.key ? "#e3f3ee" : "#fff", borderRadius: 4 }}>
            {p.pt ? "✓ " : ""}{p.label}
          </button>
        ))}
      </div>
      <div style={{ color: "#5a6b62" }}>
        Выберите точку кнопкой и щёлкните по рисунку; точку можно перетащить, стрелками сдвигать на 1 пиксель (Shift — на 5). Увеличить:{" "}
        {[1, 2, 3, 4].map((z) => <button key={z} style={{ fontSize: 10, marginRight: 2, fontWeight: zoom === z ? "bold" : "normal" }} onClick={() => setZoom(z)}>×{z}</button>)}
      </div>
      <div ref={areaRef} tabIndex={0} style={{ maxWidth: 520, maxHeight: 560, overflow: "auto", border: "1px solid #c7d6cd", outline: "none" }}
        onKeyDown={(e) => {
          const d = e.shiftKey ? 5 : 1;
          const dx = e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0, dy = e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0;
          const pt = items.find((q) => q.key === cur)?.pt;
          if ((dx || dy) && pt) { e.preventDefault(); onSet(cur, { x: pt.x + dx, y: pt.y + dy }); }
        }}>
        <div style={{ position: "relative", width: `${zoom * 100}%`, cursor: "crosshair", backgroundImage: "linear-gradient(45deg,#eee 25%,transparent 25%,transparent 75%,#eee 75%),linear-gradient(45deg,#eee 25%,transparent 25%,transparent 75%,#eee 75%)", backgroundSize: "16px 16px", backgroundPosition: "0 0,8px 8px" }}
          onMouseMove={(e) => { if (drag) { moved.current = true; onSet(drag, at(e)); } }}
          onMouseUp={() => setDrag(null)}
          onMouseLeave={() => setDrag(null)}
          onClick={(e) => { if (moved.current) { moved.current = false; return; } if (cur) onSet(cur, at(e)); }}>
          <img src={src} alt="" draggable={false} style={{ width: "100%", display: "block" }} />
          {items.map((p, i) => p.pt && (
            <div key={p.key} title={p.label}
              onMouseDown={(e) => { e.stopPropagation(); setActive(p.key); setDrag(p.key); moved.current = false; }}
              style={{ position: "absolute", left: `${(p.pt.x / w) * 100}%`, top: `${(p.pt.y / h) * 100}%`, width: 14, height: 14, marginLeft: -7, marginTop: -7, borderRadius: 7, background: cur === p.key ? "#e0301e" : "#0b7a62", color: "#fff", fontSize: 9, textAlign: "center", lineHeight: "14px", cursor: "grab", opacity: 0.85 }}>{(i % 2) + 1}</div>
          ))}
        </div>
      </div>
    </div>
  );
}


type CalibBox = { x: number; y: number; w: number; h: number };
/** Линия выреза: короткая дуга контура между двумя верхними точками (линия плеч). */
function neckArcOf(pts: { x: number; y: number }[]): { x: number; y: number }[] | null {
  if (!pts || pts.length < 8) return null;
  const n = pts.length;
  let a = 0;
  for (let i = 1; i < n; i++) if (pts[i].y < pts[a].y) a = i;
  const xs = pts.map((q) => q.x), xmin = Math.min(...xs), xmax = Math.max(...xs);
  let b = -1, bestY = Infinity;
  for (let i = 0; i < n; i++) {
    if (Math.abs(pts[i].x - pts[a].x) < (xmax - xmin) * 0.15) continue;
    if (pts[i].y < bestY) { bestY = pts[i].y; b = i; }
  }
  if (b < 0) return null;
  const arc = (i: number, j: number) => { const out: { x: number; y: number }[] = []; for (let k = i; ; k = (k + 1) % n) { out.push(pts[k]); if (k === j) break; } return out; };
  const A = arc(a, b), B = arc(b, a);
  return A.length <= B.length ? A : B;
}
/** Линия низа: короткая дуга между крайними боковыми точками нижней части детали. */
function hemArcOf(pts: { x: number; y: number }[]): { x: number; y: number }[] | null {
  if (!pts || pts.length < 8) return null;
  const ys = pts.map((q) => q.y), ymax = Math.max(...ys), ymin = Math.min(...ys);
  const cut = ymax - (ymax - ymin) * 0.35;
  let li = -1, ri = -1;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].y < cut) continue;
    if (li < 0 || pts[i].x < pts[li].x) li = i;
    if (ri < 0 || pts[i].x > pts[ri].x) ri = i;
  }
  if (li < 0 || ri < 0 || li === ri) return null;
  const n = pts.length;
  const arc = (i: number, j: number) => { const out: { x: number; y: number }[] = []; for (let k = i; ; k = (k + 1) % n) { out.push(pts[k]); if (k === j) break; } return out; };
  const A = arc(li, ri), B = arc(ri, li);
  return A.length <= B.length ? A : B;
}
/** Линия выреза/низа в её координатах: SVG для наложения и пропорции. */
function bandOf(pieces: { name: string; outline: { points: { x: number; y: number }[] } }[] | null | undefined, part: "top" | "bottom" = "top"): { svg: string; aspect: number } | null {
  const SKIP = /обтачк|планк|карман|подзор|facing|pocket|placket|воротн|collar|рукав|sleeve|пояс|waistband|манжет|cuff/i;
  const pc = (pieces || []).find((p) => /перед|front/i.test(p.name) && !SKIP.test(p.name));
  const line = pc ? (part === "top" ? neckArcOf(pc.outline.points) : hemArcOf(pc.outline.points)) : null;
  if (!line || line.length < 2) return null;
  const xs = line.map((q) => q.x), ys = line.map((q) => q.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
  const w = Math.max(0.5, x1 - x0), h = Math.max(0.5, y1 - y0);
  const d = line.map((q, i) => (i ? "L" : "M") + q.x.toFixed(1) + " " + q.y.toFixed(1)).join(" ");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="#2f6f4f" stroke-width="1.2" vector-effect="non-scaling-stroke"/></svg>`;
  return { svg, aspect: h / w };
}
/** Калибровка: контур горловины тащат мышью по рисунку, ширина — ползунком; сайт накладывает по этому прямоугольнику. */
function CalibEditor({ src, w, h, cal, band, title, part, below, onChange }: { src: string; w: number; h: number; cal?: CalibBox; band: { svg: string; aspect: number }; title: string; part: "top" | "bottom"; below?: boolean; onChange: (c: CalibBox) => void }) {
  const def = () => ({ x: Math.round(w * 0.22), y: Math.round(h * (part === "bottom" ? 0.68 : 0.02)), w: Math.round(w * 0.56), h: Math.round(w * 0.56 * band.aspect) });
  const box = cal ?? def();
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (part === "bottom" && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [part]);
  const url = useMemo(() => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(band.svg), [band.svg]);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const toBox = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * w, y: (e.clientY - r.top) / r.height * h };
  };
  // ширину меняем отдельно — высоту не трогаем (её подгоняют своим полем)
  const setW = (nw: number) => onChange({ ...box, w: Math.max(4, Math.round(nw)) });
  const [step, setStep] = useState(5);
  const nudge = (dx: number, dy: number) => onChange({ ...box, x: box.x + dx, y: box.y + dy });
  const controls = (
    <div style={{ display: "grid", gap: 4 }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11 }}>
        <span>ширина:</span>
        <button style={btn} onClick={() => setW(box.w - 1)} title="уже на 1 px">−</button>
        <input type="number" value={box.w} style={{ width: 64 }} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setW(v); }} />
        <button style={btn} onClick={() => setW(box.w + 1)} title="шире на 1 px">+</button>
        <span style={{ color: "#5a6b62" }}>{Math.round(box.w / w * 100)}%</span>
        <input type="range" min={10} max={400} value={Math.min(400, Math.round(box.w / w * 100))}
          onChange={(e) => setW(w * Number(e.target.value) / 100)} style={{ flex: 1, minWidth: 80 }} title="крупно: 10…400%" />
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11 }}>
        <span>высота:</span>
        <button style={btn} onClick={() => onChange({ ...box, h: Math.max(4, box.h - 1) })} title="ниже на 1 px">−</button>
        <input type="number" value={box.h} style={{ width: 64 }} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange({ ...box, h: Math.max(4, Math.round(v)) }); }} />
        <button style={btn} onClick={() => onChange({ ...box, h: box.h + 1 })} title="выше на 1 px">+</button>
        <span style={{ color: "#5a6b62" }}>сжать/растянуть по вертикали</span>
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11, flexWrap: "wrap" }}>
        <span>сдвиг:</span>
        <button style={btn} onClick={() => nudge(-step, 0)}>←</button>
        <button style={btn} onClick={() => nudge(step, 0)}>→</button>
        <button style={btn} onClick={() => nudge(0, -step)}>↑</button>
        <button style={btn} onClick={() => nudge(0, step)}>↓</button>
        <span style={{ color: "#5a6b62" }}>шаг</span>
        {[1, 5, 10].map((v) => (
          <button key={v} style={{ ...btn, fontWeight: step === v ? "bold" : "normal", background: step === v ? "#e3efe8" : undefined }} onClick={() => setStep(v)}>{v}</button>
        ))}
        <span style={{ color: "#5a6b62" }}>x</span>
        <input type="number" value={Math.round(box.x)} style={{ width: 56 }} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange({ ...box, x: Math.round(v) }); }} />
        <span style={{ color: "#5a6b62" }}>y</span>
        <input type="number" value={Math.round(box.y)} style={{ width: 56 }} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange({ ...box, y: Math.round(v) }); }} />
        <button style={btn} onClick={() => onChange(def())}>сбросить</button>
      </div>
    </div>
  );
  return (
    <div data-calib style={{ display: "grid", gap: 4, border: "1px solid #cfe0d6", borderRadius: 4, padding: 6 }}>
      <div style={{ fontSize: 11, color: "#2f6f4f" }}>Калибровка {title}: перетащи контур на рисунке; ширина/высота — кнопками −/+, сдвиг — стрелками.</div>
      {!below && controls}
      <div ref={scrollRef} style={{ maxWidth: 520, maxHeight: 420, overflow: "auto", border: "1px solid #e3ece7" }}>
        <div ref={ref} style={{ position: "relative", width: "100%", userSelect: "none" }}>
          <img src={src} alt="" draggable={false} style={{ width: "100%", display: "block" }} />
          <div style={{ position: "absolute", left: `${box.x / w * 100}%`, top: `${box.y / h * 100}%`, width: `${box.w / w * 100}%`, height: `${box.h / h * 100}%`, cursor: "grab", outline: "1px dashed #2f6f4f" }}
            onMouseDown={(e) => { e.preventDefault(); const q = toBox(e); drag.current = { dx: q.x - box.x, dy: q.y - box.y }; }}
            onMouseMove={(e) => { if (!drag.current) return; const q = toBox(e); onChange({ ...box, x: Math.round(q.x - drag.current.dx), y: Math.round(q.y - drag.current.dy) }); }}
            onMouseUp={() => { drag.current = null; }} onMouseLeave={() => { drag.current = null; }}>
            <img src={url} alt="" draggable={false} style={{ width: "100%", height: "100%", pointerEvents: "none" }} />
          </div>
        </div>
      </div>
      {below && controls}
    </div>
  );
}

const btn = { fontSize: 12, padding: "3px 8px", border: "1px solid #c7d6cd", borderRadius: 4, background: "#f4f7f5", cursor: "pointer" } as const;

/**
 * Панель «Рисунок для сайта». Основа: загрузить рисунок, для каждого вида элементов поставить две точки (для рукава — на правой пройме, левая получится зеркально), проверить наложение.
 * Элемент: загрузить рисунок и поставить две соответствующие точки; если от значения опции (длина рукава) рисунок меняется — загрузить рисунок на каждое значение.
 */
export default function SketchPanel(props: {
  isBase: boolean;
  sketch?: Sketch;
  onChange: (s: Sketch | undefined) => void;
  roles: { kind: string; title: string }[];     // для основы: какие виды элементов есть
  elementKind?: string;                         // для элемента: его вид
  candidates: SketchCandidate[];                // для основы: элементы, которые можно проверить
  options?: OptionDef[];                        // для элемента: его опции (из построения)
  /** Для основы: детали текущего варианта — из них собирается силуэт (кнопка «из чертежа»). */
  buildPieces?: () => GeomPiece[];
  /** Код алгоритма для имени файла в базе: images/<код>.png */
  saveName?: string;
  /** Предупреждение рядом с кнопкой сохранения (например, открыто встроенное построение, а не алгоритм). */
  saveWarning?: string;
  notify: (msg: string) => void;
}) {
  const { isBase, sketch: full, onChange: onChangeFull, roles, elementKind, candidates: candidatesFull, options = [], buildPieces, notify } = props;
  const [view, setView] = useState<"front" | "back">("front");
  // панель не схлопывается сама после «убрать рисунок» (раньше после этого пропадала и кнопка загрузки нового); раскрывается, когда рисунок появился
  const [open, setOpen] = useState(!!full);
  const hadSketch = useRef(!!full);
  if (!!full && !hadSketch.current) { hadSketch.current = true; if (!open) setOpen(true); }
  if (!full) hadSketch.current = false;
  // всё ниже работает с одним видом: «спереди» — сам рисунок, «сзади» — вложенный full.back
  const sketch: Sketch | undefined = view === "front" ? full : full?.back;
  const onChange = (s: Sketch | undefined) => {
    if (view === "front") onChangeFull(s ? { ...s, back: full?.back } : undefined);
    else onChangeFull(full ? { ...full, back: s } : undefined);
  };
  /** Взять рисунок из базы (images/<код>.png) — например, если коллега его обновил. */
  async function loadImageFromBase() {
    if (!props.saveName) return;
    const name = view === "back" ? props.saveName + "-back" : props.saveName;
    try {
      const r = await fetch("/__watch/image?name=" + encodeURIComponent(name));
      if (!r.ok) { notify("В базе нет рисунка для этого алгоритма."); return; }
      const blob = await r.blob();
      const src: string = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
      const d = await new Promise<{ w: number; h: number }>((res) => { const im = new Image(); im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => res({ w: 0, h: 0 }); im.src = src; });
      onChange({ ...(sketch ?? {}), src, w: d.w, h: d.h } as Sketch);
      notify("Рисунок загружен из базы.");
    } catch { notify("Не удалось загрузить рисунок из базы."); }
  }
  /** Положить PNG в базу алгоритмов: images/<имя>.png (ошибку показываем, только если silent=false). */
  async function postImage(name: string | undefined, src: string, silent = true) {
    if (!props.saveName || !name || !/^data:image\/png;base64,/i.test(src)) return;
    try {
      const r = await fetch("/__watch/image?name=" + encodeURIComponent(name), { method: "PUT", body: src });
      const j = await r.json().catch(() => ({}));
      if (j && j.ok) { if (!silent) notify(`Рисунок сохранён: ${j.file}. Перезапустите мастерскую (ярлык «Мастерская СтройКрой») — она сама отправит рисунок в базу.`); }
      else if (!silent) notify((j && j.error) || "Не удалось сохранить рисунок в базу.");
    } catch { if (!silent) notify("Не удалось сохранить рисунок: нет связи с мастерской."); }
  }
  async function saveImageToBase() {
    if (!sketch || !props.saveName) return;
    const name = view === "back" ? props.saveName + "-back" : props.saveName;
    if (!/^data:image\/png;base64,/i.test(sketch.src)) { notify("В базу можно сохранить только PNG."); return; }
    await postImage(name, sketch.src, false);
  }
  const candidates: SketchCandidate[] = candidatesFull.map((c) => ({ ...c, sketch: c.sketch ? (view === "front" ? c.sketch : c.sketch.back) : undefined }));
  const [previewIds, setPreviewIds] = useState<string[]>([]);
  const [previewVal, setPreviewVal] = useState<Record<string, string>>({});
  const [halfMode, setHalfMode] = useState<"auto" | "yes" | "no">("auto");
  const [neckMode, setNeckMode] = useState<"as" | "round">("round");
  const [geomBusy, setGeomBusy] = useState(false);
  const [geomNote, setGeomNote] = useState("");
  const [geomBad, setGeomBad] = useState(false);

  /** Силуэт из геометрии: детали переда и спинки текущего варианта → PNG 600×800 (точки привязки сохраняются). */
  async function buildFromGeometry() {
    if (!buildPieces || geomBusy) return;
    setGeomBusy(true); setGeomBad(false); setGeomNote("");
    try {
      const pieces = buildPieces();
      const mirror = halfMode === "auto" ? undefined : { front: halfMode === "yes", back: halfMode === "yes" };
      const neckline = neckMode === "round" ? { front: "round" as const, back: "as" as const } : "as";
      const sk = leko.garmentSketchSvg(pieces, { width: 600, height: 800, mirror, neckline });
      if (!sk.front) {
        setGeomBad(true);
        setGeomNote("В построении не нашлась деталь переда («Перед» / «Полочка»).");
        return;
      }
      if (full && !window.confirm("Поставить черновик вместо рисунка? Картинки по значениям опций будут потеряны; точки привязки (проймы, горловина) останутся — их надо будет проверить.")) return;
      const front = await svgToPngDataUrl(sk.front, 600, 800);
      const back = sk.back ? await svgToPngDataUrl(sk.back, 600, 800) : null;
      const next: Sketch = { src: front.src, w: front.w, h: front.h };
      if (full?.anchors) next.anchors = full.anchors;
      if (back) next.back = { ...(full?.back ?? {}), ...back };
      else if (full?.back) next.back = full.back;
      if (next.back) { delete next.back.variants; delete next.back.variantOption; delete next.back.variantValues; }
      onChangeFull(next);
      setGeomNote(`Черновик: ${sk.used.front ?? "перед"}${back ? " + " + (sk.used.back ?? "спинка") : " (спинка не найдена)"}.`
        + (full?.anchors || full?.back ? " Точки привязки остались прежние — проверьте." : ""));
    } catch (e) {
      setGeomBad(true);
      setGeomNote("Не получилось: " + ((e as Error).message || String(e)));
    } finally {
      setGeomBusy(false);
    }
  }


  /** Основа «вид изделия» (fashion flat): общий контур переда/спинки, узкая пройма, вытачки. */
  async function buildBase() {
    if (!buildPieces || geomBusy) return;
    setGeomBusy(true); setGeomBad(false); setGeomNote("");
    try {
      const pieces = buildPieces();
      const sk = leko.garmentFlatSvg(pieces, { width: 600, height: 800, widthFactor: 0.90 });
      if (!sk.front) {
        setGeomBad(true);
        setGeomNote("Не нашлась деталь переда — основу не из чего собрать.");
        return;
      }
      if (full && !window.confirm("Поставить основу вместо рисунка? Картинки по значениям опций будут потеряны; точки привязки (проймы, горловина) останутся — их надо будет проверить.")) return;
      const front = await svgToPngDataUrl(sk.front, 600, 800);
      const back = sk.back ? await svgToPngDataUrl(sk.back, 600, 800) : null;
      const next: Sketch = { src: front.src, w: front.w, h: front.h };
      if (full?.anchors) next.anchors = full.anchors;
      if (back) next.back = { ...(full?.back ?? {}), ...back };
      else if (full?.back) next.back = full.back;
      if (next.back) { delete next.back.variants; delete next.back.variantOption; delete next.back.variantValues; }
      onChangeFull(next);
      setGeomNote(`Основа: ${sk.used.front ?? "перед"}${back ? " + " + (sk.used.back ?? "спинка") : " (спинка не найдена)"}.`
        + (full?.anchors || full?.back ? " Точки привязки остались прежние — проверьте." : ""));
    } catch (e) {
      setGeomBad(true);
      setGeomNote("Не получилось: " + ((e as Error).message || String(e)));
    } finally {
      setGeomBusy(false);
    }
  }

  async function upload(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    try {
      const r = await sketchToDataUrl(f);
      onChange({ ...(sketch ?? {}), ...r, anchors: sketch?.anchors, points: sketch?.points });
      // сразу кладём в базу: Nastya/коллеге не нужно помнить про вторую кнопку
      void postImage(view === "back" ? props.saveName + "-back" : props.saveName, r.src, false);
    } catch (e) { notify(`Рисунок «${f.name}»: ${(e as Error).message}`); }
  }
  async function uploadVariant(key: string, files: FileList | null) {
    const f = files?.[0];
    if (!f || !sketch) return;
    try {
      const r = await sketchToDataUrl(f);
      const prev = sketch.variants?.[key];
      onChange({ ...sketch, variants: { ...(sketch.variants ?? {}), [key]: { ...r, points: prev?.points } } });
    } catch (e) { notify(`Рисунок «${f.name}»: ${(e as Error).message}`); }
  }
  /** Загрузка основы: перед/спина независимо от текущей вкладки. */
  async function uploadBase(which: "front" | "back", files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    try {
      const r = await sketchToDataUrl(f);
      if (which === "front") {
        const base = full ?? (r as Sketch);
        onChangeFull({ ...base, ...r, back: full?.back, anchors: full?.anchors, points: full?.points });
        void postImage(props.saveName, r.src, false);
      } else {
        if (!full) { notify("Сначала загрузите рисунок переда"); return; }
        const back = full.back ?? (r as Sketch);
        onChangeFull({ ...full, back: { ...back, ...r, anchors: full.back?.anchors, points: full.back?.points } });
        void postImage(props.saveName + "-back", r.src, false);
      }
      setView(which);
    } catch (e) { notify(`Рисунок «${f.name}»: ${(e as Error).message}`); }
  }
  const setVariantPoint = (key: string, idx: number, pt: SketchPt) => {
    if (!sketch) return;
    const v = sketch.variants?.[key];
    if (!v) return;
    const pts: (SketchPt | null)[] = [v.points?.[0] ?? null, v.points?.[1] ?? null]; pts[idx] = pt;
    onChange({ ...sketch, variants: { ...(sketch.variants ?? {}), [key]: { ...v, points: pts } } });
  };

  const band = isBase && buildPieces ? bandOf(buildPieces() as never, "top") : null;
  const bandBottom = isBase && buildPieces ? bandOf(buildPieces() as never, "bottom") : null;
  const baseItems = roles.flatMap((r) => baseNames(r.kind).map((n, i) => ({ key: `${r.kind}:${i}`, label: `${r.title}: ${n}`, pt: sketch?.anchors?.[r.kind]?.[i] ?? null })));
  const setBasePoint = (key: string, pt: SketchPt) => {
    if (!sketch) return;
    const [k, i] = key.split(":");
    const anchors = { ...(sketch.anchors ?? {}) };
    const n = baseNames(k).length;
    // старая запись из четырёх точек для рукава заменяется двумя (правая сторона)
    const old = anchors[k] && anchors[k]!.length === n ? anchors[k]! : [];
    const pts: (SketchPt | null)[] = Array.from({ length: n }, (_, j) => old[j] ?? null); pts[Number(i)] = pt;
    anchors[k] = pts;
    onChange({ ...sketch, anchors });
  };
  const elItems = elementNames(elementKind ?? "").map((n, i) => ({ key: `el:${i}`, label: n, pt: sketch?.points?.[i] ?? null }));
  const setElPoint = (key: string, pt: SketchPt) => {
    if (!sketch) return;
    const idx = Number(key.split(":")[1]);
    const pts = [sketch.points?.[0] ?? null, sketch.points?.[1] ?? null]; pts[idx] = pt;
    onChange({ ...sketch, points: pts });
  };

  const layers: ResolvedLayer[] = candidates.filter((c) => previewIds.includes(c.kind + ":" + c.id) && c.sketch)
    .map((c) => ({ kind: c.kind, sketch: resolveSketch(c.sketch!, previewVal[c.kind + ":" + c.id] ?? (c.sketch!.variants ? variantKeys(c.sketch!)[0] : undefined)) }));
  const withSketch = candidates.filter((c) => c.sketch);
  const opt = options.find((o) => o.name === sketch?.variantOption);
  const optValues = opt?.values?.map((v) => String(Array.isArray(v) ? v[0] : v));
  const keys = sketch && sketch.variantOption ? variantKeys(sketch, optValues) : [];

  return (
    <details data-panel="sketch" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} style={{ marginBottom: 8, border: "1px solid #c7d6cd", borderRadius: 4, padding: "4px 8px", background: "#f9fbfa" }}>
      <summary style={{ fontSize: 12, cursor: "pointer", fontWeight: "bold" }}>Технический рисунок для сайта{sketch ? "" : " (нет)"}</summary>
      <div style={{ fontSize: 11.5, marginTop: 6, display: "grid", gap: 6 }}>
        {full && (
          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
            {(["front", "back"] as const).map((v) => (
              <button key={v} data-sketch-view={v} onClick={() => setView(v)}
                style={{ fontSize: 12, padding: "2px 10px", border: "1px solid " + (view === v ? "#0b7a62" : "#c7d6cd"), background: view === v ? "#e3f3ee" : "#fff", borderRadius: 4, fontWeight: view === v ? "bold" : "normal" }}>
                {v === "front" ? "Спереди" : "Сзади"}{v === "back" && full.back ? " ✓" : ""}
              </button>
            ))}
            {view === "back" && <span style={{ color: "#5a6b62" }}>— отдельный рисунок со своими точками; можно не загружать</span>}
          </div>
        )}
        <div style={{ color: "#5a6b62" }}>
          {isBase
            ? "PNG с прозрачным фоном. Для каждого вида элементов поставьте точки, куда элемент «приклеится». Рукав: две точки на ПРАВОЙ пройме (верх и низ) — левая получится зеркально, относительно вертикали через середину рисунка."
            : "PNG с прозрачным фоном. Поставьте две точки, которые совпадут с точками на рисунке основы (в том же порядке). Рукав загружайте ПРАВЫЙ (уходит вправо-вниз), левый получится зеркально."}
        </div>
        {isBase && (
          <div data-panel="sketch-upload" style={{ border: "1px solid #2f6f4f", borderRadius: 4, padding: "6px 8px", background: "#f1f8f4", display: "grid", gap: 6 }}>
            <div style={{ fontWeight: "bold" }}>Загрузите свои рисунки основы</div>
            <div style={{ color: "#5a6b62" }}>
              Перед и спина отдельными PNG с прозрачным фоном, в одном масштабе. Точки привязки для рукавов/воротников — ниже, на этом же экране.
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <label style={{ display: "inline-block" }}>
                <span style={{ ...btn, fontWeight: "bold", borderColor: "#2f6f4f", background: "#fff" }}>＋ Перед (PNG)</span>
                <input data-sketch-base="upload-front" type="file" accept="image/png" style={{ display: "none" }} onChange={(e) => { void uploadBase("front", e.target.files); e.target.value = ""; }} />
              </label>
              <label style={{ display: "inline-block" }}>
                <span style={{ ...btn, fontWeight: "bold", borderColor: "#2f6f4f", background: "#fff" }}>＋ Спина (PNG)</span>
                <input data-sketch-base="upload-back" type="file" accept="image/png" style={{ display: "none" }} onChange={(e) => { void uploadBase("back", e.target.files); e.target.value = ""; }} />
              </label>
              <span style={{ color: "#5a6b62" }}>замена картинки сохранит уже поставленные точки</span>
            </div>
          </div>
        )}
        {isBase && buildPieces && (
          <details data-panel="sketch-geom" style={{ border: "1px solid #dfe8e2", borderRadius: 4, padding: "5px 7px", background: "#fff" }}>
            <summary style={{ cursor: "pointer", color: "#5a6b62", fontSize: 11.5 }}>Автогенератор основы (эксперимент) — можно не использовать</summary>
            <div style={{ display: "grid", gap: 5, marginTop: 5 }}>
              <div style={{ color: "#5a6b62" }}>
                Автоматический черновик по лекалам. Для сайта лучше загрузить свой рисунок выше — он сохранится как основа.
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <button data-sketch-base="build" disabled={geomBusy} onClick={() => void buildBase()} style={btn}>
                  {geomBusy ? "Собираю…" : "◨ Собрать основу (вид изделия)"}
                </button>
              </div>
              <details style={{ borderTop: "1px solid #dfe8e2", paddingTop: 4 }}>
                <summary style={{ cursor: "pointer", color: "#5a6b62", fontSize: 11.5 }}>Черновик из лекала (не основа)</summary>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
                  <button data-sketch-auto="build" disabled={geomBusy} onClick={() => void buildFromGeometry()} style={btn}>
                    {geomBusy ? "Собираю…" : "⟳ Собрать черновик из чертежа"}
                  </button>
                  <label style={{ color: "#5a6b62" }}>деталь:{" "}
                    <select data-sketch-auto="half" value={halfMode} onChange={(e) => setHalfMode(e.target.value as "auto" | "yes" | "no")}>
                      <option value="auto">определить сама</option>
                      <option value="yes">половина (развернуть)</option>
                      <option value="no">целая</option>
                    </select>
                  </label>
                  <label style={{ color: "#5a6b62" }}>горловина:{" "}
                    <select data-sketch-auto="neck" value={neckMode} onChange={(e) => setNeckMode(e.target.value as "as" | "round")}>
                      <option value="round">круглая</option>
                      <option value="as">как в чертеже</option>
                    </select>
                  </label>
                </div>
              </details>
              {geomNote && <div data-sketch-auto="note" style={{ color: geomBad ? "#b03a2e" : "#2f6f4f" }}>{geomNote}</div>}
            </div>
          </details>
        )}
        <label style={{ display: "inline-block" }}>
          <span style={btn}>{sketch ? "Заменить рисунок" : "＋ Загрузить рисунок"}</span>
          <input data-sketch="input" type="file" accept="image/png" style={{ display: "none" }} onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
        </label>
        {sketch && props.saveName && (
          <button data-sketch-save-base onClick={() => { void saveImageToBase(); }}
            style={{ ...btn, fontWeight: "bold", borderColor: "#2f6f4f", background: "#f1f8f4" }}
            title={"Сохранить PNG в базу алгоритмов: images/" + (view === "back" ? props.saveName + "-back" : props.saveName) + ".png — файл уйдёт в git вместе с алгоритмом"}>
            💾 Сохранить рисунок в базу
          </button>
        )}
        {props.saveName && (
          <span data-sketch-save-name style={{ fontSize: 10.5, color: "#5a6b62" }}>в базу: images/{view === "back" ? props.saveName + "-back" : props.saveName}.png</span>
        )}
        {props.saveWarning && (
          <div data-sketch-save-warn style={{ fontSize: 10.5, color: "#8a6d1f", background: "#fff8e6", border: "1px solid #e6d28a", borderRadius: 4, padding: "3px 6px" }}>{props.saveWarning}</div>
        )}
        {props.saveName && (
          <button data-sketch-load-base onClick={() => { void loadImageFromBase(); }}
            style={{ ...btn }}
            title={"Взять рисунок из базы: images/" + (view === "back" ? props.saveName + "-back" : props.saveName) + ".png — например, если коллега его обновил"}>
            ⬇ Загрузить из базы
          </button>
        )}
        {sketch && (
          <>
            <div style={{ color: "#5a6b62" }}>{sketch.w}×{sketch.h}, {dataUrlKb(sketch.src)} КБ. <button style={{ fontSize: 10 }} onClick={() => {
              const lost = view === "front" && full?.back ? "рисунок, все точки и вид сзади" : "рисунок и все его точки";
              if (window.confirm(`Убрать ${lost}? Вернуть их будет нельзя. Чтобы только поменять картинку, нажмите «Заменить рисунок» — точки сохранятся.`)) onChange(undefined);
            }}>убрать рисунок</button></div>
            {isBase
              ? <PointEditor src={sketch.src} w={sketch.w} h={sketch.h} items={baseItems} onSet={setBasePoint} />
              : <PointEditor src={sketch.src} w={sketch.w} h={sketch.h} items={elItems} onSet={setElPoint} />}
            {isBase && band && (
              <CalibEditor src={sketch.src} w={sketch.w} h={sketch.h} cal={sketch.calib} band={band} title="горловины" part="top"
                onChange={(c) => onChange({ ...sketch, calib: c })} />
            )}
            {isBase && bandBottom && (
              <CalibEditor src={sketch.src} w={sketch.w} h={sketch.h} cal={sketch.calibBottom} band={bandBottom} title="низа" part="bottom" below
                onChange={(c) => onChange({ ...sketch, calibBottom: c })} />
            )}
            {!isBase && (
              <label><input type="checkbox" checked={!!sketch.behind} onChange={(e) => onChange({ ...sketch, behind: e.target.checked })} /> рисовать под основой (например, капюшон сзади)</label>
            )}
            {options.length > 0 && (
              <div style={{ borderTop: "1px solid #dfe8e2", paddingTop: 6, display: "grid", gap: 6 }}>
                <label>Рисунок зависит от опции:{" "}
                  <select value={sketch.variantOption ?? ""} onChange={(e) => onChange({ ...sketch, variantOption: e.target.value || undefined })}>
                    <option value="">— не зависит —</option>
                    {options.map((o) => <option key={o.name} value={o.name}>{o.title} ({o.name})</option>)}
                  </select>
                </label>
                {isBase && (
                  <label>
                    <input type="checkbox" checked={sketch.variantMode === "overlay"} onChange={(e) => onChange({ ...sketch, variantMode: e.target.checked ? "overlay" : undefined })} />
                    {" "}накладывать поверх основы (горловина), а не заменять всю картинку
                  </label>
                )}
                {sketch.variantOption && (
                  <>
                    <div style={{ color: "#5a6b62" }}>
                      {isBase && sketch.variantMode === "overlay"
                        ? "Загрузите слой горловины для каждого значения: PNG 600×800, прозрачный, только область горловины (закрывает старую и рисует новую)."
                        : "Загрузите рисунок для каждого значения (рисунок выше — запасной, для значений без своего). На сайте покупатель выберет значение по этим же рисункам."}
                    </div>
                    {!optValues && (
                      <label>Значения через запятую:{" "}
                        <input value={sketch.variantValues ?? "1,2,3,4,5,6"} style={{ width: 120 }} onChange={(e) => onChange({ ...sketch, variantValues: e.target.value })} />
                      </label>
                    )}
                    {keys.map((k) => {
                      const v: SketchVariant | undefined = sketch.variants?.[k];
                      return (
                        <details key={k} data-variant={k} open={false} style={{ border: "1px solid #dfe8e2", borderRadius: 4, padding: "2px 6px" }}>
                          <summary style={{ cursor: "pointer" }}>{v ? "✓ " : ""}значение {k}{v && !isBase && !(v.points?.[0] && v.points?.[1]) ? " — поставьте две точки" : ""}</summary>
                          <div style={{ display: "grid", gap: 4, marginTop: 4 }}>
                            <label style={{ display: "inline-block" }}>
                              <span style={btn}>{v ? "Заменить рисунок" : "＋ Загрузить рисунок"}</span>
                              <input type="file" accept="image/png" style={{ display: "none" }} onChange={(e) => { void uploadVariant(k, e.target.files); e.target.value = ""; }} />
                            </label>
                            {v && (
                              <>
                                <div style={{ color: "#5a6b62" }}>{v.w}×{v.h}, {dataUrlKb(v.src)} КБ. <button style={{ fontSize: 10 }} onClick={() => { const vs = { ...(sketch.variants ?? {}) }; delete vs[k]; onChange({ ...sketch, variants: vs }); }}>убрать</button></div>
                                {!isBase && (
                                  <PointEditor src={v.src} w={v.w} h={v.h}
                                    items={elementNames(elementKind ?? "").map((n, i) => ({ key: `v${k}:${i}`, label: n, pt: v.points?.[i] ?? null }))}
                                    onSet={(key, pt) => setVariantPoint(k, Number(key.split(":")[1]), pt)} />
                                )}
                              </>
                            )}
                          </div>
                        </details>
                      );
                    })}
                  </>
                )}
              </div>
            )}
            {isBase && withSketch.length > 0 && (
              <div>
                <div style={{ color: "#5a6b62" }}>Проверка: какие элементы наложить</div>
                {withSketch.map((c) => {
                  const id = c.kind + ":" + c.id;
                  const ks = c.sketch!.variants ? variantKeys(c.sketch!) : [];
                  return (
                    <label key={id} style={{ display: "block" }}>
                      <input type="checkbox" checked={previewIds.includes(id)}
                        onChange={(e) => setPreviewIds((prev) => (e.target.checked ? [...prev, id] : prev.filter((x) => x !== id)))} /> {c.name}
                      {ks.length > 0 && (
                        <select style={{ marginLeft: 6 }} value={previewVal[id] ?? ks[0]} onChange={(e) => setPreviewVal((p) => ({ ...p, [id]: e.target.value }))}>
                          {ks.map((k) => <option key={k} value={k}>значение {k}</option>)}
                        </select>
                      )}
                    </label>
                  );
                })}
                <div style={{ maxWidth: 360, marginTop: 4 }}><SketchCompose base={sketch} layers={layers} /></div>
              </div>
            )}
          </>
        )}
      </div>
    </details>
  );
}







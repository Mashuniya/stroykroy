import { useMemo, useState } from "react";
import { assemblySvg, type AssemblyCopy } from "./gradingAssembly";
import { GRADING_POINTS, type GradingPoint } from "./gradingPoints";
import type { PointAnchorMarker } from "./gradingPointDeltas";

interface PointValue { dx: number; dy: number }
type Values = Record<string, PointValue>;
interface Props {
  copies: AssemblyCopy[];
  /** Базовые Δ, посчитанные относительно красной опорной точки детали. */
  baseValues?: Values;
  /** Текущие Δ с учётом правок пользователя. Без этого пропа редактор автономен. */
  values?: Values;
  /** Δ, реально лежащие сейчас в поле приращения findIncrements (для контроля). */
  appliedValues?: Values | null;
  /** Красные опорные точки деталей в координатах собранного изделия. */
  anchors?: PointAnchorMarker[];
  onChange?: (code: string, value: PointValue) => void;
  onReset?: (code: string) => void;
}

const GROUP_COLOR: Record<string, string> = {
  "Перед": "#1f5a89",
  "Спинка": "#2c6e63",
  "Юбка переда": "#3d7745",
  "Юбка спинки": "#3d7745",
  "Рукав": "#6a4e8a",
};

// Точность построения — 1 мм, поэтому все Δ показываем и правим с точностью 0,1 см.
const round1 = (v: number) => Math.round((v + Math.sign(v) * 1e-9) * 10) / 10;
const initialValues = (): Values => Object.fromEntries(GRADING_POINTS.map((p) => [p.code, { dx: round1(p.dx), dy: round1(p.dy) }]));
const fmt = (v: number) => (Math.abs(v) < 0.05 ? "0" : v.toFixed(1).replace(".", ","));
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Короткая стрелка от точки в координатах SVG; конец — точка + Δ·k. */
function arrowSvg(p: GradingPoint, v: PointValue, k: number, color: string, showLabel: boolean): string {
  const ex = p.x + v.dx * k, ey = p.y + v.dy * k;
  const len = Math.hypot(ex - p.x, ey - p.y);
  if (len < 0.04) return "";
  const ang = Math.atan2(v.dy, v.dx), h = Math.min(1.35, Math.max(0.65, len * 0.27));
  const bx = ex - h * Math.cos(ang), by = ey - h * Math.sin(ang);
  const half = h * 0.42;
  const ax1 = bx + half * Math.sin(ang), ay1 = by - half * Math.cos(ang);
  const ax2 = bx - half * Math.sin(ang), ay2 = by + half * Math.cos(ang);
  const label = showLabel ? `<text x="${(ex + 0.5).toFixed(2)}" y="${(ey - 0.55).toFixed(2)}" font-size="1.55" font-family="Arial, sans-serif" fill="${color}" stroke="#fff" stroke-width="0.22" paint-order="stroke">${fmt(v.dx)}; ${fmt(v.dy)}</text>` : "";
  return `<g data-gp-arrow="${xml(p.code)}"><line x1="${p.x}" y1="${p.y}" x2="${ex.toFixed(2)}" y2="${ey.toFixed(2)}" stroke="${color}" stroke-width="2.1" vector-effect="non-scaling-stroke"/><polygon points="${ex.toFixed(2)},${ey.toFixed(2)} ${ax1.toFixed(2)},${ay1.toFixed(2)} ${ax2.toFixed(2)},${ay2.toFixed(2)}" fill="${color}"/>${label}</g>`;
}

/**
 * Карта контрольных точек 50→52 на собранном 52-м изделии.
 * Щелчок по точке выбирает её; стрелка и поля ΔX/ΔY показывают приращение.
 * Стрелки увеличены для чтения; Y направлен вниз, как в системе листа.
 */
export default function GradingPointEditor({ copies, baseValues, values: valuesProp, appliedValues, anchors, onChange, onReset }: Props) {
  // Для карты показываем по одному экземпляру одинаковых пар: в лекалах деталь дана
  // одна (напр. ПЕРЕД 2 ДЕТ), зеркальная вторая — копия. Оставляем ту половину,
  // на которой стоят наши точки: перед — верхняя полочка, спинка/юбка спинки — половина 1.
  // Юбки и пояса чуть отодвигаем вниз — иначе точки талии топа, пояса и юбки
  // накладываются и нельзя надёжно попасть в нужную. Это только для чтения карты.
  const BELT_GAP = 6;
  const SKIRT_GAP = 12;
  const layoutCopies = useMemo(() => copies
    .filter((c) => {
      const l = c.label.toLowerCase();
      return !(l.includes("нижняя полочка") || l.includes("половина 2") || l.includes("полочка 2"));
    })
    .map((c) => {
      const l = c.label.toLowerCase();
      const dy = l.startsWith("юбка") ? SKIRT_GAP : l.includes("пояс") ? BELT_GAP : 0;
      return dy
        ? { ...c, paths: c.paths.map((p) => ({ ...p, points: p.points.map((q) => ({ ...q, y: q.y + dy })) })) }
        : c;
    }), [copies]);
  const shownPoints = useMemo(() => GRADING_POINTS.map((p) => p.group.startsWith("Юбка") ? { ...p, y: p.y + SKIRT_GAP } : p), []);
  const shownAnchors = useMemo(() => (anchors ?? []).map((a) => (
    a.kind === "LF" || a.kind === "LB" ? { ...a, y: a.y + SKIRT_GAP } : a
  )), [anchors]);
  const svg = useMemo(() => assemblySvg(layoutCopies), [layoutCopies]);
  const [localValues, setLocalValues] = useState<Values>(initialValues);
  const values = valuesProp ?? localValues;
  const baseline = useMemo<Values>(() => baseValues ?? initialValues(), [baseValues]);
  const [selected, setSelected] = useState<string | null>("Ю1");
  const [showAll, setShowAll] = useState(true);

  const vbMatch = svg.match(/viewBox="([^"]+)"/);
  const vb = vbMatch ? vbMatch[1].trim().split(/\s+/).map(Number) : [0, 0, 1, 1];
  const [, , vw] = vb;
  const arrowScale = Math.max(4, Math.min(7, vw / 30));
  // Маркеры заметно меньше; попадание обеспечивает прозрачный круг r=1.25.
  const r = Math.max(0.42, Math.min(0.62, vw / 270));
  const font = Math.max(1.0, Math.min(1.35, vw / 130));
  const p = GRADING_POINTS.find((x) => x.code === selected) ?? null;

  const marked = useMemo(() => {
    if (!svg) return "";
    const arrowCodes = new Set<string>(showAll ? shownPoints.map((x) => x.code) : selected ? [selected] : []);
    const arrows = shownPoints.filter((x) => arrowCodes.has(x.code))
      .map((x) => arrowSvg(x, values[x.code] ?? baseline[x.code] ?? { dx: x.dx, dy: x.dy }, arrowScale, GROUP_COLOR[x.group] ?? "#243747", x.code === selected)).join("");
    const dots = shownPoints.map((x) => {
      const on = x.code === selected;
      const col = GROUP_COLOR[x.group] ?? "#243747";
      // прозрачный круг — область попадания; видимый маркер стал меньше
      return `<g data-gp="${xml(x.code)}" style="cursor:pointer"><circle cx="${x.x}" cy="${x.y}" r="1.25" fill="transparent"/><circle cx="${x.x}" cy="${x.y}" r="${(r * (on ? 1.28 : 1)).toFixed(2)}" fill="#fff" stroke="${on ? "#111827" : col}" stroke-width="${on ? 2.2 : 1.2}"/><circle cx="${x.x}" cy="${x.y}" r="${(r * 0.4).toFixed(2)}" fill="${col}"/><text x="${(x.x + r * 1.15).toFixed(2)}" y="${(x.y - r * 0.85).toFixed(2)}" font-size="${font.toFixed(2)}" font-family="Arial, sans-serif" font-weight="${on ? "bold" : "normal"}" fill="${on ? "#111827" : col}" stroke="#fff" stroke-width="0.24" paint-order="stroke">${xml(x.code)}</text></g>`;
    }).join("");
    const ar = Math.max(r * 1.75, 0.8);
    // Красное кольцо — красная опорная точка сборки, начало отсчёта Δ.
    const anchorMarks = shownAnchors.map((a) => (
      `<g data-gp-anchor="${xml(a.kind)}" pointer-events="none"><title>Красная опорная точка сборки (${xml(a.label)}): нулевой отсчёт Δ</title><circle cx="${a.x.toFixed(2)}" cy="${a.y.toFixed(2)}" r="${ar.toFixed(2)}" fill="none" stroke="#d92121" stroke-width="2" vector-effect="non-scaling-stroke"/><circle cx="${a.x.toFixed(2)}" cy="${a.y.toFixed(2)}" r="${(r * 0.42).toFixed(2)}" fill="#d92121"/><text x="${(a.x + ar * 1.05).toFixed(2)}" y="${(a.y + ar * 1.55).toFixed(2)}" font-size="${(font * 0.86).toFixed(2)}" font-family="Arial, sans-serif" font-weight="bold" fill="#b71c1c" stroke="#fff" stroke-width="0.24" paint-order="stroke">опора</text></g>`
    )).join("");
    return svg.replace("</svg>", `${arrows}${dots}${anchorMarks}</svg>`);
  }, [svg, values, baseline, selected, showAll, arrowScale, r, font, shownPoints, shownAnchors]);

  const initial = p ? baseline[p.code] ?? { dx: round1(p.dx), dy: round1(p.dy) } : null;
  const val = p ? values[p.code] ?? initial : null;
  const changed = p && val && initial ? Math.abs(val.dx - initial.dx) > 1e-9 || Math.abs(val.dy - initial.dy) > 1e-9 : false;
  const anchorHere = p ? anchors?.find((a) => a.code === p.code) ?? null : null;
  const applied = p && appliedValues ? appliedValues[p.code] ?? null : null;
  const appliedMatches = !!(applied && val && Math.abs(applied.dx - val.dx) < 0.05 && Math.abs(applied.dy - val.dy) < 0.05);
  const editX = changed && val && initial ? round1(val.dx - initial.dx) : 0;
  const editY = changed && val && initial ? round1(val.dy - initial.dy) : 0;

  function setVal(which: "dx" | "dy", raw: string) {
    if (!p || anchorHere) return;
    const n = Number(raw.replace(",", "."));
    if (!Number.isFinite(n)) return;
    const next = { ...(val ?? initial ?? { dx: 0, dy: 0 }), [which]: round1(n) };
    if (onChange) onChange(p.code, next);
    else setLocalValues((prev) => ({ ...prev, [p.code]: next }));
  }

  function resetVal() {
    if (!p) return;
    if (onReset) onReset(p.code);
    if (!valuesProp) setLocalValues((prev) => ({ ...prev, [p.code]: initial ?? { dx: round1(p.dx), dy: round1(p.dy) } }));
  }

  function onClick(e: React.MouseEvent<HTMLDivElement>) {
    const el = (e.target as Element).closest?.("[data-gp]");
    const code = el?.getAttribute("data-gp");
    if (code) setSelected(code);
  }

  return (
    <div data-grading-point-editor>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", fontSize: 12, marginBottom: 6 }}>
        <label style={{ display: "inline-flex", gap: 5, alignItems: "center" }}>
          Точка:
          <select value={selected ?? ""} onChange={(e) => setSelected(e.target.value || null)} style={{ fontSize: 12, maxWidth: 380 }}>
            <option value="">— выберите точку —</option>
            {GRADING_POINTS.map((x) => <option key={x.code} value={x.code}>{x.code} — {x.name}</option>)}
          </select>
        </label>
        <label style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> показать все стрелки
        </label>
        <span style={{ color: "#5a6b62" }}>Красное кольцо — опорная точка сборки, начало Δ. Стрелки увеличены; ΔX — вправо +, ΔY — вниз +, см. Правка Δ пересчитывает приращение и контуры новых размеров.</span>
      </div>
      <div onClick={onClick} style={{ border: "1px solid #cfe0d5", borderRadius: 6, background: "#fff", overflow: "hidden", cursor: "default" }} dangerouslySetInnerHTML={{ __html: marked }} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 7, fontSize: 12, color: "#2c4051" }}>
        {p && val && (
          <>
            <span style={{ fontWeight: "bold", color: GROUP_COLOR[p.group] ?? "#243747" }}>{p.code} — {p.name}</span>
            <label>ΔX, см <input type="number" step={0.1} value={val.dx} disabled={!!anchorHere} title={anchorHere ? "Красная опорная точка сборки — Δ всегда 0,0" : undefined} onChange={(e) => setVal("dx", e.target.value)} style={{ width: 78, fontSize: 12 }} /></label>
            <label>ΔY, см <input type="number" step={0.1} value={val.dy} disabled={!!anchorHere} title={anchorHere ? "Красная опорная точка сборки — Δ всегда 0,0" : undefined} onChange={(e) => setVal("dy", e.target.value)} style={{ width: 78, fontSize: 12 }} /></label>
            <button type="button" onClick={resetVal} disabled={!!anchorHere} style={{ fontSize: 12 }}>сброс</button>
            {changed && <span style={{ color: "#8a2a1f" }}>значение изменено</span>}
            {changed && <span style={{ color: "#8a2a1f" }}>правка: ΔX {fmt(editX)}, ΔY {fmt(editY)}</span>}
            {applied && <span style={{ color: appliedMatches ? "#2f6f4f" : "#b45309", fontWeight: appliedMatches ? 600 : 400 }}>
              в findIncrements: ΔX = {fmt(applied.dx)}, ΔY = {fmt(applied.dy)} {appliedMatches ? "✓" : "— не совпадает с полем"}
            </span>}
            {anchorHere && <span style={{ color: "#b71c1c", fontWeight: 600 }}>красная опорная точка сборки — Δ зафиксировано 0,0, менять нельзя</span>}
            <span style={{ color: "#5a6b62" }}>точность 0,1 см (1 мм)</span>
          </>
        )}
        {!p && <span>нажмите на помеченную точку на чертеже</span>}
      </div>
      <div style={{ fontSize: 11.5, color: "#5a6b62", marginTop: 4 }}>
        Отмечены 29 точек, привязанных к собранному изделию 52. Δ — это переход 50→52 в координатах сборки
        (X вправо +, Y вниз +), округлённый до 0,1 см. Начало отсчёта у каждой детали — её красная опорная точка
        сборки (середина талии/спинки, нижний передний угол рукава Р4, центр шва обтачки): у опоры Δ = 0,0,
        а у П3, С4 и Р1 теперь обычные редактируемые Δ.
        Правка Δ здесь — не только картинка: эти значения подставляются в поле приращения findIncrements,
        поэтому «Найти приращение» и построенные новые размеры используют уже исправленные Δ.
        Правка двигает контрольную точку точно, а ближайшие вершины контура подтягиваются
        плавно (угол и направление соседних отрезков сохраняются), но другие контрольные точки не затрагиваются.
        Строка «в findIncrements» под точками показывает, какое Δ реально лежит в поле приращения после пересчёта;
        в таблице раздела 3 изменённые детали отмечаются столбцом «Правки Δ».
        Для этой карты пояс сдвинут вниз на 6 см от верха, а юбка — ещё ниже, на 12 см от исходного места:
        так пояс отделён и от топа, и от юбки. Парные зеркальные детали показаны по одной
        (по той половине, где стоят точки); отличающиеся детали — каждая.
      </div>
    </div>
  );
}

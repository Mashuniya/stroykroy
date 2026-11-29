import type { Point } from "./types.js";
import { isSegment, isArc, isPolyline } from "./types.js";
import { fitTextHeight, grainArrow, isPiece, pieceKeys, type Piece } from "./piece.js";

export interface RenderScriptOptions {
  scale?: number;
  showLabels?: boolean;
  width?: number;
  height?: number;
  padding?: number;
  /** Детали, записанные оператором writePiece (рисуются под остальными элементами). */
  pieces?: Piece[];
  /** Положение деталей на листе (только вид, на построение не влияет): ключ детали → смещение в см и поворот в ° (по часовой). */
  pieceTransforms?: Record<string, PieceTransform>;
  /** Ключ детали, которая сейчас "прилипла" к курсору — её точка-ручка рисуется крупнее. */
  activePiece?: string | null;
  /** Показывать точки построения (с подписями). "contour" — только основные точки на контуре деталей и на концах внутренних линий (висящие скрываются). По умолчанию да. */
  showPoints?: boolean | "contour";
  /** Подсветка участков чертежа (например, при правке прибавки): отрезки между точками, в координатах чертежа, и подпись. */
  highlights?: { segments: [Point, Point][]; label?: string };
  /** Показывать припуски на швы (пунктир вокруг деталей). По умолчанию да. Размер холста при этом не меняется. */
  showAllowance?: boolean;
  /** Фоновые лекала: сохранённый ранее чертёж, рисуется бледно под текущим в тех же координатах (видно, что изменилось). */
  ghost?: { pieces: Piece[]; transforms?: Record<string, PieceTransform> };
  /** Линейка: две точки (в координатах чертежа); рисуется отрезок с длиной и углом наклона. */
  ruler?: { a: Point; b?: Point };
  /** Подпись припуска у одного среза, например «припуск 1 см». Если не задана — подписи нет. */
  allowanceLabel?: string | null;
  /** Дополнительное поле вокруг чертежа, px — чтобы деталь можно было унести за пределы исходного чертежа. */
  margin?: number;
}

export interface PieceTransform { dx: number; dy: number; angle: number }

function isPoint(x: unknown): x is Point {
  return !!x && typeof x === "object" && typeof (x as Point).x === "number" && typeof (x as Point).y === "number" && !("p1" in (x as object));
}

function collectPoints(variables: Record<string, unknown>, pieces: Piece[] = []): Point[] {
  const allPts: Point[] = [];
  const collect = (v: unknown) => {
    if (isPiece(v)) { allPts.push(...v.outline.points); if (v.allowance) allPts.push(...v.allowance.points); }
    else if (isPoint(v)) allPts.push(v);
    else if (isSegment(v)) allPts.push(v.p1, v.p2);
    else if (isArc(v)) allPts.push(v.p1, v.p2, v.center);
    else if (isPolyline(v)) allPts.push(...v.points);
    else if (Array.isArray(v)) v.forEach(collect);
  };
  Object.values(variables).forEach(collect);
  pieces.forEach(collect);
  return allPts;
}

/**
 * Масштаб (px на см), которым renderScriptSvg нарисует variables по умолчанию
 * (вписывает всё в width×height с отступом padding). Вынесено отдельной
 * функцией, чтобы интерфейс (зум +/-) мог взять эту же "базовую" величину и
 * домножить на свой коэффициент увеличения, а не дублировать расчёт.
 */
export function autoFitScale(variables: Record<string, unknown>, opts: { width?: number; height?: number; padding?: number; pieces?: Piece[] } = {}): number {
  const width = opts.width ?? 1000;
  const height = opts.height ?? 800;
  const padding = opts.padding ?? 40;
  const allPts = collectPoints(variables, opts.pieces);
  if (allPts.length === 0) return 5;
  const minX = Math.min(...allPts.map((p) => p.x)), maxX = Math.max(...allPts.map((p) => p.x));
  const minY = Math.min(...allPts.map((p) => p.y)), maxY = Math.max(...allPts.map((p) => p.y));
  const spanX = Math.max(1, maxX - minX), spanY = Math.max(1, maxY - minY);
  return Math.min((width - 2 * padding) / spanX, (height - 2 * padding) / spanY, 10);
}

/** Рисует все точки/отрезки/дуги/ломаные, найденные среди переменных скрипта. Автоматически подбирает масштаб и центрирование. */
export function renderScriptSvg(variables: Record<string, unknown>, opts: RenderScriptOptions = {}): string {
  const baseW = opts.width ?? 1000;
  const baseH = opts.height ?? 800;
  const basePad = opts.padding ?? 40;
  const margin = opts.margin ?? 0;
  const showLabels = opts.showLabels ?? true;
  const showPoints = opts.showPoints ?? true;

  // Границы считаем по деталям уже с их поворотом/смещением: иначе повёрнутая деталь выходит
  // за viewBox и её срезает. Тот же поворот потом применяется к рисунку через transform.
  const allPts = collectPoints(variables, []);
  const addPlacedPoints = (list: Piece[], transforms?: Record<string, PieceTransform>) => {
    const ks = pieceKeys(list);
    list.forEach((pc, i) => {
      const xf = transforms?.[ks[i]];
      const at = (p: Point): Point => {
        if (!xf || (xf.dx === 0 && xf.dy === 0 && xf.angle === 0)) return p;
        const a = (xf.angle * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
        const dx = p.x - pc.center.x, dy = p.y - pc.center.y;
        return { x: pc.center.x + dx * cos - dy * sin + xf.dx, y: pc.center.y + dx * sin + dy * cos + xf.dy };
      };
      allPts.push(...pc.outline.points.map(at));
      if (pc.allowance) allPts.push(...pc.allowance.points.map(at));
      for (const ln of pc.inner) allPts.push(...ln.points.map(at));
      for (const nt of pc.notches) allPts.push(...nt.points.map(at));
      if (pc.grain) allPts.push(at(pc.grain.p1), at(pc.grain.p2));
    });
  };
  addPlacedPoints(opts.pieces ?? [], opts.pieceTransforms);
  addPlacedPoints(opts.ghost?.pieces ?? [], opts.ghost?.transforms);

  if (allPts.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${baseW}" height="${baseH}"><text x="20" y="30" font-family="sans-serif" font-size="13">Нет точек для отображения — объявите хотя бы одну переменную-точку.</text></svg>`;
  }

  const minX = Math.min(...allPts.map((p) => p.x)), maxX = Math.max(...allPts.map((p) => p.x));
  const minY = Math.min(...allPts.map((p) => p.y)), maxY = Math.max(...allPts.map((p) => p.y));
  const scale = opts.scale ?? autoFitScale(variables, { width: baseW, height: baseH, padding: basePad, pieces: opts.pieces });

  // Размер холста берём по реальному содержимому (при увеличении оно больше базового) + поле вокруг.
  const width = Math.max(baseW, 2 * basePad + (maxX - minX) * scale) + 2 * margin;
  const height = Math.max(baseH, 2 * basePad + (maxY - minY) * scale) + 2 * margin;
  const padding = basePad + margin;

  const toSvg = (p: Point): [number, number] => [padding + (p.x - minX) * scale, padding + (p.y - minY) * scale];

  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width.toFixed(0)}" height="${height.toFixed(0)}" viewBox="0 0 ${width.toFixed(0)} ${height.toFixed(0)}" data-minx="${minX}" data-miny="${minY}" data-scale="${scale}" data-pad="${padding}">`];

  const drawPoint = (p: Point, name: string) => {
    const [x, y] = toSvg(p);
    // прозрачный кружок побольше — чтобы было удобно попадать кликом, видимая точка поверх него
    parts.push(`<g data-var="${name}" class="sv-item" style="cursor:pointer">`);
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" fill="transparent"/>`);
    parts.push(`<circle class="sv-mark" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.2" fill="#2f6f4f"/>`);
    // имя@элемент — точка элемента комплекта (рукав, воротник…): подписываем без «@…»
    if (showLabels && showPoints === true) parts.push(`<text x="${(x + 5).toFixed(1)}" y="${(y - 4).toFixed(1)}" font-size="11" font-family="monospace" fill="#3a4a41">${name.split("@")[0]}</text>`);
    parts.push(`</g>`);
  };
  const drawSeg = (a: Point, b: Point, name: string) => {
    const [ax, ay] = toSvg(a), [bx, by] = toSvg(b);
    parts.push(`<g data-var="${name}" class="sv-item" style="cursor:pointer">`);
    parts.push(`<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="transparent" stroke-width="10" stroke-linecap="round"/>`);
    parts.push(`<line class="sv-mark" x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="#8d9a94" stroke-width="1.1"/>`);
    parts.push(`</g>`);
  };
  const drawArc = (startAngle: number, endAngle: number, radius: number, from: Point, to: Point, name: string) => {
    const [ax, ay] = toSvg(from), [bx, by] = toSvg(to);
    const r = radius * scale;
    const largeArc = Math.abs(endAngle - startAngle) > 180 ? 1 : 0;
    const sweep = endAngle > startAngle ? 1 : 0;
    const d = `M ${ax.toFixed(1)} ${ay.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 ${largeArc} ${sweep} ${bx.toFixed(1)} ${by.toFixed(1)}`;
    parts.push(`<g data-var="${name}" class="sv-item" style="cursor:pointer">`);
    parts.push(`<path d="${d}" fill="none" stroke="transparent" stroke-width="10" stroke-linecap="round"/>`);
    parts.push(`<path class="sv-mark" d="${d}" fill="none" stroke="#8d9a94" stroke-width="1.1"/>`);
    parts.push(`</g>`);
  };
  const drawPolyline = (pts: Point[], name: string) => {
    const d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${toSvg(p)[0].toFixed(1)} ${toSvg(p)[1].toFixed(1)}`).join(" ");
    parts.push(`<g data-var="${name}" class="sv-item" style="cursor:pointer">`);
    parts.push(`<path d="${d}" fill="none" stroke="transparent" stroke-width="10" stroke-linecap="round"/>`);
    parts.push(`<path class="sv-mark" d="${d}" fill="none" stroke="#8d9a94" stroke-width="1.1"/>`);
    parts.push(`</g>`);
  };

  // --- Фон: прежний чертёж бледно, под всем остальным ---
  if (opts.ghost && opts.ghost.pieces.length) {
    const gKeys = pieceKeys(opts.ghost.pieces);
    const gPath = (pts: Point[]) => pts.map((p, i) => `${i === 0 ? "M" : "L"} ${toSvg(p)[0].toFixed(1)} ${toSvg(p)[1].toFixed(1)}`).join(" ");
    parts.push(`<g class="sv-ghost" pointer-events="none">`);
    opts.ghost.pieces.forEach((pc, i) => {
      const xf = opts.ghost!.transforms?.[gKeys[i]];
      const [hx, hy] = toSvg(pc.center);
      const tr = xf && (xf.dx !== 0 || xf.dy !== 0 || xf.angle !== 0)
        ? ` transform="translate(${(xf.dx * scale).toFixed(2)} ${(xf.dy * scale).toFixed(2)}) rotate(${xf.angle.toFixed(3)} ${hx.toFixed(2)} ${hy.toFixed(2)})"` : "";
      parts.push(`<g${tr} fill="none" stroke="#9aa8a0" opacity="0.7">`);
      if (pc.allowance && opts.showAllowance !== false) parts.push(`<path d="${gPath(pc.allowance.points)}" stroke-width="1" stroke-dasharray="5 3" opacity="0.6"/>`);
      for (const ln of pc.inner) parts.push(`<path d="${gPath(ln.points)}" stroke-width="0.8" opacity="0.7"/>`);
      parts.push(`<path d="${gPath(pc.outline.points)}" stroke-width="2.4"/>`);
      parts.push(`</g>`);
    });
    parts.push(`</g>`);
  }

  // --- Детали (writePiece): рисуются первыми, чтобы точки и линии конструкции оставались кликабельными сверху ---
  const LEKO_COLORS: Record<number, string> = {
    1: "#1a3a8a", 2: "#1e8a3c", 3: "#1a8a9a", 4: "#b32020", 5: "#7a2a9a", 6: "#7a4a1a", 7: "#9a9a9a", 8: "#555555",
    9: "#2a5aff", 10: "#22b34a", 11: "#00a8c8", 12: "#e0301e", 13: "#b03ad0", 14: "#d8a800", 15: "#222222",
  };
  const pathOf = (pts: Point[]) => pts.map((p, i) => `${i === 0 ? "M" : "L"} ${toSvg(p)[0].toFixed(1)} ${toSvg(p)[1].toFixed(1)}`).join(" ");
  const pieceList: Piece[] = [...(opts.pieces ?? [])];
  for (const v of Object.values(variables)) if (isPiece(v) && !pieceList.includes(v)) pieceList.push(v);
  const keys = pieceKeys(pieceList);
  // Припуск на шов — контрастный пунктир без прозрачности: его должно быть видно издалека
  const ALLOWANCE_COLOR = "#c2410c";
  const allowanceLabelAt: { x: number; y: number }[] = [];
  const drawPiece = (pc: Piece, index: number) => {
    const varName = Object.entries(variables).find(([, v]) => v === pc)?.[0];
    const name = varName ?? pc.name.replace(/[^\wА-Яа-яЁё]/g, "_");
    const col = LEKO_COLORS[pc.color] ?? "#1a3a8a";
    const xf = opts.pieceTransforms?.[keys[index]];
    const [hx, hy] = toSvg(pc.center);
    const tr = xf && (xf.dx !== 0 || xf.dy !== 0 || xf.angle !== 0)
      ? ` transform="translate(${(xf.dx * scale).toFixed(2)} ${(xf.dy * scale).toFixed(2)}) rotate(${xf.angle.toFixed(3)} ${hx.toFixed(2)} ${hy.toFixed(2)})"` : "";
    parts.push(`<g data-var="${name}" class="sv-item sv-piece"${tr} style="cursor:pointer">`);
    if (pc.allowance && opts.showAllowance !== false) {
      // белая подложка: пунктир читается и поверх цветных линий детали, и на светлом фоне
      parts.push(`<path d="${pathOf(pc.allowance.points)}" fill="none" stroke="#ffffff" stroke-width="3.6" stroke-dasharray="6 4" stroke-linecap="round" pointer-events="none"/>`);
      parts.push(`<path d="${pathOf(pc.allowance.points)}" fill="none" stroke="${ALLOWANCE_COLOR}" stroke-width="1.8" stroke-dasharray="6 4" stroke-linecap="round" pointer-events="none"/>`);
      // подпись ставим у самого длинного среза одного из припусков, снаружи контура
      if (opts.allowanceLabel && !allowanceLabelAt.length) {
        const pts = pc.allowance.points;
        let bi = 0, bl = -1;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          const l = Math.hypot(b.x - a.x, b.y - a.y);
          if (l > bl) { bl = l; bi = i; }
        }
        if (bl > 0.5) {
          const a = pts[bi], b = pts[(bi + 1) % pts.length];
          const [mx, my] = toSvg({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
          const nx = mx - hx, ny = my - hy, nl = Math.hypot(nx, ny) || 1;
          let px = mx + (nx / nl) * 20, py = my + (ny / nl) * 20;
          // у верхнего среза подпись снаружи ушла бы за холст — ставим её внутрь, к тому же срезу
          if (px < 28 || px > width - 28 || py < 28 || py > height - 28) {
            px = mx - (nx / nl) * 20;
            py = my - (ny / nl) * 20;
          }
          if (xf) {
            const ang = (xf.angle * Math.PI) / 180, cos = Math.cos(ang), sin = Math.sin(ang);
            const dx = px - hx, dy = py - hy;
            allowanceLabelAt.push({ x: hx + dx * cos - dy * sin + xf.dx * scale, y: hy + dx * sin + dy * cos + xf.dy * scale });
          } else allowanceLabelAt.push({ x: px, y: py });
        }
      }
    }
    for (const ln of pc.inner) parts.push(`<path d="${pathOf(ln.points)}" fill="none" stroke="${col}" stroke-width="1" pointer-events="none"/>`);
    for (const ip of pc.innerPoints) { const [x, y] = toSvg(ip); parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.6" fill="${col}" pointer-events="none"/>`); }
    for (const nt of pc.notches) parts.push(`<path d="${pathOf(nt.points)}" fill="none" stroke="${col}" stroke-width="1.8" pointer-events="none"/>`);
    if (pc.grain) for (const g of [[pc.grain.p1, pc.grain.p2], grainArrow(pc.grain.p1, pc.grain.p2)]) parts.push(`<path d="${pathOf(g)}" fill="none" stroke="${col}" stroke-width="1.2" pointer-events="none"/>`);
    parts.push(`<path d="${pathOf(pc.outline.points)}" fill="none" stroke="transparent" stroke-width="10" stroke-linecap="round" pointer-events="stroke"/>`);
    parts.push(`<path class="sv-mark" d="${pathOf(pc.outline.points)}" fill="none" stroke="${col}" stroke-width="2.8" pointer-events="stroke"/>`);
    // надписи внутри детали (нарисовать_текст): текст начинается от точки, как в Leko; высота букв в см → пиксели, поворот вокруг точки
    for (const tx of pc.texts) {
      const [tx0, ty0] = toSvg(tx.point);
      const fs = Math.max(6, Math.min(40, fitTextHeight(pc.outline.points, tx.point, tx.angle, tx.text.length, tx.height) * scale * 1.1));
      parts.push(`<text x="${tx0.toFixed(1)}" y="${ty0.toFixed(1)}" font-size="${fs.toFixed(1)}" font-family="sans-serif" fill="${col}" opacity="0.8" transform="rotate(${tx.angle.toFixed(1)} ${tx0.toFixed(1)} ${ty0.toFixed(1)})" pointer-events="none">${tx.text.replace(/[<>&]/g, "")}</text>`);
    }
    // подпись — чуть ниже центра, чтобы не лежала под крупной точкой-ручкой
    parts.push(`<text x="${hx.toFixed(1)}" y="${(hy + 26).toFixed(1)}" font-size="13" font-family="sans-serif" font-weight="bold" fill="${col}" text-anchor="middle" opacity="0.6" pointer-events="none">${index + 1}. ${pc.name.replace(/[<>&]/g, "")}</text>`);
    // крупная точка в центре: кликнуть — деталь "прилипает" к курсору, стрелки ←/→ поворачивают
    const active = opts.activePiece === keys[index];
    // ручка рисуется ПОСЛЕДНЕЙ (поверх точек и линий), иначе чертёж перехватывает клик и деталь не взять
    handles.push(`<g${tr}><g class="sv-handle" data-piece-index="${index}" style="cursor:${active ? "grabbing" : "grab"}">`
      + `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${active ? 17 : 14}" fill="${col}" opacity="0.22"/>`
      + `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${active ? 8.5 : 7}" fill="${col}" stroke="#fff" stroke-width="2"/>`
      + `</g></g>`);
    parts.push(`</g>`);
  };
  const handles: string[] = [];

  // «основные» точки: лежат на контуре детали или на конце её внутренней линии
  const mainPts: Point[] = [];
  for (const pc of pieceList) {
    mainPts.push(...pc.outline.points);
    for (const ln of pc.inner) if (ln.points.length) mainPts.push(ln.points[0], ln.points[ln.points.length - 1]);
  }
  const isMainPoint = (p: Point) => mainPts.some((q) => Math.abs(q.x - p.x) < 0.02 && Math.abs(q.y - p.y) < 0.02);

  // Порядок слоёв: серый чертёж → детали (цветной контур) → точки → ручки деталей
  const userView = showPoints === "contour" && pieceList.length > 0; // вид пользователя: линий построения нет — только детали и точки на контуре
  for (const [name, v] of Object.entries(variables)) {
    if (isPiece(v) || isPoint(v) || userView) continue;
    if (isSegment(v)) drawSeg(v.p1, v.p2, name);
    else if (isArc(v)) drawArc(v.startAngle, v.endAngle, v.radius, v.p1, v.p2, name);
    else if (isPolyline(v)) drawPolyline(v.points, name);
  }
  pieceList.forEach((pc, i) => drawPiece(pc, i));
  // подпись припуска — поверх деталей, но под точками и ручками, с белой обводкой для читаемости
  const labelAt = allowanceLabelAt[0];
  if (opts.allowanceLabel && labelAt) {
    const t = opts.allowanceLabel.replace(/[<>&]/g, "");
    // не даём подписи уйти за край холста: у нижнего среза она иначе обрезается
    const estW = 6.8 * t.length;
    const lx = Math.min(Math.max(4, labelAt.x), Math.max(4, width - estW - 4));
    const ly = Math.min(Math.max(14, labelAt.y), Math.max(14, height - 8));
    parts.push(`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-size="12.5" font-family="sans-serif" font-weight="bold" fill="${ALLOWANCE_COLOR}" stroke="#fff" stroke-width="3.5" paint-order="stroke" pointer-events="none">${t}</text>`);
  }
  for (const [name, v] of Object.entries(variables)) {
    if (isPoint(v) && (showPoints === true || (showPoints === "contour" && isMainPoint(v)))) drawPoint(v, name);
  }
  parts.push(...handles);

  // подсветка участка поверх всего, мышь не перехватывает
  if (opts.highlights && opts.highlights.segments.length > 0) {
    parts.push(`<g class="sv-highlight" pointer-events="none">`);
    for (const [a, b] of opts.highlights.segments) {
      const [x1, y1] = toSvg(a), [x2, y2] = toSvg(b);
      parts.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#ff8a00" stroke-width="9" stroke-linecap="round" opacity="0.55"/>`);
      parts.push(`<circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="5" fill="#ff8a00" stroke="#fff" stroke-width="1.5"/><circle cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="5" fill="#ff8a00" stroke="#fff" stroke-width="1.5"/>`);
    }
    if (opts.highlights.label) {
      const [a, b] = opts.highlights.segments[0];
      const [mx, my] = toSvg({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const t = opts.highlights.label.replace(/[<>&]/g, "");
      parts.push(`<text x="${(mx + 10).toFixed(1)}" y="${(my - 8).toFixed(1)}" font-size="12" font-family="sans-serif" font-weight="bold" fill="#b45500" stroke="#fff" stroke-width="3" paint-order="stroke">${t}</text>`);
    }
    parts.push(`</g>`);
  }

  // линейка: отрезок между двумя точками, длина и угол наклона (угол — как в построении: от оси x, y вниз)
  if (opts.ruler) {
    const { a, b } = opts.ruler;
    const [ax, ay] = toSvg(a);
    parts.push(`<g class="sv-ruler" pointer-events="none">`);
    if (b) {
      const [bx, by] = toSvg(b);
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      let ang = (Math.atan2(dy, dx) * 180) / Math.PI; if (ang < 0) ang += 360;
      const f = (v: number) => (Math.round(v * 100) / 100).toString().replace(".", ",");
      parts.push(`<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="#e8590c" stroke-width="1.8" stroke-dasharray="6 3"/>`);
      const lx = (ax + bx) / 2, ly = (ay + by) / 2;
      parts.push(`<text x="${(lx + 10).toFixed(1)}" y="${(ly - 8).toFixed(1)}" font-size="13" font-family="sans-serif" font-weight="bold" fill="#c2410c" stroke="#fff" stroke-width="3.5" paint-order="stroke">${f(len)} см · ∠ ${f(ang)}°</text>`);
      parts.push(`<text x="${(lx + 10).toFixed(1)}" y="${(ly + 8).toFixed(1)}" font-size="11" font-family="sans-serif" fill="#7c2d12" stroke="#fff" stroke-width="3" paint-order="stroke">Δx ${f(dx)} · Δy ${f(dy)}</text>`);
      parts.push(`<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="4.5" fill="#e8590c" stroke="#fff" stroke-width="1.5"/>`);
    }
    parts.push(`<circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="4.5" fill="#e8590c" stroke="#fff" stroke-width="1.5"/>`);
    parts.push(`</g>`);
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}

export interface GradingSet { label: string; color: string; pieces: Piece[] }
export const GRADING_COLORS = ["#d62728", "#1f77b4", "#2ca02c", "#9467bd", "#ff7f0e", "#17becf", "#8c564b", "#e377c2", "#7f7f7f", "#bcbd22"];

/** Градация: контуры деталей нескольких размеров в одной системе координат (точка отсчёта общая), каждый размер своим цветом.
 * Рисуются контуры, внутренние линии (тонко) и припуски (пунктир); точек и подписей нет. */
export function renderGradingSvg(sets: GradingSet[], opts: { scale?: number; showAllowance?: boolean; margin?: number; width?: number; height?: number; padding?: number } = {}): string {
  const baseW = opts.width ?? 1000, baseH = opts.height ?? 800, basePad = opts.padding ?? 40, margin = opts.margin ?? 0;
  const all = sets.flatMap((s) => s.pieces);
  const pts = collectPoints({}, all);
  if (pts.length === 0) return `<svg xmlns="http://www.w3.org/2000/svg" width="${baseW}" height="${baseH}"><text x="20" y="30" font-family="sans-serif" font-size="13">Нет деталей для показа.</text></svg>`;
  const minX = Math.min(...pts.map((p) => p.x)), maxX = Math.max(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y)), maxY = Math.max(...pts.map((p) => p.y));
  const scale = opts.scale ?? autoFitScale({}, { width: baseW, height: baseH, padding: basePad, pieces: all });
  const width = Math.max(baseW, 2 * basePad + (maxX - minX) * scale) + 2 * margin;
  const legendH = sets.length * 16 + 12; // подписи размеров — над чертежом, не на нём
  const height = Math.max(baseH, 2 * basePad + (maxY - minY) * scale) + 2 * margin + legendH;
  const pad = basePad + margin;
  const top = pad + legendH;
  const path = (ps: Point[]) => ps.map((p, i) => `${i === 0 ? "M" : "L"} ${(pad + (p.x - minX) * scale).toFixed(1)} ${(top + (p.y - minY) * scale).toFixed(1)}`).join(" ");
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width.toFixed(0)}" height="${height.toFixed(0)}" viewBox="0 0 ${width.toFixed(0)} ${height.toFixed(0)}">`];
  for (const s of sets) {
    out.push(`<g data-grading="${s.label}" fill="none" stroke="${s.color}" pointer-events="none">`);
    for (const pc of s.pieces) {
      out.push(`<path d="${path(pc.outline.points)}" stroke-width="1.4"/>`);
      for (const l of pc.inner) out.push(`<path d="${path(l.points)}" stroke-width="0.6" opacity="0.55"/>`);
      if (pc.allowance && opts.showAllowance !== false) out.push(`<path d="${path(pc.allowance.points)}" stroke-width="0.9" stroke-dasharray="5 3" opacity="0.6"/>`);
    }
    out.push(`</g>`);
  }
  sets.forEach((s, i) => {
    const y = basePad + margin + 4 + i * 16;
    out.push(`<line x1="${pad}" y1="${y}" x2="${pad + 22}" y2="${y}" stroke="${s.color}" stroke-width="2.5"/><text x="${pad + 28}" y="${y + 4}" font-size="12" font-family="sans-serif" fill="#222">${s.label}</text>`);
  });
  out.push(`</svg>`);
  return out.join("");
}

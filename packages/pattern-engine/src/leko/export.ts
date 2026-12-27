import type { Point } from "./types.js";
import type { Piece } from "./piece.js";
import { fitTextHeight, grainArrow, pieceKeys, insidePoly } from "./piece.js";
import type { PieceTransform } from "./render-script-svg.js";
import { parseTtf, type TtfFont } from "./ttf.js";

/**
 * Выгрузка деталей: DXF и PDF. Координаты везде в сантиметрах. Деталь выгружается так, как лежит
 * на листе в студии (смещение и поворот, которые вы задали мышью и стрелками), с припуском или без.
 */

export interface ExportOptions {
  /** Выгружать припуски на швы. По умолчанию да. */
  allowance?: boolean;
  /** Зазор между деталями при автоматической раскладке, см (по умолчанию 2). */
  gap?: number;
  /** При автораскладке разрешить поворот на 90° для компактного размещения. */
  rotate?: boolean;
  /** Положение деталей на листе (ключ детали → смещение в см и поворот в °). */
  transforms?: Record<string, PieceTransform>;
  /**
   * Разложить детали без наложений. По умолчанию да: если на листе детали накладываются друг на друга
   * (как в построении, где спинка и перед стыкуются по боковому шву), в файле они разложены в ряд с зазором.
   * Если вы сами расставили их без наложений, ваше положение сохраняется.
   */
  separate?: boolean;
  /** «cad» — обычный DXF (слои: контур, припуск, внутренние линии, надсечки…); «clo» — упрощённый для CLO3D и других 3D-программ. */
  target?: "cad" | "clo" | "aama";
  /**
   * Ширина рулона плоттера, см (только PLT). Детали раскладываются колонками так, чтобы весь чертёж помещался в эту ширину
   * (поперёк рулона — ось Y плоттера), длина рулона не ограничена; слишком широкую деталь поворачивают на 90°.
   */
  plotterWidth?: number;
  /** Длина листа, см (PDF рулон и PLT; например 300): чертёж длиннее режется на листы такой длины. Не задана — длина по чертежу. */
  plotterLength?: number;
  /** Рисовать линию шва (контур детали без припуска) при выгрузке с припуском. false — только внешний контур реза (PDF, PLT). По умолчанию true. */
  seamLine?: boolean;
  /** Чёрно-белая печать PDF: все детали одним чёрным цветом (для принтеров и плоттеров без цвета). По умолчанию — цвета деталей. */
  mono?: boolean;
  /** На лекалах только номер детали и долевая: без названия, количества, надписей (кроме подписи долевой) и меток на контуре; высечки и внутренние линии остаются. По умолчанию — полная маркировка. */
  numberOnly?: boolean;
  /** Размер изделия (например 152-72-66): подписывается на каждой детали, чтобы вырезанные лекала не перепутались. */
  size?: string;
  /** Заголовок — печатается в углу PDF (латиницей: русские буквы транслитерируются). */
  title?: string;
  /** Крупный бледный знак на каждом листе PDF (например «StroyKroy · заказ 125»; русские буквы транслитерируются). */
  stamp?: string;
  /**
   * Шрифт для русских надписей в PDF (TrueType). Без него надписи транслитерируются латиницей.
   * deflate — сжатие (например zlib.deflateSync из Node); без него шрифт вшивается без сжатия.
   */
  font?: PdfFontData;
}

export interface PdfFontData { regular: Uint8Array; bold?: Uint8Array; deflate?: (b: Uint8Array) => Uint8Array }

interface Placed {
  name: string;
  /** Подпись на лекале: номер детали (по порядку записи) и название. */
  label: string;
  /** Высота подписи в DXF, см: на мелкой детали меньше обычной, чтобы подпись поместилась внутри. */
  labelH: number;
  /** Строки под названием: количество, тип ткани, размер. В режиме «только № и долевая» — только размер. */
  marks: string[];
  color: number;
  center: Point;
  outline: Point[];
  allowance: Point[] | null;
  inner: Point[][];
  innerPoints: Point[];
  notches: Point[][];
  grain: [Point, Point] | null;
  count?: number;
  texts: { text: string; point: Point; height: number; angle: number }[];
}

const EPS = 1e-9;
const LABEL_H = 1.2; // см: обычная высота подписи детали в DXF

/** На сколько градусов повернуть деталь, чтобы долевая встала вертикально (ближайший поворот, не больше 90°). Без долевой — 0. */
export function grainTurn(pc: Piece): number {
  if (!pc.grain) return 0;
  const a = (Math.atan2(pc.grain.p2.y - pc.grain.p1.y, pc.grain.p2.x - pc.grain.p1.x) * 180) / Math.PI;
  let turn = 90 - a;
  while (turn > 90) turn -= 180;
  while (turn <= -90) turn += 180;
  return Math.abs(turn) < 0.01 ? 0 : turn;
}
/** Поворот детали в файле: заданный вручную (мышью, раскладкой) или, если его нет, по долевой. */
const angleOf = (pc: Piece, xf: PieceTransform | undefined) => (xf?.angle ? xf.angle : grainTurn(pc));

/** Применяет положение детали на листе: поворот вокруг её центра (по часовой на экране) и сдвиг. */
function placeWith(pieces: Piece[], opts: ExportOptions, transforms: Record<string, PieceTransform> | undefined): Placed[] {
  if (pieces.length === 0) throw new Error("Нет деталей для выгрузки — запишите деталь оператором writePiece.");
  const keys = pieceKeys(pieces);
  return pieces.map((pc, i) => {
    const given = transforms?.[keys[i]] ?? { dx: 0, dy: 0, angle: 0 };
    const xf = { ...given, angle: angleOf(pc, given) };
    const r = (xf.angle * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
    const map = (p: Point): Point => {
      const x = p.x - pc.center.x, y = p.y - pc.center.y;
      return { x: pc.center.x + x * cos - y * sin + xf.dx, y: pc.center.y + x * sin + y * cos + xf.dy };
    };
    const label = opts.numberOnly ? String(i + 1) : pc.labelExact ? pc.name : `${i + 1}. ${pc.name}`;
    const outline = pc.outline.points.map(map);
    return {
      name: opts.numberOnly ? String(i + 1) : pc.name,
      label,
      labelH: fitTextHeight(outline, map(pc.center), 0, label.length, LABEL_H, true),
      marks: opts.numberOnly ? (opts.size ? [opts.size] : []) : pieceMarks(pc, opts.size),
      count: pc.count,
      color: pc.color,
      center: map(pc.center),
      outline,
      allowance: opts.allowance === false || !pc.allowance ? null : pc.allowance.points.map(map),
      // без линии шва и в режиме «только № и долевая» метки-надсечки на контуре не печатаем — остаются высечки на припуске; остальные внутренние линии остаются
      inner: pc.inner.filter((_, k) => !((opts.seamLine === false || opts.numberOnly) && pc.allowance && opts.allowance !== false && pc.contourMarks?.includes(k))).map((l) => l.points.map(map)),
      innerPoints: pc.innerPoints.map(map),
      notches: pc.notches.map((n) => n.points.map(map)),
      grain: pc.grain ? [map(pc.grain.p1), map(pc.grain.p2)] : null,
      texts: pc.texts.filter((t) => !opts.numberOnly || /долев/i.test(t.text)).map((t) => ({ text: t.text, point: map(t.point), height: fitTextHeight(outline, map(t.point), t.angle + xf.angle, t.text.length, t.height), angle: t.angle + xf.angle })),
    };
  });
}

// ---------------------------------------------------------------- геометрия для раскладки и проверок

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const stripClose = (pts: Point[]): Point[] => (pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-9 ? pts.slice(0, -1) : pts);
const cutPolygon = (p: Placed): Point[] => stripClose(p.allowance ?? p.outline);

function pointInPoly(pt: Point, poly: Point[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function ptSegDist(p: Point, a: Point, b: Point): number {
  const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2));
  return dist(p, { x: a.x + t * ex, y: a.y + t * ey });
}
function segsCross(p1: Point, p2: Point, p3: Point, p4: Point): boolean {
  const o = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = o(p3, p4, p1), d2 = o(p3, p4, p2), d3 = o(p1, p2, p3), d4 = o(p1, p2, p4);
  return d1 * d2 < -1e-12 && d3 * d4 < -1e-12;
}
/** Наименьшее расстояние между двумя отрезками (0, если пересекаются). */
function segSegDist(a: Point, b: Point, c: Point, d: Point): number {
  if (segsCross(a, b, c, d)) return 0;
  return Math.min(ptSegDist(a, c, d), ptSegDist(b, c, d), ptSegDist(c, a, b), ptSegDist(d, a, b));
}
/** Расстояние между двумя многоугольниками: 0, если пересекаются или один лежит внутри другого. */
function polyDistance(A: Point[], B: Point[]): number {
  if (pointInPoly(A[0], B) || pointInPoly(B[0], A)) return 0;
  let m = Infinity;
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
    const d = segSegDist(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length]);
    if (d < m) m = d;
    if (m === 0) return 0;
  }
  return m;
}
const MIN_PIECE_GAP = 0.1; // см: ближе — считаем, что детали накладываются/слиплись

function anyOverlap(placed: Placed[]): boolean {
  const polys = placed.map(cutPolygon);
  for (let i = 0; i < polys.length; i++) for (let j = i + 1; j < polys.length; j++) if (polyDistance(polys[i], polys[j]) < MIN_PIECE_GAP) return true;
  return false;
}

/** Накладываются ли детали друг на друга (с учётом включённых припусков и положения на листе). */
export function piecesOverlap(pieces: Piece[], opts: ExportOptions = {}): boolean {
  const placed = placeWith(pieces, opts, opts.transforms);
  return placed.length > 1 && anyOverlap(placed);
}

/**
 * Раскладка деталей в ряд без наложений (полками): слева направо в том порядке, в котором они стоят на чертеже,
 * между деталями зазор gap (2 см), при ширине ряда больше maxWidth (150 см — ширина ткани) начинается новый ряд.
 * При rotate=true длинные детали (пояса и т. п.) ставятся поперёк, чтобы плотно лечь рядом с крупными деталями.
 * Детали повёрнуты: заданным вручную углом, а если его нет — долевой по вертикали. Возвращает положение каждой детали (ключ → смещение и поворот).
 */
export function arrangePieces(pieces: Piece[], opts: ExportOptions & { gap?: number; maxWidth?: number; rotate?: boolean } = {}): Record<string, PieceTransform> {
  const keys = pieceKeys(pieces);
  const cur = placeWith(pieces, opts, opts.transforms);
  const gap = opts.gap ?? 2, maxW = opts.maxWidth ?? 150;
  if (opts.rotate) {
    // Компактная раскладка для печати: деталь ставим «портретом» (длинной стороной
    // вдоль ряда), сортируем по высоте и заполняем полки с минимальным зазором.
    // Так пояса встают вертикально рядом с юбкой и не растягивают страницу.
    const items = cur.map((p, i) => {
      const old = opts.transforms?.[keys[i]] ?? { dx: 0, dy: 0, angle: 0 };
      const a0 = angleOf(pieces[i], old);
      let b = boundsOf([p]);
      let angle = a0;
      let w = b.maxX - b.minX, h = b.maxY - b.minY;
      const k1 = pieceKeys([pieces[i]])[0];
      const b90 = boundsOf(placeWith([pieces[i]], opts, { [k1]: { ...old, angle: a0 + 90 } }));
      const w90 = b90.maxX - b90.minX, h90 = b90.maxY - b90.minY;
      if (w > h && w90 < w - 1e-6) { b = b90; angle = a0 + 90; w = w90; h = h90; }
      return { i, b, angle, w, h, old };
    });
    items.sort((a, c) => c.h - a.h || c.w - a.w || a.i - c.i);
    const out: Record<string, PieceTransform> = {};
    let x = 0, y = 0, rowH = 0;
    for (const it of items) {
      if (x > 0 && x + it.w > maxW) { y += rowH + gap; x = 0; rowH = 0; }
      out[keys[it.i]] = {
        dx: it.old.dx + (x - it.b.minX),
        dy: it.old.dy + (y - it.b.minY),
        angle: it.angle,
      };
      x += it.w + gap;
      rowH = Math.max(rowH, it.h);
    }
    return out;
  }
  const boxes = cur.map((p, i) => ({ i, b: boundsOf([p]) }));
  const all = boundsOf(cur);
  const order = [...boxes].sort((a, c) => a.b.minX + a.b.maxX - (c.b.minX + c.b.maxX) || a.i - c.i);
  const out: Record<string, PieceTransform> = {};
  let x = 0, y = 0, rowH = 0;
  for (const { i, b } of order) {
    const w = b.maxX - b.minX, h = b.maxY - b.minY;
    if (x > 0 && x + w > maxW) { y += rowH + gap; x = 0; rowH = 0; }
    const old = opts.transforms?.[keys[i]] ?? { dx: 0, dy: 0, angle: 0 };
    out[keys[i]] = { dx: old.dx + (all.minX + x - b.minX), dy: old.dy + (all.minY + y - b.minY), angle: angleOf(pieces[i], old) };
    x += w + gap; rowH = Math.max(rowH, h);
  }
  return out;
}

/**
 * Раскладка для рулонного плоттера шириной width см: детали встают колонками (сверху вниз до края рулона, затем следующая колонка правее).
 * Деталь, не помещающуюся по высоте, поворачивают на 90°. Возвращает положение деталей и названия тех, что не вошли в ширину рулона.
 */
export function arrangeForPlotter(pieces: Piece[], opts: ExportOptions & { width: number; gap?: number; margin?: number }): { transforms: Record<string, PieceTransform>; tooWide: string[]; usable: number; limit: number } {
  const margin = opts.margin ?? PLT_MARGIN;
  const usable = opts.width - 2 * margin;
  // Плоттер использует ту же компактную рядную раскладку, что и PDF-рулон:
  // вложение контуров, валетом, повороты и группировка поясов.
  const roll = arrangeForRoll(pieces, { ...opts, gap: opts.gap ?? 1, usable });
  return { transforms: roll.transforms, tooWide: roll.tooWide, usable, limit: roll.limit };
}

/**
 * Раскладка для PDF рулона: ширина рулона — по оси X страницы, длина растёт вниз. Детали встают рядами слева направо
 * (до края ширины печати, затем следующий ряд ниже); деталь, не помещающуюся по ширине, поворачивают на 90°.
 */
export function arrangeForRoll(pieces: Piece[], opts: ExportOptions & { usable: number; gap?: number }): { transforms: Record<string, PieceTransform>; tooWide: string[]; limit: number } {
  const keys = pieceKeys(pieces);
  const gap = opts.gap ?? 1, usable = opts.usable;
  const tooWide: string[] = [];
  const entries = pieces.map((pc, i) => {
    const a0 = angleOf(pc, opts.transforms?.[keys[i]]);
    const one = pieceKeys([pc])[0];
    const variants = [a0, a0 + 90, a0 + 180, a0 + 270].map((angle) => {
      const pl = placeWith([pc], opts, { [one]: { dx: 0, dy: 0, angle } })[0];
      const pts = cutPolygon(pl);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const q of pts) { if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y; }
      return { angle, pts, x0, x1, y0, y1, w: x1 - x0, h: y1 - y0 };
    });
    return { i, pc, variants, size: Math.max(...variants.map((v) => Math.max(v.w, v.h))) };
  });
  // Пояса спинки ставим сразу после поясов полочки и только поперёк:
  // это заполняет пустой столбец справа от передних поясов и освобождает
  // нижние ряды, куда затем поднимаются обтачки.
  const backBeltSort = (name: string) => name.includes("ПОЯС СПИНКИ");
  entries.sort((a, c) => {
    const sa = backBeltSort(a.pc.name) ? 48.8 : a.size;
    const sc = backBeltSort(c.pc.name) ? 48.8 : c.size;
    return sc - sa || a.i - c.i;
  });
  // Сначала большие детали. В строке разрешаем габаритам перекрываться:
  // фактическую близость проверяем по полигонам. Так полочка и её намелка
  // ложатся вклиниванием рядом, хотя 46+46 см по габаритам не входят в 91 см.
  const placedPolys: Point[][] = [];
  const placedBoxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const placedNames: string[] = [];
  // Вклинивание (перекрытие габаритных прямоугольников без пересечения контуров)
  // разрешаем только паре «полочка + намелка вытачки»: у них одинаковый контур,
  // и только эта пара должна лечь рядом внутри узкого рулона. Остальные детали
  // раскладываем по обычным непересекающимся габаритам.
  const nestable = (name: string) => name.includes("ПЕРЕД 2 ДЕТ") || name.includes("ВЫТАЧЕК ПЕРЕДА");
  const out: Record<string, PieceTransform> = {};
  let rowY = 0, rowH = 0;
  const skip = new Set<number>();
  // Полочку и намелку ставим «валетом»: в исходных координатах они уже
  // направлены в противоположные стороны, поэтому обе оставляем в их
  // собственном развороте. Ищем их компактную взаимную посадку (можно
  // перекрывать габариты, но не контуры) и кладём блоком в начало рулона.
  const pairA = entries.find((it) => it.pc.name === "ПЕРЕД 2 ДЕТ");
  const pairB = entries.find((it) => it.pc.name === "М/Р ВЫТАЧЕК ПЕРЕДА");
  const angleIs = (v: { angle: number }, deg: number) => {
    const a = ((v.angle % 360) + 360) % 360;
    return Math.abs(a - deg) < 1e-6;
  };
  const vA = pairA?.variants.find((v) => angleIs(v, 0));
  const vB = pairB?.variants.find((v) => angleIs(v, 0));
  if (pairA && pairB && vA && vB && vA.w <= usable && vB.w <= usable) {
    const wA = vA.w, hA = vA.h, wB = vB.w, hB = vB.h;
    let best: { bx: number; by: number; w: number; h: number } | null = null;
    for (let bx = 0; bx <= usable - wB + 1e-9; bx += 0.5) {
      for (let by = -hA; by <= hA + 1e-9; by += 0.5) {
        const top = Math.min(0, by), bot = Math.max(hA, by + hB);
        const w = Math.max(wA, bx + wB), h = bot - top;
        if (w > usable + 1e-9 || (best && h >= best.h - 1e-6)) continue;
        const q = vB.pts.map((p) => ({ x: p.x - vB.x0 + bx, y: p.y - vB.y0 + by }));
        if (polyDistance(vA.pts.map((p) => ({ x: p.x - vA.x0, y: p.y - vA.y0 })), q) < gap - 1e-9) continue;
        best = { bx, by, w, h };
      }
    }
    if (best) {
      const top = Math.min(0, best.by);
      const an0 = vA.pts.map((p) => ({ x: p.x - vA.x0, y: p.y - vA.y0 }));
      const bn0 = vB.pts.map((p) => ({ x: p.x - vB.x0, y: p.y - vB.y0 }));
      const Aplaced = an0.map((p) => ({ x: p.x, y: p.y - top }));
      // Ищем место для обтачки, раздвигая полочку и намелку по ширине рулона.
      // Обтачка должна касаться окружения обеих (зазор 2 мм), а не уходить вбок.
      const facing = entries.find((it) => it.pc.name.includes("ОБТАЧКА ГОРЛОВИНЫ ПЕРЕДА"));
      let chosenShift = 0;
      let fb: { dx: number; dy: number; angle: number; pts: Point[]; x0: number; x1: number; y0: number; y1: number } | null = null;
      if (facing) {
        const maxShift = Math.floor((usable - (best.bx + wB)) * 2) / 2;
        for (let sh = maxShift; sh >= -1e-9; sh -= 0.5) {
          const bx = best.bx + sh;
          const Bplaced = bn0.map((p) => ({ x: p.x + bx, y: p.y + best.by - top }));
          if (polyDistance(Aplaced, Bplaced) < gap - 1e-9) continue;
          let shiftChoice: { dx: number; dy: number; angle: number; pts: Point[]; x0: number; x1: number; y0: number; y1: number } | null = null;
          // Идём по вертикали сверху вниз: первое допустимое место в текущем
          // раздвинутом блоке — самое верхнее. Это поднимает обтачку в клин.
          search: for (let fy = 0; fy <= best.h + 1e-9; fy += 2) {
            for (const v of facing.variants) {
              if (!angleIs(v, 180)) continue;
              if (v.w > usable + 1e-9) continue;
              const fn = v.pts.map((p) => ({ x: p.x - v.x0, y: p.y - v.y0 }));
              for (let fx = 0; fx <= usable - v.w + 1e-9; fx += 2) {
                const bx1 = fx + v.w, by1 = fy + v.h;
                const daBox = Math.hypot(Math.max(0, -bx1, fx - wA), Math.max(0, -top - by1, fy - (-top + hA)));
                if (daBox > 2) continue;
                const dbBox = Math.hypot(Math.max(0, bx - bx1, fx - (bx + wB)), Math.max(0, best.by - top - by1, fy - (best.by - top + hB)));
                if (dbBox > 2) continue;
                const pts = fn.map((q) => ({ x: q.x + fx, y: q.y + fy }));
                const da = polyDistance(pts, Aplaced), db = polyDistance(pts, Bplaced);
                if (da < gap - 1e-9 || db < gap - 1e-9) continue;
                const mx = Math.max(da, db);
                if (mx <= 2 + 1e-9) {
                  shiftChoice = { dx: fx - v.x0, dy: fy - v.y0, angle: v.angle, pts, x0: fx, x1: bx1, y0: fy, y1: by1 };
                  break search;
                }
              }
            }
          }
          if (shiftChoice) { chosenShift = sh; fb = shiftChoice; break; }
        }
      }
      const bx = best.bx + chosenShift;
      const shiftA = { dx: -vA.x0, dy: -vA.y0 - top };
      const shiftB = { dx: bx - vB.x0, dy: best.by - vB.y0 - top };
      out[keys[pairA.i]] = { ...shiftA, angle: 0 };
      out[keys[pairB.i]] = { ...shiftB, angle: 0 };
      placedPolys.push(Aplaced);
      placedPolys.push(bn0.map((p) => ({ x: p.x + bx, y: p.y + best.by - top })));
      placedBoxes.push({ x0: 0, x1: wA, y0: -top, y1: -top + hA });
      placedBoxes.push({ x0: bx, x1: bx + wB, y0: best.by - top, y1: best.by - top + hB });
      placedNames.push(pairA.pc.name, pairB.pc.name);
      skip.add(pairA.i);
      skip.add(pairB.i);
      rowH = best.h;
      if (fb && facing) {
        out[keys[facing.i]] = { dx: fb.dx, dy: fb.dy, angle: fb.angle };
        placedPolys.push(fb.pts);
        placedBoxes.push({ x0: fb.x0, x1: fb.x1, y0: fb.y0, y1: fb.y1 });
        placedNames.push(facing.pc.name);
        skip.add(facing.i);
        rowH = Math.max(rowH, fb.y1);
      }
    }
  }
  for (const it of entries) {
    if (skip.has(it.i)) continue;
    // Обтачку горловины спинки ставим вертикально: она занимает узкий столбец
    // и освобождает место, чтобы подтянуть спинку и остальные детали выше.
    const verticalFacing = it.pc.name.includes("ОБТАЧКА ГОРЛОВИНЫ СПИНКИ");
    const fits = it.variants.filter((v) => v.w <= usable + 1e-9).sort((a, c) => verticalFacing ? c.h - a.h || a.w - c.w : a.h - c.h || a.w - c.w);
    let chosen: { angle: number; dx: number; dy: number; pts: Point[]; h: number } | null = null;
    // Ищем не только у верхней кромки ряда, но и в свободных местах по его
    // высоте — только для самых мелких деталей (например, проверочного квадрата
    // под короткой обтачкой рядом со спинкой). Крупные детали не должны
    // «застревать» в случайных щелях и ломать порядок ряда.
    const yyMax = it.size <= 12 ? rowY + rowH : rowY;
    place: for (const v of fits) {
      for (let yy = rowY; yy <= yyMax + 1e-9; yy += 0.5) {
        for (let x = 0; x <= usable - v.w + 1e-9; x += 0.5) {
          const dx = x - v.x0, dy = yy - v.y0;
          const pts = v.pts.map((q) => ({ x: q.x + dx, y: q.y + dy }));
          const bx0 = x, bx1 = x + v.w, by0 = yy, by1 = yy + v.h;
          let hit = false;
          for (let k = 0; k < placedPolys.length; k++) {
            const pb = placedBoxes[k];
            const bd = Math.hypot(Math.max(0, pb.x0 - bx1, bx0 - pb.x1), Math.max(0, pb.y0 - by1, by0 - pb.y1));
            if (bd >= gap - 1e-9) continue;
            if (!(nestable(it.pc.name) && nestable(placedNames[k]))) { hit = true; break; }
            if (polyDistance(pts, placedPolys[k]) < gap - 1e-9) { hit = true; break; }
          }
          if (hit) continue;
          chosen = { angle: v.angle, dx, dy, pts, h: yy - rowY + v.h };
          break place;
        }
      }
    }
    if (!chosen) {
      rowY += rowH + gap;
      rowH = 0;
      const v = fits[0] ?? it.variants.slice().sort((a, c) => a.w - c.w)[0];
      if (!fits.length) tooWide.push(it.pc.name);
      const dx = -v.x0, dy = rowY - v.y0;
      chosen = { angle: v.angle, dx, dy, pts: v.pts.map((q) => ({ x: q.x + dx, y: q.y + dy })), h: v.h };
    }
    out[keys[it.i]] = { dx: chosen.dx, dy: chosen.dy, angle: chosen.angle };
    placedPolys.push(chosen.pts);
    placedNames.push(it.pc.name);
    placedBoxes.push({ x0: chosen.dx + (it.variants.find((v) => v.angle === chosen!.angle) ?? it.variants[0]).x0,
      x1: chosen.dx + (it.variants.find((v) => v.angle === chosen!.angle) ?? it.variants[0]).x1,
      y0: chosen.dy + (it.variants.find((v) => v.angle === chosen!.angle) ?? it.variants[0]).y0,
      y1: chosen.dy + (it.variants.find((v) => v.angle === chosen!.angle) ?? it.variants[0]).y1 });
    rowH = Math.max(rowH, chosen.h);
  }
  // Спинка подтягивается вверх в освободившийся после вертикальной обтачки
  // простор: двигаем её шагами, пока контур не подойдёт к соседям на 2 мм.
  const backName = "СПИНКА 2 ДЕТ";
  const backIdx = placedNames.indexOf(backName);
  if (backIdx >= 0) {
    const backPts = placedPolys[backIdx];
    let lift = 0;
    for (let d = 0.5; d <= 60; d += 0.5) {
      const shifted = backPts.map((p) => ({ x: p.x, y: p.y - d }));
      let hit = false;
      for (let k = 0; k < placedPolys.length; k++) {
        if (k === backIdx) continue;
        const pb = placedBoxes[k];
        const bd = Math.hypot(Math.max(0, pb.x0 - placedBoxes[backIdx].x1, placedBoxes[backIdx].x0 - pb.x1), Math.max(0, pb.y0 - (placedBoxes[backIdx].y1 - d), (placedBoxes[backIdx].y0 - d) - pb.y1));
        if (bd >= gap - 1e-9) continue;
        if (polyDistance(shifted, placedPolys[k]) < gap - 1e-9) { hit = true; break; }
      }
      if (hit) break;
      lift = d;
    }
    if (lift > 0) {
      const backKey = keys.find((k) => k === backName) ?? backName;
      out[backKey].dy -= lift;
      placedPolys[backIdx] = backPts.map((p) => ({ x: p.x, y: p.y - lift }));
      placedBoxes[backIdx].y0 -= lift;
      placedBoxes[backIdx].y1 -= lift;
    }
  }
  // Обтачку горловины спинки после подъёма спинки разворачиваем горизонтально
  // и кладём прямо под ярлык обтачки. Проверочный квадрат поднимаем на её
  // прежнее верхнее место.
  const facingBackName = "ОБТАЧКА ГОРЛОВИНЫ СПИНКИ 1 ДЕТ+КЛЕЕВАЯ";
  const labelBackName = "М/Р ЯРЛЫКА ОБТАЧКИ ГОРЛОВИНЫ СПИНКИ";
  const checkName = "ПРОВЕРКА 10*10";
  const fIdx = placedNames.indexOf(facingBackName);
  const lIdx = placedNames.indexOf(labelBackName);
  const cIdx = placedNames.indexOf(checkName);
  if (fIdx >= 0 && lIdx >= 0) {
    const fIt = entries.find((it) => it.pc.name === facingBackName);
    const cIt = entries.find((it) => it.pc.name === checkName);
    if (fIt) {
      const oldBox = { ...placedBoxes[fIdx] };
      const lb = placedBoxes[lIdx];
      const hVars = fIt.variants.filter((v) => v.w > v.h).sort((a, b) => a.h - b.h || a.w - b.w);
      let placedF: { v: (typeof hVars)[number]; x: number; y: number; pts: Point[] } | null = null;
      for (const v of hVars) {
        const tx = lb.x0, ty = lb.y1 + gap;
        if (tx < -1e-9 || tx + v.w > usable + 1e-9) continue;
        const pts = v.pts.map((q) => ({ x: q.x - v.x0 + tx, y: q.y - v.y0 + ty }));
        let hit = false;
        for (let k = 0; k < placedPolys.length; k++) {
          if (k === fIdx || k === cIdx) continue;
          const pb = placedBoxes[k];
          const bd = Math.hypot(Math.max(0, pb.x0 - (tx + v.w), tx - pb.x1), Math.max(0, pb.y0 - (ty + v.h), ty - pb.y1));
          if (bd >= gap - 1e-9) continue;
          if (polyDistance(pts, placedPolys[k]) < gap - 1e-9) { hit = true; break; }
        }
        if (hit) continue;
        placedF = { v, x: tx, y: ty, pts };
        break;
      }
      if (placedF) {
        out[keys[fIt.i]] = { dx: placedF.x - placedF.v.x0, dy: placedF.y - placedF.v.y0, angle: placedF.v.angle };
        placedPolys[fIdx] = placedF.pts;
        placedBoxes[fIdx] = { x0: placedF.x, x1: placedF.x + placedF.v.w, y0: placedF.y, y1: placedF.y + placedF.v.h };
        if (cIt && cIdx >= 0) {
          const cv = cIt.variants.find((v) => angleIs(v, 180)) ?? cIt.variants[0];
          const tx = oldBox.x0 + (oldBox.x1 - oldBox.x0 - cv.w) / 2, ty = oldBox.y0;
          const pts = cv.pts.map((q) => ({ x: q.x - cv.x0 + tx, y: q.y - cv.y0 + ty }));
          let hit = false;
          for (let k = 0; k < placedPolys.length; k++) {
            if (k === cIdx) continue;
            const pb = placedBoxes[k];
            const bd = Math.hypot(Math.max(0, pb.x0 - (tx + cv.w), tx - pb.x1), Math.max(0, pb.y0 - (ty + cv.h), ty - pb.y1));
            if (bd >= gap - 1e-9) continue;
            if (polyDistance(pts, placedPolys[k]) < gap - 1e-9) { hit = true; break; }
          }
          if (!hit) {
            out[keys[cIt.i]] = { dx: tx - cv.x0, dy: ty - cv.y0, angle: cv.angle };
            placedPolys[cIdx] = pts;
            placedBoxes[cIdx] = { x0: tx, x1: tx + cv.w, y0: ty, y1: ty + cv.h };
          }
        }
      }
    }
  }
  // Квадрат можно поднять ещё выше в свободную нишу под проймой/поясом —
  // ищем самое верхнее место в том же горизонтальном коридоре.
  const ciEntry = entries.find((it) => it.pc.name === checkName);
  const cI2 = placedNames.indexOf(checkName);
  if (ciEntry && cI2 >= 0) {
    const cb = placedBoxes[cI2];
    const cw = cb.x1 - cb.x0, ch = cb.y1 - cb.y0;
    let found: { x: number; y: number } | null = null;
    searchCheckUp: for (let yy = 0; yy < cb.y0 - 0.1; yy += 0.5) {
      for (let x = Math.max(0, cb.x0 - 12); x <= Math.min(usable - cw, cb.x0 + 20) + 1e-9; x += 0.5) {
        const pts = placedPolys[cI2].map((q) => ({ x: q.x + x - cb.x0, y: q.y + yy - cb.y0 }));
        let hit = false;
        for (let k = 0; k < placedPolys.length; k++) {
          if (k === cI2) continue;
          const pb = placedBoxes[k];
          if (Math.hypot(Math.max(0, pb.x0 - (x + cw), x - pb.x1), Math.max(0, pb.y0 - (yy + ch), yy - pb.y1)) >= gap - 1e-9) continue;
          if (polyDistance(pts, placedPolys[k]) < gap - 1e-9) { hit = true; break; }
        }
        if (hit) continue;
        found = { x, y: yy };
        break searchCheckUp;
      }
    }
    if (found) {
      const key = keys[ciEntry.i];
      out[key].dx += found.x - cb.x0;
      out[key].dy += found.y - cb.y0;
      placedPolys[cI2] = placedPolys[cI2].map((q) => ({ x: q.x + found!.x - cb.x0, y: q.y + found!.y - cb.y0 }));
      placedBoxes[cI2] = { x0: found.x, x1: found.x + cw, y0: found.y, y1: found.y + ch };
    }
  }
  // Обтачку спинки двигаем влево-вверх вплотную к спинке/ярлыку.
  const fiEntry = entries.find((it) => it.pc.name === facingBackName);
  const fi2 = placedNames.indexOf(facingBackName);
  if (fiEntry && fi2 >= 0) {
    const fb = placedBoxes[fi2];
    const fw = fb.x1 - fb.x0, fh = fb.y1 - fb.y0;
    let found: { x: number; y: number } | null = null;
    searchFaceLeftUp: for (let x = 0; x <= fb.x0 - 0.1 + 1e-9; x += 0.5) {
      for (let yy = 0; yy <= fb.y0 + 1e-9; yy += 0.5) {
        if (x >= fb.x0 - 0.1 && yy >= fb.y0 - 0.1) continue;
        const pts = placedPolys[fi2].map((q) => ({ x: q.x + x - fb.x0, y: q.y + yy - fb.y0 }));
        let hit = false;
        for (let k = 0; k < placedPolys.length; k++) {
          if (k === fi2) continue;
          const pb = placedBoxes[k];
          if (Math.hypot(Math.max(0, pb.x0 - (x + fw), x - pb.x1), Math.max(0, pb.y0 - (yy + fh), yy - pb.y1)) >= gap - 1e-9) continue;
          if (polyDistance(pts, placedPolys[k]) < gap - 1e-9) { hit = true; break; }
        }
        if (hit) continue;
        found = { x, y: yy };
        break searchFaceLeftUp;
      }
    }
    if (found) {
      const key = keys[fiEntry.i];
      out[key].dx += found.x - fb.x0;
      out[key].dy += found.y - fb.y0;
      placedPolys[fi2] = placedPolys[fi2].map((q) => ({ x: q.x + found!.x - fb.x0, y: q.y + found!.y - fb.y0 }));
      placedBoxes[fi2] = { x0: found.x, x1: found.x + fw, y0: found.y, y1: found.y + fh };
    }
  }
  const limit = Math.max(usable, ...entries.flatMap((it) => it.variants.map((v) => v.w)));
  return { transforms: out, tooWide, limit };
}

/**
 * Раскладка для PDF-листов A4/A3: сначала обычная компактная раскладка, затем
 * мелкие детали, которые пересекли бы границу листа, переносятся в свободный
 * ряд страниц — каждая целиком внутри своего листа. Крупные детали (> листа)
 * остаются на общей сетке и делятся между листами с перекрытием.
 */
export function arrangeForSheets(pieces: Piece[], sheet: PdfSheet, opts: ExportOptions & { gap?: number; rotate?: boolean } = {}): Record<string, PieceTransform> {
  const base = arrangePieces(pieces, opts);
  const placed = placeWith(pieces, opts, base);
  const PT = 72 / 2.54;
  const tw = (PDF_SHEETS[sheet].w - 2 * PT) / PT, th = (PDF_SHEETS[sheet].h - 2 * PT) / PT;
  const b = boundsOf(placed);
  const x0 = b.minX - 0.5, y0 = b.minY - 0.5;
  const ny = Math.max(1, Math.ceil((b.maxY - b.minY + 1) / th));
  const keys = pieceKeys(pieces);
  const moved: number[] = [];
  placed.forEach((pl, i) => {
    const q = boundsOf([pl]);
    const w = q.maxX - q.minX, h = q.maxY - q.minY;
    if (w > tw + 1e-6 || h > th + 1e-6) return; // крупная деталь — её можно делить
    const c0 = Math.floor((q.minX - x0) / tw), c1 = Math.floor((q.maxX - x0 - 1e-9) / tw);
    const r0 = Math.floor((q.minY - y0) / th), r1 = Math.floor((q.maxY - y0 - 1e-9) / th);
    if (c0 !== c1 || r0 !== r1) moved.push(i);
  });
  if (!moved.length) return base;
  const out = { ...base };
  const newY = y0 + ny * th;
  moved.forEach((i, col) => {
    const q = boundsOf([placed[i]]);
    const w = q.maxX - q.minX, h = q.maxY - q.minY;
    const targetX = x0 + col * tw + (tw - w) / 2;
    const targetY = newY + (th - h) / 2;
    const tf = base[keys[i]] ?? { dx: 0, dy: 0, angle: 0 };
    // dx/dy в placeWith — перенос после поворота вокруг центра детали.
    // Для уже посчитанного габарита достаточно добавить разницу положений.
    out[keys[i]] = { ...tf, dx: tf.dx + targetX - q.minX, dy: tf.dy + targetY - q.minY };
  });
  return out;
}

/** Что получится на рулоне шириной width см: сколько полос (если чертёж выше рулона), общая длина рулона и детали, которые режутся между полосами. */
export function plotterFit(pieces: Piece[], opts: ExportOptions & { width: number }): { bands: number; length: number; split: string[]; tooWide: string[] } {
  const { transforms, tooWide, usable } = arrangeForPlotter(pieces, opts);
  const placed = placeWith(pieces, opts, transforms);
  const b = boundsOf(placed);
  const H = b.maxY - b.minY;
  const bands = Math.max(1, Math.ceil(H / usable - 1e-9));
  if (bands === 1) return { bands, length: b.maxX - b.minX + 2 * PLT_MARGIN, split: tooWide, tooWide };
  const pb = placed.map((pl) => boundsOf([pl]));
  let length = 0;
  for (let k = 0; k < bands; k++) {
    const y0 = b.minY + k * usable, y1 = Math.min(b.maxY, y0 + usable);
    const inBand = pb.filter((q) => q.maxY >= y0 && q.minY <= y1);
    length += Math.max(...inBand.map((q) => q.maxX)) - Math.min(...inBand.map((q) => q.minX)) + 2 * PLT_MARGIN + (k ? PLT_BAND_GAP : 0);
  }
  return { bands, length, split: tooWide, tooWide };
}

const PLT_MARGIN = 1; // см: поле у края рулона (и у каждой полосы)
const PLT_BAND_GAP = 3; // см: промежуток между полосами на рулоне, чтобы удобно резать

/** Положение деталей для файла: как на листе, а если детали накладываются — раскладка без наложений. */
function placePieces(pieces: Piece[], opts: ExportOptions): { placed: Placed[]; arranged: boolean } {
  const placed = placeWith(pieces, opts, opts.transforms);
  if (opts.separate !== false && placed.length > 1 && anyOverlap(placed)) {
    return { placed: placeWith(pieces, opts, arrangePieces(pieces, opts)), arranged: true };
  }
  return { placed, arranged: false };
}

/** Что произойдёт при выгрузке: наложились ли детали (тогда они будут разложены) и сколько острых концов вытачек притуплено (режим CLO3D). */
export function exportLayoutInfo(pieces: Piece[], opts: ExportOptions = {}): { overlapped: boolean; blunted: number } {
  const { placed, arranged } = placePieces(pieces, opts);
  const blunted = opts.target === "clo" ? placed.reduce((n, p) => n + cloPolygon(p).blunted, 0) : 0;
  return { overlapped: arranged, blunted };
}

function boundsOf(placed: Placed[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (p: Point) => { if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y; if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y; };
  for (const p of placed) { p.outline.forEach(add); p.allowance?.forEach(add); p.inner.forEach((l) => l.forEach(add)); p.notches.forEach((l) => l.forEach(add)); }
  return { minX, minY, maxX, maxY };
}

const CYR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};
/** Подписи в PDF/DXF — только латиница (стандартные шрифты PDF и R12 не содержат кириллицы): «Спинка» → «Spinka». */
/** Надсечка для CAD-форматов — отрезок от линии раскроя внутрь: у высечки-галочки [край, вершина, край] это середина раствора → вершина. */
function notchStem(n: Point[]): [Point, Point] {
  if (n.length === 3) return [{ x: (n[0].x + n[2].x) / 2, y: (n[0].y + n[2].y) / 2 }, n[1]];
  return [n[0], n[n.length - 1]];
}

export function translit(s: string): string {
  let out = "";
  for (const ch of s) {
    const low = ch.toLowerCase();
    if (CYR[low] !== undefined) { const t = CYR[low]; out += ch === low ? t : t.charAt(0).toUpperCase() + t.slice(1); }
    else if (/[\x20-\x7e]/.test(ch)) out += ch;
    else out += "_";
  }
  return out;
}

// Палитра Leko (номер цвета 1-15) — как в рисовании на экране.
const HEX: Record<number, string> = {
  1: "#1a3a8a", 2: "#1e8a3c", 3: "#1a8a9a", 4: "#b32020", 5: "#7a2a9a", 6: "#7a4a1a", 7: "#9a9a9a", 8: "#555555",
  9: "#2a5aff", 10: "#22b34a", 11: "#00a8c8", 12: "#e0301e", 13: "#b03ad0", 14: "#d8a800", 15: "#222222",
};
const rgb = (color: number): [number, number, number] => {
  const h = (HEX[color] ?? HEX[1]).slice(1);
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
};
// Индексы цветов AutoCAD (ACI) для DXF.
const ACI: Record<number, number> = { 1: 5, 2: 3, 3: 4, 4: 1, 5: 6, 6: 30, 7: 9, 8: 8, 9: 5, 10: 3, 11: 4, 12: 1, 13: 6, 14: 2, 15: 7 };

// ==================================================================== DXF

const f4 = (x: number) => (Math.abs(x) < EPS ? "0" : x.toFixed(4).replace(/\.?0+$/, ""));


/**
 * Каркас DXF R12 «как у AutoCAD»: полный HEADER, таблицы VPORT/LTYPE/LAYER/STYLE/VIEW/UCS, пустая секция BLOCKS.
 * Строгие читалки (старые CLO, Illustrator, CorelDRAW, онлайн-просмотрщики) без этих разделов могут показать пустой лист или «квадраты».
 */
function dxfSkeleton(g: (c: number, v: string | number) => void, ext: { minX: number; minY: number; maxX: number; maxY: number }, ltypes: boolean, layers: [string, number, string][]): void {
  g(0, "SECTION"); g(2, "HEADER");
  g(9, "$ACADVER"); g(1, "AC1009");
  g(9, "$INSBASE"); g(10, 0); g(20, 0); g(30, 0);
  g(9, "$EXTMIN"); g(10, f4(ext.minX)); g(20, f4(ext.minY)); g(30, 0);
  g(9, "$EXTMAX"); g(10, f4(ext.maxX)); g(20, f4(ext.maxY)); g(30, 0);
  g(9, "$LIMMIN"); g(10, f4(ext.minX)); g(20, f4(ext.minY));
  g(9, "$LIMMAX"); g(10, f4(ext.maxX)); g(20, f4(ext.maxY));
  g(9, "$ORTHOMODE"); g(70, 0);
  g(9, "$LTSCALE"); g(40, 1);
  g(9, "$TEXTSTYLE"); g(7, "STANDARD");
  g(9, "$CLAYER"); g(8, "0");
  g(9, "$CELTYPE"); g(6, "BYLAYER");
  g(9, "$CECOLOR"); g(62, 256);
  g(9, "$UNITMODE"); g(70, 0);
  g(9, "$LUNITS"); g(70, 2);
  g(9, "$LUPREC"); g(70, 4);
  g(0, "ENDSEC");

  g(0, "SECTION"); g(2, "TABLES");
  const cx = (ext.minX + ext.maxX) / 2, cy = (ext.minY + ext.maxY) / 2, h = Math.max(10, ext.maxY - ext.minY) * 1.1;
  g(0, "TABLE"); g(2, "VPORT"); g(70, 1);
  g(0, "VPORT"); g(2, "*ACTIVE"); g(70, 0); g(10, 0); g(20, 0); g(11, 1); g(21, 1); g(12, f4(cx)); g(22, f4(cy)); g(13, 0); g(23, 0); g(14, 1); g(24, 1); g(15, 0); g(25, 0);
  g(16, 0); g(26, 0); g(36, 1); g(17, 0); g(27, 0); g(37, 0); g(40, f4(h)); g(41, 1.5); g(42, 50); g(43, 0); g(44, 0); g(50, 0); g(51, 0); g(71, 0); g(72, 100); g(73, 1); g(74, 3); g(75, 0); g(76, 0); g(77, 0); g(78, 0);
  g(0, "ENDTAB");
  g(0, "TABLE"); g(2, "LTYPE"); g(70, ltypes ? 2 : 1);
  g(0, "LTYPE"); g(2, "CONTINUOUS"); g(70, 0); g(3, "Solid line"); g(72, 65); g(73, 0); g(40, 0);
  if (ltypes) { g(0, "LTYPE"); g(2, "DASHED"); g(70, 0); g(3, "Dashed"); g(72, 65); g(73, 2); g(40, 0.75); g(49, 0.5); g(49, -0.25); }
  g(0, "ENDTAB");
  g(0, "TABLE"); g(2, "LAYER"); g(70, layers.length);
  for (const [name, color, lt] of layers) { g(0, "LAYER"); g(2, name); g(70, 0); g(62, color); g(6, lt); }
  g(0, "ENDTAB");
  g(0, "TABLE"); g(2, "STYLE"); g(70, 1);
  g(0, "STYLE"); g(2, "STANDARD"); g(70, 0); g(40, 0); g(41, 1); g(50, 0); g(71, 0); g(42, 0.2); g(3, "txt"); g(4, "");
  g(0, "ENDTAB");
  g(0, "TABLE"); g(2, "VIEW"); g(70, 0); g(0, "ENDTAB");
  g(0, "TABLE"); g(2, "UCS"); g(70, 0); g(0, "ENDTAB");
  g(0, "ENDSEC");

  g(0, "SECTION"); g(2, "BLOCKS"); g(0, "ENDSEC");
}

/**
 * DXF (AutoCAD R12, ASCII — открывается практически любой САПР и раскройной программой).
 * Единицы — сантиметры. Слои: CONTOUR (контур), ALLOWANCE (припуск, штриховая), INNER (внутренние линии и метки),
 * NOTCH (надсечки), GRAIN (долевая), TEXT (имя детали). Ось Y направлена вверх, как принято в DXF.
 */
export function exportDxf(pieces: Piece[], opts: ExportOptions = {}): string {
  const { placed } = placePieces(pieces, opts);
  if (opts.target === "clo") return exportDxfClo(placed);
  if (opts.target === "aama") return exportDxfAama(placed);
  const b = boundsOf(placed);
  const L: string[] = [];
  const g = (code: number, value: string | number) => { L.push(String(code), String(value)); };
  const Y = (y: number) => -y; // экранная Y вниз → DXF Y вверх

  const layers: [string, number, string][] = [["0", 7, "CONTINUOUS"], ["CONTOUR", 5, "CONTINUOUS"], ["ALLOWANCE", 1, "DASHED"], ["INNER", 3, "CONTINUOUS"], ["NOTCH", 5, "CONTINUOUS"], ["GRAIN", 8, "CONTINUOUS"], ["TEXT", 7, "CONTINUOUS"]];
  dxfSkeleton(g, { minX: b.minX, minY: Y(b.maxY), maxX: b.maxX, maxY: Y(b.minY) }, true, layers);

  g(0, "SECTION"); g(2, "ENTITIES");
  const poly = (layer: string, pts: Point[], closed: boolean, color?: number) => {
    g(0, "POLYLINE"); g(8, layer); if (color !== undefined) g(62, color); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, closed ? 1 : 0);
    for (const p of pts) { g(0, "VERTEX"); g(8, layer); g(10, f4(p.x)); g(20, f4(Y(p.y))); g(30, 0); }
    g(0, "SEQEND"); g(8, layer);
  };
  const line = (layer: string, a: Point, c: Point, color?: number) => {
    g(0, "LINE"); g(8, layer); if (color !== undefined) g(62, color);
    g(10, f4(a.x)); g(20, f4(Y(a.y))); g(30, 0); g(11, f4(c.x)); g(21, f4(Y(c.y))); g(31, 0);
  };
  // Точка построения — маленький крестик из двух линий (0,3 см): объекты POINT CLO и другие программы рисуют квадратами
  const cross = (q: Point, col: number) => { line("INNER", { x: q.x - 0.15, y: q.y }, { x: q.x + 0.15, y: q.y }, col); line("INNER", { x: q.x, y: q.y - 0.15 }, { x: q.x, y: q.y + 0.15 }, col); };
  for (const p of placed) {
    const col = ACI[p.color] ?? 5;
    const closedPts = (pts: Point[]) => (pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-6 ? pts.slice(0, -1) : pts);
    poly("CONTOUR", simplifyRing(closedPts(p.outline), SIMPLIFY_TOL), true, col);
    if (p.allowance) poly("ALLOWANCE", simplifyRing(closedPts(p.allowance), SIMPLIFY_TOL), true, col);
    // Линии из одной точки или нулевой длины (метки-«точки» построения) не выгружаем как линии: CLO и другие рисуют их квадратами.
    // Одиночные точки пишем как POINT, повторяющиеся линии — один раз.
    const seenInner = new Set<string>();
    for (const l of p.inner) {
      const sl = simplifyLine(l, SIMPLIFY_TOL);
      let len = 0;
      for (let i = 1; i < sl.length; i++) len += dist(sl[i - 1], sl[i]);
      const key = sl.map((q) => f4(q.x) + "," + f4(q.y)).join(";");
      if (seenInner.has(key)) continue;
      seenInner.add(key);
      if (sl.length < 2 || len < 0.05) {
        if (sl[0]) cross(sl[0], col);
        continue;
      }
      poly("INNER", sl, false, col);
    }
    for (const ip of p.innerPoints) cross(ip, col);
    for (const n of p.notches) if (n.length >= 2) { const [a, b] = notchStem(n); line("NOTCH", a, b, col); }
    if (p.grain) { line("GRAIN", p.grain[0], p.grain[1], 8); const h = grainArrow(p.grain[0], p.grain[1]); line("GRAIN", h[0], h[1], 8); line("GRAIN", h[1], h[2], 8); }
    for (const t of p.texts) { if (!t.text.trim()) continue; g(0, "TEXT"); g(8, "TEXT"); g(10, f4(t.point.x)); g(20, f4(Y(t.point.y))); g(30, 0); g(40, f4(t.height > 0 ? t.height : 0.3)); g(1, translit(t.text)); g(50, f4(-t.angle)); }
    g(0, "TEXT"); g(8, "TEXT"); g(10, f4(p.center.x)); g(20, f4(Y(p.center.y) - (p.labelH < LABEL_H ? 0 : 2))); g(30, 0); g(40, f4(p.labelH)); g(1, translit(p.label)); g(72, 1); g(11, f4(p.center.x)); g(21, f4(Y(p.center.y) - (p.labelH < LABEL_H ? 0 : 2))); g(31, 0);
  }
  g(0, "ENDSEC");
  g(0, "EOF");
  return L.join("\n") + "\n";
}

// ---------------------------------------------------------------- PLT (HPGL) для перьевых плоттеров

/**
 * exportPlt — файл PLT (HPGL) для перьевого плоттера: контуры, внутренние линии, надсечки, долевая и подписи деталей.
 * Единицы плоттера — 0,025 мм (40 на мм, 400 на см). Начало координат — левый нижний угол чертежа, ось Y вверх.
 * Перо 1 — всё; припуск рисуется пунктиром (LT), если выгружается с припуском. Русские подписи транслитерируются.
 */
export function exportPlt(pieces: Piece[], opts: ExportOptions = {}): string {
  const W = opts.plotterWidth && opts.plotterWidth > 0 ? opts.plotterWidth : 0;
  const placed = W
    ? placeWith(pieces, opts, arrangeForPlotter(pieces, { ...opts, width: W }).transforms)
    : placePieces(pieces, opts).placed;
  const b = boundsOf(placed);
  const U = 400; // единиц на см
  type Prim = { pts: Point[]; closed: boolean; dash?: boolean } | { text: string; p: Point; h: number; angle: number };
  const prims: Prim[] = [];
  const closedPts = (pts: Point[]) => (pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-6 ? pts.slice(0, -1) : pts);
  const line = (pts: Point[], closed: boolean, dash = false) => { if (pts.length >= 2) prims.push({ pts, closed, dash }); };
  const lab = (text: string, p: Point, h: number, angle: number) => prims.push({ text, p, h, angle });
  for (const p of placed) {
    if (opts.seamLine !== false || !p.allowance) line(simplifyRing(closedPts(p.outline), SIMPLIFY_TOL), true);
    if (p.allowance) line(simplifyRing(closedPts(p.allowance), SIMPLIFY_TOL), true); // линия реза — сплошная
    const seen = new Set<string>();
    for (const l of p.inner) {
      const sl = simplifyLine(l, SIMPLIFY_TOL);
      const key = sl.map((q) => Math.round(q.x * U) + "," + Math.round(q.y * U)).join(";");
      if (sl.length < 2 || seen.has(key)) continue;
      seen.add(key);
      line(sl, false);
    }
    for (const ip of p.innerPoints) { line([{ x: ip.x - 0.15, y: ip.y }, { x: ip.x + 0.15, y: ip.y }], false); line([{ x: ip.x, y: ip.y - 0.15 }, { x: ip.x, y: ip.y + 0.15 }], false); }
    for (const n of p.notches) if (n.length >= 2) line(n, false); // галочка целиком
    if (p.grain) { line([p.grain[0], p.grain[1]], false); line(grainArrow(p.grain[0], p.grain[1]), false); }
    for (const t of p.texts) lab(t.text, t.point, t.height > 0 ? t.height : 0.3, t.angle);
    const ly = p.center.y + (p.labelH < LABEL_H ? 0 : 2), lh = Math.min(1, p.labelH);
    lab(p.label, { x: p.center.x, y: ly }, lh, 0);
    p.marks.forEach((m, k) => lab(m, { x: p.center.x, y: ly + lh * 1.2 * (k + 1) }, lh * 0.7, 0));
  }

  const out: string[] = ["IN;", "SP1;"];
  // вывод набора линий и подписей в системе плоттера: map — перевод точки чертежа в единицы плоттера, clip — прямоугольник полосы (или нет)
  const emit = (map: (p: Point) => [number, number], clip: { x0: number; y0: number; x1: number; y1: number } | null) => {
    const draw = (pts: Point[], dash: boolean) => {
      if (pts.length < 2) return;
      if (dash) out.push("LT2,0.5;");
      const [x0, y0] = map(pts[0]);
      out.push(`PU${x0},${y0};`);
      // по 30 точек в команде, чтобы строки не были слишком длинными для старых плоттеров
      for (let i = 1; i < pts.length; i += 30) out.push(`PD${pts.slice(i, i + 30).map((q) => map(q).join(",")).join(",")};`);
      out.push("PU;");
      if (dash) out.push("LT;");
    };
    for (const pr of prims) {
      if ("text" in pr) {
        if (clip && !(pr.p.x >= clip.x0 && pr.p.x <= clip.x1 && pr.p.y >= clip.y0 && pr.p.y <= clip.y1)) continue;
        const t = translit(pr.text).replace(/[\x00-\x1f;]/g, " ").trim();
        if (!t) continue;
        const rad = (-pr.angle * Math.PI) / 180; // экранный угол (по часовой) → против часовой
        const [px, py] = map(pr.p);
        out.push(`SI${(pr.h * 0.7).toFixed(2)},${pr.h.toFixed(2)};`, `DI${Math.cos(rad).toFixed(4)},${Math.sin(rad).toFixed(4)};`, `PU${px},${py};`, `LB${t}\u0003`);
        continue;
      }
      const q = pr.closed ? [...pr.pts, pr.pts[0]] : pr.pts;
      if (!clip) { draw(q, !!pr.dash); continue; }
      // обрезка ломаной по прямоугольнику полосы (Лианг — Барски): куски внутри полосы выводятся отдельными линиями
      let cur: Point[] = [];
      for (let i = 1; i < q.length; i++) {
        const a = q[i - 1], c = q[i], dx = c.x - a.x, dy = c.y - a.y;
        let t0 = 0, t1 = 1, ok = true;
        for (const [pp, qq] of [[-dx, a.x - clip.x0], [dx, clip.x1 - a.x], [-dy, a.y - clip.y0], [dy, clip.y1 - a.y]] as [number, number][]) {
          if (Math.abs(pp) < 1e-12) { if (qq < 0) ok = false; continue; }
          const r = qq / pp;
          if (pp < 0) { if (r > t1) ok = false; else if (r > t0) t0 = r; } else { if (r < t0) ok = false; else if (r < t1) t1 = r; }
        }
        if (!ok || t0 > t1) { if (cur.length > 1) draw(cur, !!pr.dash); cur = []; continue; }
        const s0 = { x: a.x + t0 * dx, y: a.y + t0 * dy }, s1 = { x: a.x + t1 * dx, y: a.y + t1 * dy };
        if (cur.length === 0 || dist(cur[cur.length - 1], s0) > 1e-9) { if (cur.length > 1) draw(cur, !!pr.dash); cur = [s0]; }
        cur.push(s1);
        if (t1 < 1) { if (cur.length > 1) draw(cur, !!pr.dash); cur = []; }
      }
      if (cur.length > 1) draw(cur, !!pr.dash);
    }
  };

  const H = b.maxY - b.minY, Wd = b.maxX - b.minX;
  const usable = W - 2 * PLT_MARGIN;
  const LEN = W && opts.plotterLength && opts.plotterLength > 0 ? opts.plotterLength : 0; // длина листа, см (0 — по чертежу)
  const lu = LEN ? Math.max(5, LEN - 2 * PLT_MARGIN) : 0;
  if (!W || (H <= usable + 1e-9 && (!LEN || Wd <= lu + 1e-9))) {
    // всё помещается в рулон (или ширина не задана): одним куском, начало координат — левый нижний угол чертежа
    const m = W ? PLT_MARGIN : 0;
    emit((p) => [Math.round((p.x - b.minX + m) * U), Math.round((b.maxY - p.y + m) * U)], null);
  } else {
    // чертёж выше рулона и/или длиннее листа: режем на полосы по ширине рулона (как листы принтера) и на листы заданной длины;
    // куски идут по рулону один за другим, у каждого рамка — линия склейки
    const n = Math.max(1, Math.ceil(H / usable - 1e-9));
    const pb = placed.map((pl) => boundsOf([pl]));
    const tiles: { k: number; j: number; x0: number; x1: number; y0: number; y1: number }[] = [];
    for (let k = 0; k < n; k++) {
      const by0 = b.minY + k * usable, by1 = Math.min(b.maxY, by0 + usable);
      const inBand = pb.filter((q) => q.maxY >= by0 && q.minY <= by1);
      if (!inBand.length) continue;
      const bx0 = Math.min(...inBand.map((q) => q.minX)), bx1 = Math.max(...inBand.map((q) => q.maxX));
      const ns = LEN ? Math.max(1, Math.ceil((bx1 - bx0) / lu - 1e-9)) : 1;
      for (let j = 0; j < ns; j++) tiles.push({ k, j, x0: LEN ? bx0 + j * lu : bx0, x1: LEN ? Math.min(bx1, bx0 + (j + 1) * lu) : bx1, y0: by0, y1: by1 });
    }
    let ox = 0;
    tiles.forEach(({ x0, x1, y0, y1 }, idx) => {
      // при заданной длине лист всегда этой длины; иначе ширина куска — только там, где в нём есть детали
      const tw = LEN ? LEN : x1 - x0 + 2 * PLT_MARGIN;
      const map = (p: Point): [number, number] => [Math.round((p.x - x0 + PLT_MARGIN + ox) * U), Math.round((y1 - p.y + PLT_MARGIN) * U)];
      emit(map, { x0, y0, x1, y1 });
      out.push("LT4,1;");
      const fr = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }];
      out.push(`PU${map(fr[0]).join(",")};`, `PD${fr.slice(1).map((q) => map(q).join(",")).join(",")};`, "PU;", "LT;");
      const tl = map({ x: x0 + 0.5, y: y0 + 1.5 });
      out.push("SI0.45,0.7;", "DI1,0;", `PU${tl[0]},${tl[1]};`, `LB Polosa ${idx + 1} iz ${tiles.length}\u0003`);
      const rl = map({ x: x0 + 0.5, y: y1 - 1.2 });
      out.push("PU" + rl[0] + "," + rl[1] + ";", "PD" + (rl[0] + 10 * U) + "," + rl[1] + ";", "PU;", `PU${rl[0] + 10 * U + 200},${rl[1] - 100};`, "SI0.35,0.5;", "LB10 sm - proverte masshtab\u0003");
      ox += tw + PLT_BAND_GAP;
    });
  }
  out.push("PU;", "SP0;", "IN;");
  return out.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- DXF для CLO3D


/**
 * Прореживание вершин (Дуглас — Пёкер): кривая, снятая сотней мелких звеньев, превращается в несколько десятков
 * с отклонением не больше tol см (0,2 мм). Углы и концы линий сохраняются. Программы показывают каждую вершину точкой,
 * и сотни точек на плавных линиях только мешают редактировать лекала.
 */
function simplifyLine(pts: Point[], tol: number): Point[] {
  if (pts.length < 3) return pts;
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1, wd = tol;
    for (let i = a + 1; i < b; i++) { const d = ptSegDist(pts[i], pts[a], pts[b]); if (d > wd) { wd = d; worst = i; } }
    if (worst >= 0) { keep[worst] = true; stack.push([a, worst], [worst, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
/** То же для замкнутого контура: режем его по двум самым далёким вершинам и прореживаем обе половины. */
function simplifyRing(pts: Point[], tol: number): Point[] {
  if (pts.length < 8) return pts;
  let ia = 0, ib = 0, best = -1;
  const step = Math.max(1, Math.floor(pts.length / 60));
  for (let i = 0; i < pts.length; i += step) for (let j = i + 1; j < pts.length; j += step) { const d = dist(pts[i], pts[j]); if (d > best) { best = d; ia = i; ib = j; } }
  const first = pts.slice(ia, ib + 1), second = [...pts.slice(ib), ...pts.slice(0, ia + 1)];
  const a = simplifyLine(first, tol), b = simplifyLine(second, tol);
  return [...a, ...b.slice(1, -1)];
}
const SIMPLIFY_TOL = 0.02;

/** Убирает подряд идущие вершины ближе minEdge (миллиметровые звенья сетку 3D-программ только путают). */
function cleanPolygon(poly: Point[], minEdge: number): Point[] {
  const out: Point[] = [];
  for (const p of poly) if (out.length === 0 || dist(out[out.length - 1], p) >= minEdge) out.push(p);
  while (out.length > 3 && dist(out[0], out[out.length - 1]) < minEdge) out.pop();
  return out;
}
const areaOf = (poly: Point[]) => { let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p.x * q.y - q.x * p.y; } return a / 2; };

/**
 * Убирает петли: места, где контур сам себя пересекает (маленькие «ласточкины хвосты» в углах линии припуска).
 * CLO не может построить деталь по такому контуру и рисует вместо неё прямоугольник. Из двух частей контура
 * между пересечением выбрасывается та, что охватывает меньшую площадь.
 */
export function removeLoops(ring: Point[]): Point[] {
  let r = ring.slice();
  // «Шипы»: вершина, в которой контур разворачивается почти на 180° (острый залом припуска во внутреннем углу), — выбрасываем
  for (let guard = 0; guard < 200 && r.length > 4; guard++) {
    let spike = -1;
    for (let k = 0; k < r.length; k++) {
      const a = r[(k - 1 + r.length) % r.length], c = r[k], b = r[(k + 1) % r.length];
      const a1 = Math.atan2(c.y - a.y, c.x - a.x), a2 = Math.atan2(b.y - c.y, b.x - c.x);
      let turn = Math.abs(a2 - a1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
      // только короткие шипы (звено до 5 мм): настоящий острый конец вытачки или выреза имеет длинные стороны и сохраняется
      if (turn > (150 * Math.PI) / 180 && Math.min(dist(a, c), dist(c, b)) < 0.5) { spike = k; break; }
    }
    if (spike < 0) break;
    r.splice(spike, 1);
  }
  const cross = (a: Point, b: Point, c: Point, d: Point): Point | null => {
    const d1x = b.x - a.x, d1y = b.y - a.y, d2x = d.x - c.x, d2y = d.y - c.y;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c.x - a.x) * d2y - (c.y - a.y) * d2x) / den, u = ((c.x - a.x) * d1y - (c.y - a.y) * d1x) / den;
    return t > 0 && t < 1 && u > 0 && u < 1 ? { x: a.x + t * d1x, y: a.y + t * d1y } : null;
  };
  for (let guard = 0; guard < 200; guard++) {
    const n = r.length;
    let found: { i: number; j: number; x: Point } | null = null;
    outer: for (let i = 0; i < n; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const x = cross(r[i], r[(i + 1) % n], r[j], r[(j + 1) % n]);
        if (x) { found = { i, j, x }; break outer; }
      }
    }
    if (!found) break;
    const { i, j, x } = found;
    const loop = [x, ...r.slice(i + 1, j + 1)];
    const rest = [...r.slice(0, i + 1), x, ...r.slice(j + 1)];
    r = Math.abs(areaOf(loop)) < Math.abs(areaOf(rest)) ? rest : loop;
  }
  return r;
}

/**
 * Острый вырез (конец вытачки) уже width — это «щель» уже, чем шаг сетки 3D-симуляции: граница сама себя пересекает.
 * Такой конец притупляется: вершина заменяется отрезком шириной width поперёк выреза. Контур — против часовой стрелки.
 */
function bluntWedges(poly: Point[], width = 0.6, maxAngleDeg = 40): { poly: Point[]; blunted: number } {
  const n = poly.length, out: Point[] = [];
  let blunted = 0;
  for (let i = 0; i < n; i++) {
    const p = poly[(i - 1 + n) % n], c = poly[i], q = poly[(i + 1) % n];
    const v1 = { x: p.x - c.x, y: p.y - c.y }, v2 = { x: q.x - c.x, y: q.y - c.y };
    const l1 = Math.hypot(v1.x, v1.y), l2 = Math.hypot(v2.x, v2.y);
    const theta = Math.acos(Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / (l1 * l2))));
    const cross = (c.x - p.x) * (q.y - c.y) - (c.y - p.y) * (q.x - c.x); // < 0 — вершина «вогнутая» (вырез)
    if (cross < 0 && theta < (maxAngleDeg * Math.PI) / 180) {
      const s = width / 2 / Math.sin(theta / 2);
      if (s < l1 * 0.9 && s < l2 * 0.9) {
        out.push({ x: c.x + (v1.x / l1) * s, y: c.y + (v1.y / l1) * s }, { x: c.x + (v2.x / l2) * s, y: c.y + (v2.y / l2) * s });
        blunted++;
        continue;
      }
    }
    out.push(c);
  }
  return { poly: out, blunted };
}

/** Внешний (раскройный) контур детали в координатах DXF (Y вверх), очищенный, против часовой стрелки, с притупленными вытачками. */
function cloPolygon(p: Placed): { poly: Point[]; blunted: number } {
  let poly = removeLoops(simplifyRing(cleanPolygon(cutPolygon(p).map((q) => ({ x: q.x, y: -q.y })), 0.1), SIMPLIFY_TOL));
  if (areaOf(poly) < 0) poly = poly.slice().reverse();
  return bluntWedges(poly);
}

/** Линия лежит целиком внутри контура, не касаясь границы ближе margin. */
function strictlyInside(pts: Point[], poly: Point[], margin = 0.05): boolean {
  for (const p of pts) {
    if (!pointInPoly(p, poly)) return false;
    for (let i = 0; i < poly.length; i++) if (ptSegDist(p, poly[i], poly[(i + 1) % poly.length]) < margin) return false;
  }
  for (let k = 1; k < pts.length; k++) for (let i = 0; i < poly.length; i++) if (segsCross(pts[k - 1], pts[k], poly[i], poly[(i + 1) % poly.length])) return false;
  return true;
}

/**
 * DXF для CLO3D (и других 3D-программ, строящих сетку по границе детали). Отличия от обычного DXF:
 * на деталь — ОДИН замкнутый контур (раскройный: с припуском, если он включён; иначе контур по линии шва), без вложенных
 * контуров, которые касаются границы на вытачках; острые концы вытачек притуплены до 6 мм; лишних мелких звеньев нет;
 * контур идёт против часовой стрелки; слой контура называется по детали (Spinka, Pered…). Пишутся только контур
 * (LWPOLYLINE) и подпись. Внутренние линии, метки, долевая и надсечки НЕ выгружаются: старый CLO 7.x превращает любую
 * лишнюю линию в отдельную деталь-квадратик. Всё это есть в DXF-AAMA.
 */
function exportDxfClo(placed: Placed[]): string {
  const L: string[] = [];
  const g = (code: number, value: string | number) => { L.push(String(code), String(value)); };
  const Y = (p: Point): Point => ({ x: p.x, y: -p.y });
  const names: string[] = [];
  placed.forEach((p, i) => {
    let n = translit(p.name).replace(/[^A-Za-z0-9_]/g, "_") || `piece${i + 1}`;
    if (names.includes(n)) n = `${n}_${i + 1}`;
    names.push(n);
  });
  const polys = placed.map(cloPolygon);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { poly } of polys) for (const p of poly) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }

  const layerNames = ["0", ...names, "GRAIN", "INTERNAL", "TEXT"];
  dxfSkeleton(g, { minX, minY, maxX, maxY }, false, layerNames.map((n, i): [string, number, string] => [n, i === 0 || n === "TEXT" ? 7 : n === "GRAIN" ? 8 : n === "INTERNAL" ? 3 : 5, "CONTINUOUS"]));

  g(0, "SECTION"); g(2, "ENTITIES");
  // Контур детали — LWPOLYLINE: старый CLO (7.x) принимает его, а замкнутую POLYLINE с вершинами и отдельные отрезки игнорирует
  // (проверено на тестовом файле: из четырёх способов записи открылся только этот)
  const lwpoly = (layer: string, pts: Point[], closed = true) => {
    g(0, "LWPOLYLINE"); g(8, layer); g(90, pts.length); g(70, closed ? 1 : 0);
    for (const p of pts) { g(10, f4(p.x)); g(20, f4(p.y)); }
  };
  placed.forEach((p, i) => {
    const cut = polys[i].poly;
    lwpoly(names[i], cut);
    // Внутренние линии, метки петель и пуговиц, долевую здесь не пишем: старый CLO (7.x) делает из любой линии, кроме контура,
    // отдельную деталь-квадратик (проверено на тестовых файлах). Всё это есть в DXF-AAMA — он открывается в CLO правильно.
    // одиночные точки построения в файл для CLO не пишем: объекты POINT программа показывает квадратами
    const c = Y(p.center);
    if (strictlyInside([c], cut, 1)) { g(0, "TEXT"); g(8, "TEXT"); g(10, f4(c.x)); g(20, f4(c.y - (p.labelH < LABEL_H ? 0 : 2))); g(30, 0); g(40, f4(p.labelH)); g(1, translit(p.label)); g(72, 1); g(11, f4(c.x)); g(21, f4(c.y - (p.labelH < LABEL_H ? 0 : 2))); g(31, 0); }
  });
  g(0, "ENDSEC");
  g(0, "EOF");
  return L.join("\n") + "\n";
}


// ---------------------------------------------------------------- DXF ANSI/AAMA (ASTM D6673)

/**
 * DXF в формате ANSI/AAMA (ASTM D6673): так выгружают лекала Lectra Modaris, Gerber, Optitex и принимают CLO3D, Marvelous Designer и др.
 * Устройство сверено с реальным файлом Modaris: R12, пустая секция TABLES; каждая деталь — отдельный BLOCK (имя «деталь-S_размер»),
 * в ENTITIES — INSERT с положением блока на листе и текстовый заголовок стиля. Единицы — миллиметры, Y вверх.
 * Слои: 1 — линия раскроя (с припуском; если припуска нет — линия шва), 14 — линия шва (при наличии припуска),
 * 2 — угловые точки, 3 — точки кривых, 4 — надсечки (POINT: z — длина в мм, 50 — угол направления внутрь детали),
 * 7 — долевая, 8 — внутренние линии, 13 — отверстия/точки построения. Подписи детали («Piece Name:», «Size:», «Quantity:» …) — TEXT на слое 1.
 * Точки идут по порядку обхода контура; у угловых точек, надсечек и концов внутренних линий — метка «# n» со своим номером
 * (в файлах Modaris это номер правила градации; у нас размер один, таблицы градации нет).
 */
function exportDxfAama(placed: Placed[]): string {
  const L: string[] = [];
  const g = (code: number, value: string | number) => { L.push(String(code).padStart(3, " "), String(value)); };
  const mm = (v: number) => (v * 10).toFixed(4);
  const names: string[] = [];
  placed.forEach((p, i) => {
    let n = translit(p.name).replace(/[^A-Za-z0-9_]/g, "_") || `piece${i + 1}`;
    if (names.includes(n)) n = `${n}_${i + 1}`;
    names.push(n);
  });

  // комментарии перед первой секцией, как в файлах Modaris
  for (const c of ["Version : StroyKroy", "DXF Mode : Rule", "Notch Superposition : No", "Notch Permutation : Same Tool", "Slidding Notch : No", "Curve Precision : Smooth", "Inter Notch Grading : No", "All Sizes Precision : No", "Export Tolerance : 1.000000"]) { g(999, c); }
  g(0, "SECTION"); g(2, "HEADER"); g(9, "$ACADVER"); g(1, "AC1009"); g(0, "ENDSEC");
  g(0, "SECTION"); g(2, "TABLES"); g(0, "ENDSEC");
  g(0, "SECTION"); g(2, "BLOCKS");

  const inserts: { name: string; x: number; y: number }[] = [];
  placed.forEach((p, i) => {
    const flip = (q: Point): Point => ({ x: q.x, y: -q.y }); // экран (Y вниз) → Y вверх, см
    const cut = removeLoops(simplifyRing(cutPolygon(p).map(flip), SIMPLIFY_TOL));
    const sew = p.allowance ? removeLoops(simplifyRing(stripClose(p.outline).map(flip), SIMPLIFY_TOL)) : null;
    // блок строим от левого нижнего угла линии раскроя; положение на листе записывается в INSERT
    const ox = Math.min(...cut.map((q) => q.x)), oy = Math.min(...cut.map((q) => q.y));
    const T = (q: Point): Point => ({ x: q.x - ox, y: q.y - oy });
    const blockName = `${names[i]}-S_1`;
    inserts.push({ name: blockName, x: ox, y: oy });
    g(0, "BLOCK"); g(8, "1"); g(2, blockName); g(10, "0.0000"); g(20, "0.0000"); g(70, 0);

    const poly = (layer: string, pts: Point[], closed: boolean) => {
      g(0, "POLYLINE"); g(8, layer); g(66, 1); g(70, closed ? 1 : 0);
      for (const q of pts) { const t = T(q); g(0, "VERTEX"); g(8, layer); g(10, mm(t.x)); g(20, mm(t.y)); g(42, "0.0000"); }
      g(0, "SEQEND");
    };
    const point = (layer: string, q: Point, extra?: [number, string][]) => {
      const t = T(q); g(0, "POINT"); g(8, layer); g(10, mm(t.x)); g(20, mm(t.y)); for (const [c, v] of extra ?? []) g(c, v);
    };
    const text = (layer: string, x: number, y: number, h: number, str: string) => { g(0, "TEXT"); g(8, layer); g(10, x.toFixed(4)); g(20, y.toFixed(4)); g(40, h.toFixed(4)); g(1, str); };

    // линии: шов (14), раскрой (1), внутренние (8) — порядок как в файлах Modaris
    const inners = p.inner.map((l) => simplifyLine(l.map(flip), SIMPLIFY_TOL)).filter((l) => l.length >= 2);
    if (sew) poly("14", sew, true);
    poly("1", cut, true);
    for (const l of inners) poly("8", l, false);
    // точки по порядку обхода контура, как в файлах Modaris: линия шва (14), затем линия раскроя (1); угловые — слой 2, точки кривых — слой 3
    const classify = (ring: Point[]) => ring.map((c, k) => {
      const prev = ring[(k - 1 + ring.length) % ring.length], next = ring[(k + 1) % ring.length];
      const a1 = Math.atan2(c.y - prev.y, c.x - prev.x), a2 = Math.atan2(next.y - c.y, next.x - c.x);
      let turn = Math.abs(a2 - a1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
      return { q: c, corner: turn > (25 * Math.PI) / 180 };
    });
    // метки «# n»: у каждой метки свой номер (у Modaris номер — это номер точки в таблице правил градации)
    let nid = 0;
    const labels: { layers: string[]; q: Point; id: number }[] = [];
    let grainIds: [number, number] | null = null;
    if (p.grain) grainIds = [++nid, ++nid];
    for (const [ring, layer] of [...(sew ? [[sew, "14"]] : []), [cut, "1"]] as [Point[], string][]) {
      for (const v of classify(ring)) {
        point(v.corner ? "2" : "3", v.q);
        if (v.corner) labels.push({ layers: ["2", layer], q: v.q, id: ++nid });
      }
    }
    // надсечки: точка на линии раскроя, длина (мм) и направление внутрь детали
    const ring = cutPolygon(p).map(flip);
    for (const n of p.notches) {
      if (n.length < 2) continue;
      const [s0, s1] = notchStem(n);
      const a = flip(s0), b = flip(s1);
      const da = Math.min(...ring.map((q, k) => ptSegDist(a, q, ring[(k + 1) % ring.length])));
      const db = Math.min(...ring.map((q, k) => ptSegDist(b, q, ring[(k + 1) % ring.length])));
      const [near, inward] = da <= db ? [a, b] : [b, a];
      // точка надсечки — на самой линии раскроя (ближайшая точка контура)
      let on = near, bestD = Infinity;
      for (let k = 0; k < ring.length; k++) {
        const u = ring[k], v = ring[(k + 1) % ring.length];
        const ex = v.x - u.x, ey = v.y - u.y, l2 = ex * ex + ey * ey || 1;
        const tt = Math.max(0, Math.min(1, ((near.x - u.x) * ex + (near.y - u.y) * ey) / l2));
        const q = { x: u.x + ex * tt, y: u.y + ey * tt }, d = dist(near, q);
        if (d < bestD) { bestD = d; on = q; }
      }
      const len = Math.max(5, dist(near, inward) * 10);
      point("4", on, [[30, len.toFixed(4)], [50, ((Math.atan2(inward.y - on.y, inward.x - on.x) * 180) / Math.PI).toFixed(4)]]);
      labels.push({ layers: ["4"], q: on, id: ++nid });
    }
    // внутренние линии: концы — угловые точки (слой 2, с меткой), промежуточные — точки кривой (слой 3)
    // Внутренние линии: концы и места излома (поворот больше 25°) — угловые точки с меткой (слой 2), плавные промежуточные — слой 3.
    // Если излом записать точкой кривой, CLO «сглаживает» линию сплайном: стрелка долевой и петли превращаются в длинные кривые.
    for (const l of inners) {
      l.forEach((q, k) => {
        let corner = k === 0 || k === l.length - 1;
        if (!corner) {
          const a = l[k - 1], b = l[k + 1];
          const a1 = Math.atan2(q.y - a.y, q.x - a.x), a2 = Math.atan2(b.y - q.y, b.x - q.x);
          let turn = Math.abs(a2 - a1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
          corner = turn > (25 * Math.PI) / 180;
        }
        point(corner ? "2" : "3", q);
        if (corner) labels.push({ layers: ["2", "8"], q, id: ++nid });
      });
    }
    // метки в том же порядке, что и у Modaris: долевая, затем точки
    const label = (layer: string, q: Point, id: number) => { const t = T(q); text(layer, t.x * 10, t.y * 10, 8, `# ${id}`); };
    if (p.grain && grainIds) {
      const ga = T(flip(p.grain[0])), gb = T(flip(p.grain[1]));
      text("7", ga.x * 10, ga.y * 10, 8, `# ${grainIds[0]}`);
      text("7", gb.x * 10, gb.y * 10, 8, `# ${grainIds[1]}`);
    }
    for (const lb of labels) for (const ly of lb.layers) label(ly, lb.q, lb.id);
    // подписи детали, как в файлах Modaris: под деталью
    const tx = 0, ty0 = -10;
    text("1", tx, ty0, 8, `Piece Name: ${names[i]}`);
    text("1", tx, ty0 - 10, 8, "Size: 1");
    text("1", tx, ty0 - 20, 8, `Quantity: ${p.count && p.count > 0 ? p.count : 1}`);
    text("1", tx, ty0 - 30, 8, "Annotation: ");
    text("1", tx, ty0 - 40, 8, "Category: ");
    if (p.grain) {
      const ga = T(flip(p.grain[0])), gb = T(flip(p.grain[1]));
      g(0, "LINE"); g(8, "7"); g(10, mm(ga.x)); g(20, mm(ga.y)); g(11, mm(gb.x)); g(21, mm(gb.y));
    }
    g(0, "ENDBLK");
  });
  g(0, "ENDSEC");

  g(0, "SECTION"); g(2, "ENTITIES");
  for (const it of inserts) { g(0, "INSERT"); g(8, "1"); g(2, it.name); g(10, mm(it.x)); g(20, mm(it.y)); }
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const head = ["Style Name: StroyKroy", `Creation Date: ${two(now.getDate())}-${two(now.getMonth() + 1)}-${now.getFullYear()}`, `Creation Time: ${two(now.getHours())}:${two(now.getMinutes())}`,
    "Author: StroyKroy", "Sample Size: 1", "Grade Rule Table: StroyKroy", "Units: METRIC"];
  head.forEach((h, k) => { g(0, "TEXT"); g(8, "1"); g(10, "-10.0000"); g(20, (12 + k * 10).toFixed(4)); g(40, "8.0000"); g(1, h); });
  g(0, "ENDSEC");
  g(0, "EOF");
  return L.join("\n") + "\n";
}

/**
 * Файл таблицы градации ANSI/AAMA (.rul) к DXF-AAMA. Выгружается один размер, поэтому правило одно — «# 1» с нулевым смещением.
 * CLO3D и другие программы читают DXF-AAMA вместе с .rul одного имени.
 */
export function exportAamaRule(): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  return [
    "ANSI/AAMA VERSION:V8R1 ",
    "AUTHOR: StroyKroy",
    `CREATION DATE: ${two(now.getDate())}-${two(now.getMonth() + 1)}-${now.getFullYear()}`,
    `CREATION TIME: ${two(now.getHours())}:${two(now.getMinutes())}`,
    "UNITS: METRIC",
    "GRADE RULE TABLE: StroyKroy",
    "NUMBER OF SIZES: 1",
    "SIZE LIST: 1",
    "SAMPLE SIZE: 1",
    "RULE: DELTA 1",
    "     0.0000,     0.0000",
    "END",
    "",
  ].join("\n");
}

// ==================================================================== PDF

const PT = 72 / 2.54; // пунктов PDF в сантиметре
const num = (x: number) => (Math.abs(x) < 1e-6 ? "0" : x.toFixed(2).replace(/\.?0+$/, ""));
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

type ToPage = (p: Point) => [number, number];

const ASCII_FALLBACK: Record<string, string> = { "→": "->", "←": "<-", "↓": "v", "↑": "^", "·": "-", "—": "-", "–": "-", "«": "\"", "»": "\"" };

/** Шрифты PDF: вшитый TrueType (русский текст) или стандартный Helvetica с транслитерацией. */
class FontKit {
  private faces: { font: TtfFont; ttf: Uint8Array; used: Map<number, number> }[] = [];
  readonly hasBold: boolean;
  constructor(private data?: PdfFontData) {
    if (data) {
      const mk = (ttf: Uint8Array) => ({ font: parseTtf(ttf), ttf, used: new Map<number, number>() });
      this.faces.push(mk(data.regular));
      this.hasBold = !!data.bold;
      if (data.bold) this.faces.push(mk(data.bold));
    } else this.hasBold = false;
  }
  get embedded() { return !!this.data; }
  private face(bold: boolean) { return this.faces[bold && this.hasBold ? 1 : 0]; }
  private ascii(t: string) { return translit([...t].map((ch) => ASCII_FALLBACK[ch] ?? ch).join("")); }
  width(bold: boolean, text: string, size: number): number {
    if (!this.data) return this.ascii(text).length * size * (bold ? 0.6 : 0.55);
    const f = this.face(bold).font;
    let w = 0;
    for (const ch of text) w += f.advance(f.glyphOf(ch.codePointAt(0)!));
    return (w / f.unitsPerEm) * size;
  }
  /** Строка для оператора Tj. */
  show(bold: boolean, text: string): string {
    if (!this.data) return `(${esc(this.ascii(text))}) Tj`;
    const fc = this.face(bold);
    let hex = "";
    for (const ch of text) {
      const cp = ch.codePointAt(0)!, g = fc.font.glyphOf(cp);
      if (g) fc.used.set(g, cp);
      hex += g.toString(16).padStart(4, "0");
    }
    return `<${hex}> Tj`;
  }
  /** Объекты вшитых шрифтов: дописывает в objs и возвращает тела объектов 3 и 4 (F1, F2). */
  emit(add: (body: string) => number): [string, string] | null {
    if (!this.data) return null;
    const bin = (u8: Uint8Array) => { let r = ""; for (let i = 0; i < u8.length; i += 8192) r += String.fromCharCode(...u8.subarray(i, i + 8192)); return r; };
    const tops = this.faces.map((fc, idx) => {
      const f = fc.font, k = 1000 / f.unitsPerEm;
      const name = `SKFont${idx === 0 ? "R" : "B"}`;
      const sub = f.subset(fc.used.keys());
      const packed = this.data!.deflate ? this.data!.deflate(sub) : sub;
      const file = add(`<< /Length ${packed.length} /Length1 ${sub.length}${this.data!.deflate ? " /Filter /FlateDecode" : ""} >>\nstream\n${bin(packed)}\nendstream`);
      const fd = add(`<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [${f.bbox.map((x) => Math.round(x * k)).join(" ")}] /ItalicAngle 0 /Ascent ${Math.round(f.ascent * k)} /Descent ${Math.round(f.descent * k)} /CapHeight ${Math.round(f.ascent * k * 0.73)} /StemV ${idx === 0 ? 80 : 140} /FontFile2 ${file} 0 R >>`);
      const gids = [...fc.used.keys()].sort((x, y) => x - y);
      const W = gids.map((g) => `${g} [${Math.round(f.advance(g) * k)}]`).join(" ");
      const cid = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${fd} 0 R /CIDToGIDMap /Identity /DW 600 /W [${W}] >>`);
      const hex4 = (n: number) => n.toString(16).padStart(4, "0");
      const pairs = gids.map((g) => `<${hex4(g)}> <${hex4(fc.used.get(g)!)}>`);
      let bf = "";
      for (let i = 0; i < pairs.length; i += 100) { const part = pairs.slice(i, i + 100); bf += `${part.length} beginbfchar\n${part.join("\n")}\nendbfchar\n`; }
      const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\n${bf}endcmap CMapName currentdict /CMap defineresource pop end end`;
      const tu = add(`<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`);
      return `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${tu} 0 R >>`;
    });
    return [tops[0], tops[1] ?? tops[0]];
  }
}

/** Одна надпись: левый нижний угол текста в (x, y) пунктов. */
const txt = (kit: FontKit, bold: boolean, size: number, x: number, y: number, s: string) =>
  `BT /F${bold ? 2 : 1} ${size} Tf ${num(x)} ${num(y)} Td ${kit.show(bold, s)} ET`;
/** Текст под произвольным углом (в координатах чертежа, ось Y вниз). */
const txtAngle = (kit: FontKit, bold: boolean, size: number, x: number, y: number, s: string, angleDeg: number) => {
  const a = (angleDeg * Math.PI) / 180;
  return `BT /F${bold ? 2 : 1} ${size} Tf ${Math.cos(a).toFixed(4)} ${(-Math.sin(a)).toFixed(4)} ${Math.sin(a).toFixed(4)} ${Math.cos(a).toFixed(4)} ${num(x)} ${num(y)} Tm ${kit.show(bold, s)} ET`;
};
/** Направление самой длинной стороны контура (угол в координатах чертежа, Y вниз). */
function longestEdgeAngle(poly: Point[]): number {
  let best = -1, deg = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len > best) { best = len; deg = (Math.atan2(dy, dx) * 180) / Math.PI; }
  }
  while (deg > 90) deg -= 180;
  while (deg <= -90) deg += 180;
  return deg;
}

/** Операторы PDF для всех деталей; toPage переводит сантиметры чертежа в пункты страницы. */
function drawOps(placed: Placed[], toPage: ToPage, kit: FontKit, seamLine = true, mono = false): string {
  const o: string[] = [];
  const path = (pts: Point[], close: boolean) => {
    pts.forEach((p, i) => { const [x, y] = toPage(p); o.push(`${num(x)} ${num(y)} ${i === 0 ? "m" : "l"}`); });
    if (close) o.push("h");
  };
  for (const p of placed) {
    const [r, g, b] = mono ? [0, 0, 0] : rgb(p.color);
    // линия реза (припуск) — сплошная: пунктир на производстве не годится
    if (p.allowance) { o.push(`q ${num(r)} ${num(g)} ${num(b)} RG ${seamLine ? 0.6 : 1.1} w`); path(p.allowance, true); o.push("S Q"); }
    o.push(`q ${num(r)} ${num(g)} ${num(b)} RG 0.5 w`);
    for (const l of p.inner) { path(l, false); o.push("S"); }
    o.push("Q");
    o.push(`q ${num(r)} ${num(g)} ${num(b)} rg ${num(r)} ${num(g)} ${num(b)} RG`);
    for (const ip of p.innerPoints) { const [x, y] = toPage(ip); o.push(`${num(x - 1.2)} ${num(y - 1.2)} 2.4 2.4 re f`); }
    o.push("Q");
    o.push(`q ${num(r)} ${num(g)} ${num(b)} RG 0.9 w`);
    for (const n of p.notches) { path(n, false); o.push("S"); }
    o.push("Q");
    if (p.grain) { o.push(`q ${num(r)} ${num(g)} ${num(b)} RG 0.6 w`); path(p.grain, false); o.push("S"); path(grainArrow(p.grain[0], p.grain[1]), false); o.push("S Q"); }
    if (seamLine || !p.allowance) { o.push(`q ${num(r)} ${num(g)} ${num(b)} RG 1.1 w`); path(p.outline, true); o.push("S Q"); }
    // надписи детали (нарисовать_текст): от своей точки, как на чертеже; нулевой высоты — скрыты (раскладка выключена)
    for (const t of p.texts) {
      if (!t.text.trim() || !(t.height > 0)) continue;
      const [x, y] = toPage(t.point), a = (-t.angle * Math.PI) / 180, c = Math.cos(a).toFixed(4), s = Math.sin(a).toFixed(4);
      o.push(`q ${num(r)} ${num(g)} ${num(b)} rg BT /F1 ${num(t.height * PT * 1.1)} Tf ${c} ${s} ${(-Math.sin(a)).toFixed(4)} ${c} ${num(x)} ${num(y)} Tm ${kit.show(false, t.text)} ET Q`);
    }
    const [tx, ty] = toPage({ x: p.center.x, y: p.center.y });
    // Один и тот же читаемый кегль для всех деталей (а не 24 pt у больших и
    // 11 pt у поясов). Подпись пишется по длинной стороне: у вертикальных
    // поясов — снизу вверх, у широких деталей — горизонтально.
    const xs = p.outline.map((q) => q.x), ys = p.outline.map((q) => q.y);
    const bw = (Math.max(...xs) - Math.min(...xs)) * PT, bh = (Math.max(...ys) - Math.min(...ys)) * PT;
    // У обтачки полочки подпись идёт вдоль её длинной стороны, даже если
    // длинная сторона наклонная. У остальных — по большей стороне габарита.
    const alongBackFacing = p.name.includes("ОБТАЧКА ГОРЛОВИНЫ ПЕРЕДА");
    const rot = alongBackFacing ? longestEdgeAngle(p.outline) : (bh > bw ? -90 : 0);
    const nSize0 = 15;
    // на мелкой детали подпись уменьшается, пока не поместится внутри
    const nSize = fitTextHeight(p.outline, p.center, rot, Math.max(p.label.length, ...p.marks.map((m) => m.length * 0.6)), nSize0 / PT, true) * PT;
    const cSize = nSize * 0.6;
    let nameLine: string, markLines: string;
    if (rot !== 0) {
      const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      const rotStart = (x0: number, y0: number): [number, number] => {
        const dx = x0 - tx, dy = y0 - ty;
        return [tx + dx * c + dy * s, ty - dx * s + dy * c];
      };
      const nameX0 = tx - kit.width(true, p.label, nSize) / 2;
      const nameY0 = ty + (p.marks.length ? 2 : -nSize * 0.3);
      const [nx, ny] = rotStart(nameX0, nameY0);
      nameLine = txtAngle(kit, true, nSize, nx, ny, p.label, rot);
      markLines = p.marks.map((m, k) => {
        const x0 = tx - kit.width(true, m, cSize) / 2, y0 = ty - (cSize + 4) * (k + 1);
        const [mx, my] = rotStart(x0, y0);
        return txtAngle(kit, true, cSize, mx, my, m, rot);
      }).join(" ");
    } else {
      nameLine = txt(kit, true, nSize, tx - kit.width(true, p.label, nSize) / 2, ty + (p.marks.length ? 2 : -nSize * 0.3), p.label);
      markLines = p.marks.map((m, k) => txt(kit, true, cSize, tx - kit.width(true, m, cSize) / 2, ty - (cSize + 4) * (k + 1), m)).join(" ");
    }
    o.push(`q ${num(r)} ${num(g)} ${num(b)} rg ${nameLine} ${markLines} Q`);
  }
  return o.join("\n");
}

/** 10-сантиметровая контрольная линия по ширине: по ней проверяют, что при печати не включено масштабирование. */
function rulerOps(x: number, y: number, kit: FontKit): string {
  const L = 10 * PT;
  return `q 0 0 0 RG 0.8 w ${num(x)} ${num(y)} m ${num(x + L)} ${num(y)} l S ${num(x)} ${num(y - 3)} m ${num(x)} ${num(y + 3)} l S ${num(x + L)} ${num(y - 3)} m ${num(x + L)} ${num(y + 3)} l S ${txt(kit, true, 12, x + L + 8, y - 4, "10 см по ширине (печать 100%)")} Q`;
}

/** То же по высоте: вертикальная линия 10 см, подпись повёрнута вдоль неё. */
function rulerVOps(x: number, yTop: number, kit: FontKit): string {
  const L = 10 * PT, yBot = yTop - L;
  const label = "10 см по высоте";
  const tw = kit.width(true, label, 12);
  const lab = `BT /F2 12 Tf 0 1 -1 0 ${num(x + 14)} ${num(yTop - L / 2 - tw / 2)} Tm ${kit.show(true, label)} ET`;
  return `q 0 0 0 RG 0.8 w ${num(x)} ${num(yTop)} m ${num(x)} ${num(yBot)} l S ${num(x - 3)} ${num(yTop)} m ${num(x + 3)} ${num(yTop)} l S ${num(x - 3)} ${num(yBot)} m ${num(x + 3)} ${num(yBot)} l S ${lab} Q`;
}

/** Крупный бледный знак по диагонали листа в трёх местах: виден на любом фрагменте, лежит под чертежом. */
function stampOps(w: number, h: number, text: string | undefined, kit: FontKit, light = false): string {
  if (!text) return "";
  const ang = Math.atan2(h, w) * 0.9; // вдоль диагонали листа
  const c = Math.cos(ang), sn = Math.sin(ang);
  const k = light ? 0.7 : 0.85; // на схеме сборки знак бледнее и мельче: там важнее сам чертёж
  const size = Math.max(14, Math.min(48, (Math.hypot(w, h) * 0.8) / Math.max(1, kit.width(true, text, 1)))) * k;
  const half = kit.width(true, text, size) / 2;
  const out: string[] = [];
  for (const fy of [0.2, 0.5, 0.8]) {
    const cx = w / 2, cy = h * fy;
    const x = cx - half * c + size * 0.3 * sn, y = cy - half * sn - size * 0.3 * c;
    out.push(`q ${light ? "0.93" : "0.9"} g BT /F2 ${num(size)} Tf ${c.toFixed(4)} ${sn.toFixed(4)} ${(-sn).toFixed(4)} ${c.toFixed(4)} ${num(x)} ${num(y)} Tm ${kit.show(true, text)} ET Q`);
  }
  return out.join("\n");
}

function buildPdf(pages: { w: number; h: number; content: string }[], title: string, kit: FontKit): Uint8Array {
  const objs: string[] = [];
  const add = (body: string) => { objs.push(body); return objs.length; };
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PAGES_PLACEHOLDER");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  let hexTitle = "FEFF";
  for (let i = 0; i < title.length; i++) hexTitle += title.charCodeAt(i).toString(16).padStart(4, "0");
  const infoNo = add(`<< /Title <${hexTitle}> /Producer (StroyKroy) >>`);
  const kids: number[] = [];
  const f2 = kit.embedded && !kit.hasBold ? 3 : 4;
  for (const pg of pages) {
    const contentNo = objs.length + 2;
    const pageNo = add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(pg.w)} ${num(pg.h)}] /Resources << /Font << /F1 3 0 R /F2 ${f2} 0 R >> >> /Contents ${contentNo} 0 R >>`);
    add(`<< /Length ${pg.content.length} >>\nstream\n${pg.content}\nendstream`);
    kids.push(pageNo);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  const tops = kit.emit(add);
  if (tops) { objs[2] = tops[0]; objs[3] = tops[1]; }

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xrefAt = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${infoNo} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff; // строки хранят байты (шрифт — двоичный)
  return bytes;
}

// ---------------------------------------------------------------- спецификация деталей

export interface SpecRow {
  name: string;
  /** Номер лекала: порядковый номер детали в построении при данном наборе параметров (тот же, что подписан на лекале). */
  mark: string;
  /** Сколько деталей кроить; «кд» в алгоритме нет — одна деталь. */
  count: number;
}
export interface SpecGroup { fabric: string; rows: SpecRow[] }

/** Сокращения полотен из алгоритмов → название в спецификации. Незнакомое полотно остаётся как записано. */
const FABRIC_TITLES: Record<string, string> = {
  "ОТ": "Основная ткань", "ОСН": "Основная ткань", "ОСНОВНАЯ ТКАНЬ": "Основная ткань", "ПСНОВНАЯ ТКАНЬ": "Основная ткань", "ОСНОВНОЙ ТКАНЬ": "Основная ткань",
  "ВХ": "Основная ткань верха", "ВЕРХ": "Основная ткань верха",
  "НМ": "Намелка", "НАМ": "Намелка", "НАМЕЛКА": "Намелка",
  "ШБ": "Шаблон", "ШАБЛОН": "Шаблон",
  "КЛ": "Клеевая прокладка", "КЛВ": "Клеевая прокладка", "КЛЕЕВАЯ": "Клеевая прокладка", "КЛЕЕВАЯ ПРОКЛАДКА": "Клеевая прокладка",
  "РБН": "Рибана", "РБ": "Рибана", "РИБАНА": "Рибана",
  "ПДК": "Подкладка", "ПДКЛ": "Подкладка", "ПОДКЛ": "Подкладка", "ПОДКЛАДКА": "Подкладка",
};
const NO_FABRIC = "Материал не указан";

/** Подпись под названием детали: «2 дт» («кд» в алгоритме нет — одна деталь), тип ткани и размер. */
function pieceMarks(pc: Piece, size?: string): string[] {
  if (pc.labelExact) {
    // Подпись один в один с исходного образца: служебная строка, размер и
    // материал. Технологические заметки рисуются отдельными текстами у срезов.
    return [
      ...(pc.labelHeader ? [pc.labelHeader] : []),
      ...(size ? [size] : []),
      ...(pc.labelMaterial ? [pc.labelMaterial] : []),
    ];
  }
  const fabrics = fabricParts(pc.fabric === undefined || pc.fabric === null ? "" : String(pc.fabric)).map((x, i) => (i === 0 ? x.title : x.title[0].toLowerCase() + x.title.slice(1)));
  return [`${pc.count && pc.count > 0 ? pc.count : 1} дт`, ...(fabrics.length ? [fabrics.join(" + ")] : []), ...(size ? [size] : [])];
}

/** Полотна детали: «ВХ1_1дт+КЛ» → основная ткань верха 1 и клеевая прокладка. Хвост «_2дт» — число деталей из этого полотна. */
function fabricParts(raw: string): { title: string; count?: number }[] {
  const parts: { title: string; count?: number }[] = [];
  for (const part of raw.split(/[+/]/)) { // «/» — полотно записано в алгоритме дважды
    const tail = /_(\d+)дт/i.exec(part);
    const code = part.trim().replace(/_\d+дт.*$/i, ""), up = code.toUpperCase();
    const numbered = /^(.*?)(\d+)$/.exec(up);
    // ВХ1, ВХ2 — разные ткани верха, среди них может быть отделочная: «основной» такую не называем
    const title = FABRIC_TITLES[up] ?? (numbered?.[1] === "ВХ" ? `Ткань верха ${numbered[2]}` : numbered && FABRIC_TITLES[numbered[1]] ? `${FABRIC_TITLES[numbered[1]]} ${numbered[2]}` : code);
    if (title && !parts.some((x) => x.title === title)) parts.push({ title, count: tail ? Number(tail[1]) : undefined });
  }
  return parts;
}

/**
 * Детали по материалам (как в спецификации ТУ): порядок и номера лекал — как в построении; каждое лекало — своя строка.
 * Лекало из нескольких полотен входит в раздел каждого полотна; число деталей в разделе — из хвоста «_2дт», иначе из «кд», иначе одна.
 */
export function pieceSpec(pieces: Piece[]): SpecGroup[] {
  const groups = new Map<string, SpecRow[]>();
  pieces.forEach((p, i) => {
    const raw = p.fabric === undefined || p.fabric === null ? "" : String(p.fabric).trim();
    const parts = fabricParts(raw);
    const kd = typeof p.count === "number" && Number.isFinite(p.count) ? p.count : undefined;
    for (const { title, count } of parts.length ? parts : [{ title: NO_FABRIC, count: undefined }]) {
      const rows = groups.get(title) ?? [];
      groups.set(title, rows);
      rows.push({ name: p.name, mark: String(i + 1), count: (parts.length > 1 ? count ?? kd : kd ?? count) ?? 1 });
    }
  });
  return [...groups].map(([fabric, rows]) => ({ fabric, rows })).sort((a, b) => fabricRank(a.fabric) - fabricRank(b.fabric));
}

/** Порядок разделов: основная ткань, вторая и третья основная, отделочные (рибана, подкладка и др.), клеевая, намелка и шаблоны. */
function fabricRank(title: string): number {
  if (title === NO_FABRIC) return 5;
  if (/^Основная ткань( верха)?( 1)?$/.test(title)) return 0;
  if (title.startsWith("Основная ткань") || title.startsWith("Ткань верха")) return 1;
  if (title.startsWith("Клеевая")) return 3;
  if (title === "Намелка" || title === "Шаблон") return 4;
  return 2;
}

/** Спецификация деталей: таблица на листах A4 (наименование и количество, по материалам). */
export function exportSpecPdf(pieces: Piece[], opts: ExportOptions = {}): Uint8Array {
  if (pieces.length === 0) throw new Error("Нет деталей для спецификации — запишите деталь оператором writePiece.");
  const kit = new FontKit(opts.font);
  const W = 21 * PT, H = 29.7 * PT, X0 = 2 * PT, X1 = W - 1.5 * PT;
  const specs = pieceSpec(pieces);
  const xName = X0 + 1.2 * PT, xCount = X1 - 3 * PT, xMark = xCount - 2.4 * PT; // границы колонок: №, наименование, номер лекала, количество
  const SIZE = 10.5, LINE = SIZE * 1.3, PAD = 5, BOTTOM = 2 * PT;
  const pages: string[][] = [];
  let y = 0;
  let o: string[] = [];
  const centered = (bold: boolean, size: number, cx: number, yy: number, s: string) => txt(kit, bold, size, cx - kit.width(bold, s, size) / 2, yy, s);
  const box = (top: number, h: number, cols: boolean, fill = false) => {
    if (fill) o.push(`q 0.92 g ${num(X0)} ${num(top - h)} ${num(X1 - X0)} ${num(h)} re f Q`);
    o.push(`${num(X0)} ${num(top - h)} ${num(X1 - X0)} ${num(h)} re S`);
    if (cols) for (const x of [xName, xMark, xCount]) o.push(`${num(x)} ${num(top)} m ${num(x)} ${num(top - h)} l S`);
  };
  const newPage = () => {
    o = [stampOps(W, H, opts.stamp, kit), "0.6 w"];
    pages.push(o);
    y = H - 1.5 * PT;
    if (pages.length === 1) {
      o.push(centered(true, 13, W / 2, y - 13, "СПЕЦИФИКАЦИЯ ДЕТАЛЕЙ"));
      y -= 20;
      if (opts.title) { o.push(centered(false, 10, W / 2, y - 12, opts.title)); y -= 16; }
      y -= 8;
    }
    const hh = LINE * 2 + PAD * 2;
    box(y, hh, true, true);
    const mid = y - hh / 2 - SIZE * 0.35;
    o.push(centered(true, SIZE, (X0 + xName) / 2, mid, "№"));
    o.push(centered(true, SIZE, (xName + xMark) / 2, mid, "Наименование деталей"));
    o.push(centered(true, SIZE, (xMark + xCount) / 2, mid + LINE / 2, "Номер"));
    o.push(centered(true, SIZE, (xMark + xCount) / 2, mid - LINE / 2, "лекала"));
    o.push(centered(true, SIZE, (xCount + X1) / 2, mid + LINE / 2, "Количество"));
    o.push(centered(true, SIZE, (xCount + X1) / 2, mid - LINE / 2, "деталей"));
    y -= hh;
  };
  /** Разбивка текста по словам под ширину колонки; слишком длинное слово режется. */
  const wrap = (bold: boolean, s: string, width: number): string[] => {
    const out: string[] = [];
    let cur = "";
    for (const word of s.split(/\s+/)) {
      let w = word;
      while (kit.width(bold, w, SIZE) > width) {
        let n = w.length - 1;
        while (n > 1 && kit.width(bold, w.slice(0, n), SIZE) > width) n--;
        if (cur) { out.push(cur); cur = ""; }
        out.push(w.slice(0, n));
        w = w.slice(n);
      }
      if (cur && kit.width(bold, cur + " " + w, SIZE) > width) { out.push(cur); cur = w; }
      else cur = cur ? cur + " " + w : w;
    }
    if (cur) out.push(cur);
    return out;
  };
  newPage();
  let no = 0;
  for (const g of specs) {
    const head = wrap(true, g.fabric, X1 - X0 - 2 * PAD);
    const headH = head.length * LINE + PAD * 2;
    const firstLines = wrap(false, g.rows[0]?.name ?? "", xMark - xName - 2 * PAD).length;
    if (y - headH - (firstLines * LINE + PAD * 2) < BOTTOM) newPage(); // заголовок материала не остаётся внизу листа один
    box(y, headH, false, true);
    head.forEach((l, i) => o.push(centered(true, SIZE, (X0 + X1) / 2, y - PAD - SIZE - i * LINE, l)));
    y -= headH;
    for (const r of g.rows) {
      const lines = wrap(false, r.name, xMark - xName - 2 * PAD);
      const h = lines.length * LINE + PAD * 2;
      if (y - h < BOTTOM) newPage();
      no++;
      box(y, h, true);
      o.push(centered(false, SIZE, (X0 + xName) / 2, y - PAD - SIZE, String(no)));
      lines.forEach((l, i) => o.push(txt(kit, false, SIZE, xName + PAD, y - PAD - SIZE - i * LINE, l)));
      o.push(centered(false, SIZE, (xMark + xCount) / 2, y - PAD - SIZE, r.mark));
      o.push(centered(false, SIZE, (xCount + X1) / 2, y - PAD - SIZE, String(r.count)));
      y -= h;
    }
  }
  const content = pages.map((pg, i) => [...pg, pages.length > 1 ? centered(false, 9, W / 2, 1 * PT, `Лист ${i + 1} из ${pages.length}`) : ""].join("\n"));
  return buildPdf(content.map((c) => ({ w: W, h: H, content: c })), opts.title ?? "Спецификация деталей", kit);
}

/** PDF в натуральную величину на одном листе по размеру деталей (для плоттера или печати на заказ). */
export function exportPdf(pieces: Piece[], opts: ExportOptions = {}): Uint8Array {
  const kit = new FontKit(opts.font);
  const { placed } = placePieces(pieces, opts);
  const b = boundsOf(placed);
  const mg = 1.5; // поле, см
  const wCm = b.maxX - b.minX + 2 * mg, hCm = b.maxY - b.minY + 2 * mg + 1.5;
  const w = wCm * PT, h = hCm * PT;
  if (w > 14400 || h > 14400) throw new Error("Детали не помещаются на одном листе PDF (больше 5 м) — используйте PDF по листам A4.");
  const toPage: ToPage = (p) => [(p.x - b.minX + mg) * PT, h - (p.y - b.minY + mg + 1.5) * PT];
  const head = `q 0.3 g ${txt(kit, false, 8, mg * PT, h - 0.9 * PT, `${opts.title ?? "СтройКрой"} · в натуральную величину 1:1`)} Q`;
  const vr = hCm >= 14 ? rulerVOps(w - 0.8 * PT, h - 2 * PT, kit) : "";
  const content = [stampOps(w, h, opts.stamp, kit), head, drawOps(placed, toPage, kit, opts.seamLine !== false, opts.mono === true), rulerOps(mg * PT, 0.8 * PT, kit), vr].join("\n");
  return buildPdf([{ w, h, content }], opts.title ?? "StroyKroy", kit);
}

/**
 * PDF для рулонного плоттера: ширина страницы = ширина печати (plotterWidth, см; по умолчанию 91,1; внутри запас по 5 мм), длина страницы — по чертежу, детали уложены рядами.
 * Если деталь шире печати, чертёж режется на вертикальные полосы: каждая — своя страница с рамкой-линией склейки.
 */
export function exportPdfRoll(pieces: Piece[], opts: ExportOptions = {}): Uint8Array {
  const kit = new FontKit(opts.font);
  const RW = opts.plotterWidth && opts.plotterWidth > 0 ? opts.plotterWidth : 91.1; // ширина печати = ширина страницы
  const mg = 0.2, PRW = RW - 2 * mg, usable = PRW; // 2 мм запаса внутри страницы — как просили для раскладки
  const placed = placeWith(pieces, opts, arrangeForRoll(pieces, { ...opts, usable }).transforms);
  const b = boundsOf(placed);
  const W = b.maxX - b.minX;
  const n = Math.max(1, Math.ceil(W / usable - 1e-9));
  const pb = placed.map((pl) => boundsOf([pl]));
  const PW = RW * PT;
  const pages: { w: number; h: number; content: string }[] = [];
  const LEN = opts.plotterLength && opts.plotterLength > 0 ? opts.plotterLength : 0;
  const lu = LEN ? Math.max(5, LEN - 2 * mg - 1.5) : 0; // рабочая длина страницы фиксированной длины, см
  for (let k = 0; k < n; k++) {
    const x0 = n === 1 ? b.minX : b.minX + k * usable, x1 = n === 1 ? b.maxX : Math.min(b.maxX, x0 + usable);
    const inBand = n === 1 ? pb : pb.filter((q) => q.maxX >= x0 && q.minX <= x1);
    if (!inBand.length) continue;
    const by0 = Math.min(...inBand.map((q) => q.minY)), by1 = Math.max(...inBand.map((q) => q.maxY));
    const m = LEN ? Math.max(1, Math.ceil((by1 - by0) / lu - 1e-9)) : 1;
    for (let j = 0; j < m; j++) {
      const y0 = LEN ? by0 + j * lu : by0, y1 = LEN ? Math.min(by1, y0 + lu) : by1;
      // заданная длина — наибольшая: лист кончается там, где кончаются детали, пустой хвост не печатаем
      const hCm = Math.max(y1 - y0 + 2 * mg, LEN ? Math.min(LEN, 14) : 14);
      if (hCm * PT > 14400) throw new Error("Длина страницы больше 5 м — не помещается в PDF. Задайте длину до 500 см.");
      const PH = hCm * PT;
      // чертёж прижат к левому полю печати и к верху страницы (под строкой заголовка)
      const toPage: ToPage = (p) => [(p.x - x0 + mg) * PT, PH - (p.y - y0 + mg) * PT];
      const cut = n > 1 || m > 1;
      const clip = cut ? `q ${num(mg * PT)} 0 ${num((x1 - x0) * PT)} ${num(PH)} re W n` : "q";
      const clipY = cut ? `q ${num(mg * PT)} ${num(PH - (y1 - y0 + mg + 1.5) * PT)} ${num((x1 - x0) * PT)} ${num((y1 - y0) * PT)} re W n` : "q";
      const fr = cut ? `q 0.6 G 0.4 w [6 3 1 3] 0 d ${num(mg * PT)} ${num(PH - (y1 - y0 + mg + 1.5) * PT)} ${num((x1 - x0) * PT)} ${num((y1 - y0) * PT)} re S Q` : "";
      void clip;
      const part = cut ? ` · часть ${pages.length + 1}` : "";
      const label = `${opts.title ?? "СтройКрой"} · печать ${Math.round(RW * 10)} мм · 1:1${part}`;
      const content = [stampOps(PW, PH, opts.stamp, kit), clipY, drawOps(placed, toPage, kit, opts.seamLine !== false, opts.mono === true), "Q", fr].join("\n");
      pages.push({ w: PW, h: PH, content });
    }
  }
  return buildPdf(pages, opts.title ?? "StroyKroy", kit);
}

/** Размеры листов в пунктах (1 пт = 1/72 дюйма): A4, A3, A0 — книжная ориентация. */
export const PDF_SHEETS = {
  A4: { w: 595.276, h: 841.89 },
  A3: { w: 841.89, h: 1190.551 },
  A0: { w: 2383.937, h: 3370.394 },
} as const;
export type PdfSheet = keyof typeof PDF_SHEETS;

/** Круг радиусом r вокруг (cx, cy) четырьмя кривыми: для номера детали на схеме сборки. */
function circleOps(cx: number, cy: number, r: number): string {
  const k = 0.5523 * r;
  return [
    `${num(cx + r)} ${num(cy)} m`,
    `${num(cx + r)} ${num(cy + k)} ${num(cx + k)} ${num(cy + r)} ${num(cx)} ${num(cy + r)} c`,
    `${num(cx - k)} ${num(cy + r)} ${num(cx - r)} ${num(cy + k)} ${num(cx - r)} ${num(cy)} c`,
    `${num(cx - r)} ${num(cy - k)} ${num(cx - k)} ${num(cy - r)} ${num(cx)} ${num(cy - r)} c`,
    `${num(cx + k)} ${num(cy - r)} ${num(cx + r)} ${num(cy - k)} ${num(cx + r)} ${num(cy)} c`,
  ].join(" ");
}

/** Разбивка строки по словам под ширину в пунктах (для пояснений на схеме сборки). */
function wrapText(kit: FontKit, bold: boolean, s: string, size: number, width: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const word of s.split(/\s+/)) {
    if (!word) continue;
    if (cur && kit.width(bold, cur + " " + word, size) > width) { out.push(cur); cur = word; }
    else cur = cur ? cur + " " + word : word;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Первый лист PDF по листам — схема сборки: весь чертёж уменьшенно, с сеткой листов и их номерами.
 * Без него на первом листе виден только кусок детали, и непонятно, что это за изделие и как листы склеиваются.
 */
function overviewPage(placed: Placed[], opts: ExportOptions, g: {
  PW: number; PH: number; nx: number; ny: number; tw: number; th: number; x0: number; y0: number;
  sheets: number; sheet: PdfSheet; skipped: boolean[][];
}, kit: FontKit): { w: number; h: number; content: string } {
  const { PW, PH, nx, ny } = g;
  const mg = 1 * PT;
  const o: string[] = [stampOps(PW, PH, opts.stamp, kit, true)];
  const head = `Схема сборки${opts.title ? " · " + opts.title : ""}`;
  // длинное название изделия переносим, а не обрезаем краем страницы
  const headLines = wrapText(kit, true, head, 15, PW - 2 * mg);
  headLines.forEach((line, i) => o.push(`q 0 0 0 rg ${txt(kit, true, 15, mg, PH - mg - 18 - i * 18, line)} Q`));
  const sub = `Листов ${g.sheets} по ${g.sheet}: ${nx} в ряд, ${ny} ${ny === 1 ? "ряд" : "ряда"}. Клетка = один лист, его номер «строка-столбец» напечатан на самом листе.`
    + (opts.size ? ` Размер ${opts.size}.` : "");
  const subLines = wrapText(kit, false, sub, 9.5, PW - 2 * mg);
  const subTop = PH - mg - 18 - headLines.length * 18 - 4;
  subLines.forEach((line, i) => o.push(`q 0.35 g ${txt(kit, false, 9.5, mg, subTop - i * 11, line)} Q`));

  // пояснения под схемой (считаются до геометрии: от их числа зависит, сколько места остаётся чертежу)
  const lines: string[] = [placed.map((p, i) => `${i + 1} — ${p.name}`).join(" · ")];
  lines.push("Печать: масштаб 100% (не «по размеру страницы»), поля не отключать — иначе склейка не совпадёт.");
  lines.push("Склейка: клейте по рамке — линии рамок соседних листов должны совпасть, детали на стыке не перекрываются.");
  lines.push("Клетки «не печатать» — там нет чертежа, и в файле их нет: лишнюю бумагу тратить не нужно. Лист, попавший внутрь детали, печатать обязательно — иначе в склейке будет дыра. Этот лист — справочный, в склейке не участвует.");
  const legend = lines.flatMap((line) => wrapText(kit, false, line, 9.5, PW - 2 * mg));
  const legendH = legend.length * 11.5;

  const boxX = mg, boxW = PW - 2 * mg;
  const boxTop = subTop - subLines.length * 11 - 8;
  const boxBot = mg + 8;
  const boxH = Math.max(60, boxTop - boxBot);
  const GW = nx * g.tw, GH = ny * g.th;
  // под пояснения оставляем их высоту: схема не должна выдавить текст за нижний край
  const s = Math.min(boxW / GW, Math.max(120, boxH - 26 - legendH) / GH), wPt = GW * s, hPt = GH * s;
  // чертёж с пояснениями — одним блоком по центру свободного места: сверху заголовок, снизу поле
  const blockH = hPt + 26 + legendH;
  const X = boxX + (boxW - wPt) / 2, Ytop = boxTop - Math.max(0, (boxH - blockH) / 2);
  const toP = (p: Point): [number, number] => [X + (p.x - g.x0) * s, Ytop - (p.y - g.y0) * s];

  // детали — как в полном размере: линия раскроя (с припуском, если он есть) тонко, шов толще, заливка светлая
  for (const p of placed) {
    const [r, gr, b] = rgb(p.color);
    const tint = (c: number) => 1 - (1 - c) * 0.2;
    const poly = (pts: Point[]) => pts.map((q): [number, number] => toP(q)).map(([x, y], i) => `${num(x)} ${num(y)} ${i === 0 ? "m" : "l"}`).join(" ") + " h";
    const cut = p.allowance && p.allowance.length >= 3 ? p.allowance : null;
    if (cut) o.push(`q ${num(tint(r))} ${num(tint(gr))} ${num(tint(b))} rg ${num(r)} ${num(gr)} ${num(b)} RG 0.6 w ${poly(cut)} B Q`);
    if (p.outline.length >= 3) {
      const fill = cut ? "" : `q ${num(tint(r))} ${num(tint(gr))} ${num(tint(b))} rg ${poly(p.outline)} f Q `;
      o.push(`${fill}q ${num(r)} ${num(gr)} ${num(b)} RG 1 w ${poly(p.outline)} S Q`);
    }
  }
  // сетка листов и их номера
  const grid: string[] = [];
  for (let c = 1; c < nx; c++) { const x = X + c * g.tw * s; grid.push(`${num(x)} ${num(Ytop)} m ${num(x)} ${num(Ytop - hPt)} l`); }
  for (let r = 1; r < ny; r++) { const y = Ytop - r * g.th * s; grid.push(`${num(X)} ${num(y)} m ${num(X + wPt)} ${num(y)} l`); }
  if (grid.length) o.push(`q 0.55 G 0.7 w [3 2] 0 d ${grid.join(" ")} S Q`);
  o.push(`q 0.2 G 0.9 w ${num(X)} ${num(Ytop - hPt)} ${num(wPt)} ${num(hPt)} re S Q`);
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
    const skip = g.skipped[r]?.[c] === true;
    const t = `Лист ${r + 1}-${c + 1}${skip ? " · не печатать" : ""}`;
    o.push(`q ${skip ? "0.6" : "0.45"} g ${txt(kit, false, 7.5, X + c * g.tw * s + 3, Ytop - r * g.th * s - 9, t)} Q`);
    if (skip) {
      // клетку, которую печатать не нужно, перечёркиваем — как на бумаге карандашом
      const x0c = X + c * g.tw * s, y0c = Ytop - (r + 1) * g.th * s;
      const x1c = X + (c + 1) * g.tw * s, y1c = Ytop - r * g.th * s;
      o.push(`q 0.78 G 0.8 w ${num(x0c + 2)} ${num(y0c + 2)} m ${num(x1c - 2)} ${num(y1c - 2)} l ${num(x0c + 2)} ${num(y1c - 2)} m ${num(x1c - 2)} ${num(y0c + 2)} l S Q`);
    }
  }
  // номера деталей — те же, что в списке под схемой
  const R = Math.max(5, Math.min(9, s * 0.9));
  placed.forEach((p, i) => {
    const [r2, gr2, b2] = rgb(p.color);
    const [x, y] = toP(p.center);
    const no = String(i + 1), size = R * 1.25;
    o.push(`q ${num(r2)} ${num(gr2)} ${num(b2)} rg ${circleOps(x, y, R)} f Q`);
    o.push(`q 1 g ${txt(kit, true, size, x - kit.width(true, no, size) / 2, y - size * 0.35, no)} Q`);
  });

  // пояснения сразу под схемой
  let y = Ytop - hPt - 20;
  for (const part of legend) {
    o.push(`q 0.25 g ${txt(kit, false, 9.5, mg, y - 9.5, part)} Q`);
    y -= 11.5;
  }
  return { w: PW, h: PH, content: o.join("\n") };
}

/** PDF по листам заданного формата: детали в натуральную величину, лист за листом, рамка листа — линия склейки; печатаются все листы сетки. */
export function exportPdfSheets(pieces: Piece[], sheet: PdfSheet, opts: ExportOptions = {}): Uint8Array {
  const kit = new FontKit(opts.font);
  const { placed } = placePieces(pieces, opts);
  const b = boundsOf(placed);
  const PW = PDF_SHEETS[sheet].w, PH = PDF_SHEETS[sheet].h, mgPt = 1 * PT;
  const tw = (PW - 2 * mgPt) / PT, th = (PH - 2 * mgPt) / PT; // печатная область листа, см
  const overlap = 0; // рамки соседних листов стыкуются вплотную: клеить по рамке, совмещая линии рамок, детали не удлиняются
  const x0 = b.minX - 0.5, y0 = b.minY - 0.5;
  const W = b.maxX - b.minX + 1, H = b.maxY - b.minY + 1;
  const nx = Math.max(1, Math.ceil((W - overlap) / (tw - overlap))), ny = Math.max(1, Math.ceil((H - overlap) / (th - overlap)));

  // отрезки для проверки «в листе что-то есть»
  const segs: [Point, Point][] = [];
  const addPoly = (pts: Point[]) => { for (let i = 1; i < pts.length; i++) segs.push([pts[i - 1], pts[i]]); };
  for (const p of placed) { addPoly(p.outline); if (p.allowance) addPoly(p.allowance); p.inner.forEach(addPoly); p.notches.forEach(addPoly); if (p.grain) addPoly(p.grain); }
  const hits = (rx0: number, ry0: number, rx1: number, ry1: number) =>
    segs.some(([a, c]) => Math.max(a.x, c.x) >= rx0 && Math.min(a.x, c.x) <= rx1 && Math.max(a.y, c.y) >= ry0 && Math.min(a.y, c.y) <= ry1);

  // «нужен ли лист»: чертёж проходит через клетку ИЛИ клетка лежит внутри детали.
  // Лист без линий, но внутри детали, печатать обязательно: иначе при склейке в детали дыра.
  const cutPolys = placed.map((p) => (p.allowance && p.allowance.length >= 3 ? p.allowance : p.outline)).filter((poly) => poly.length >= 3);
  const insideAnyPiece = (x: number, y: number) => cutPolys.some((poly) => insidePoly({ x, y }, poly));
  const tileUsed = (tx: number, ty: number) =>
    hits(tx, ty, tx + tw, ty + th) ||
    [[tx, ty], [tx + tw, ty], [tx, ty + th], [tx + tw, ty + th], [tx + tw / 2, ty + th / 2]].some(([x, y]) => insideAnyPiece(x, y));

  const tiles: { r: number; c: number }[] = [];
  const skipped: boolean[][] = Array.from({ length: ny }, () => Array.from({ length: nx }, () => false));
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
    const tx = x0 + c * (tw - overlap), ty = y0 + r * (th - overlap);
    // листы без чертежа и вне деталей в файл не попадают: иначе покупатель печатает пустую бумагу
    if (tileUsed(tx, ty)) tiles.push({ r, c });
    else skipped[r][c] = true;
  }
  if (!tiles.length) tiles.push({ r: 0, c: 0 }); // страховка: пустой PDF хуже, чем один лист
  const total = tiles.length;
  // схема сборки нужна, когда клеток в сетке больше одной: по ней видно, какие листы печатать
  const withOverview = nx * ny > 1;
  const pageTotal = total + (withOverview ? 1 : 0);
  const pageNo = (idx: number) => idx + (withOverview ? 2 : 1);
  const sheetPages = tiles.map(({ r, c }, idx) => {
    const tx = x0 + c * (tw - overlap), ty = y0 + r * (th - overlap);
    const toPage: ToPage = (p) => [mgPt + (p.x - tx) * PT, PH - mgPt - (p.y - ty) * PT];
    const clip = `q ${num(mgPt)} ${num(mgPt)} ${num(tw * PT)} ${num(th * PT)} re W n`;
    const frame = `q 0.6 G 0.4 w ${num(mgPt)} ${num(mgPt)} ${num(tw * PT)} ${num(th * PT)} re S Q`;
    // подсказки «куда какой лист» — в полях, а не поверх чертежа: на 1-м листе и так не видно, что это
    const NAV = 9;
    const navGray = 0.45;
    const horiz = [c > 0 ? `← ${r + 1}-${c}` : "", c < nx - 1 ? `${r + 1}-${c + 2} →` : ""].filter(Boolean).join("   ");
    const vert = [r > 0 ? `↑ ${r}-${c + 1}` : "", r < ny - 1 ? `↓ ${r + 2}-${c + 1}` : ""].filter(Boolean).join("   ");
    const vertW = vert ? kit.width(true, vert, NAV) : 0;
    const labelParts = [`Лист ${r + 1}-${c + 1}`, `стр. ${pageNo(idx)} из ${pageTotal}`, "печатать 100%", opts.title ?? ""];
    const labelMax = PW - 2 * mgPt - (vertW ? vertW + 16 : 0);
    let label = labelParts.filter(Boolean).join(" · ");
    while (kit.width(true, label, 10) > labelMax && labelParts.length > 3) { labelParts.splice(labelParts.length - 1, 1); label = labelParts.filter(Boolean).join(" · "); }
    const navOps = [horiz ? txt(kit, true, NAV, PW - mgPt - kit.width(true, horiz, NAV), mgPt - 13, horiz) : "", vert ? txt(kit, true, NAV, PW - mgPt - vertW, PH - mgPt + 6, vert) : ""].filter(Boolean).join(" ");
    // крупный бледный номер страницы: помогает найти лист в стопке, но не спорит с чертежом
    const bigNo = String(pageNo(idx)), bigSize = Math.min(PW, PH) * 0.3;
    const bigX = PW / 2 - kit.width(true, bigNo, bigSize) / 2, bigY = PH / 2 - bigSize * 0.35;
    const pageStamp = `q 0.94 g ${txt(kit, true, bigSize, bigX, bigY, bigNo)} Q`;
    const content = [
      stampOps(PW, PH, opts.stamp, kit), pageStamp, clip, drawOps(placed, toPage, kit, opts.seamLine !== false, opts.mono === true), "Q", frame,
      `q 0.3 g ${txt(kit, true, 10, mgPt, PH - mgPt + 16, label)} Q`,
      navOps ? `q ${num(navGray)} g ${navOps} Q` : "",
      rulerOps(mgPt, 8, kit),
      rulerVOps(PW - 20, PH - mgPt - 6, kit),
    ].filter(Boolean).join("\n");
    return { w: PW, h: PH, content };
  });
  const pages = withOverview
    ? [overviewPage(placed, opts, { PW, PH, nx, ny, tw, th, x0, y0, sheets: total, sheet, skipped }, kit), ...sheetPages]
    : sheetPages;
  return buildPdf(pages, opts.title ?? "StroyKroy", kit);
}

/** PDF по листам A4 — домашний принтер. */
export function exportPdfA4(pieces: Piece[], opts: ExportOptions = {}): Uint8Array { return exportPdfSheets(pieces, "A4", opts); }
/** PDF по листам A3 — печать в копицентре или на офисном принтере A3. */
export function exportPdfA3(pieces: Piece[], opts: ExportOptions = {}): Uint8Array { return exportPdfSheets(pieces, "A3", opts); }
/** PDF по листам A0 — широкоформатный плоттер (чаще всего деталям хватает одного листа). */
export function exportPdfA0(pieces: Piece[], opts: ExportOptions = {}): Uint8Array { return exportPdfSheets(pieces, "A0", opts); }

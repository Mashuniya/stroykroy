/**
 * Готовые плоские горловины для наложения на основу.
 * Форма фиксированная; координаты — в долях ширины/высоты основы (под JBD/WLN41).
 * Слой: белая заливка области горловины (закрывает старую) + чёрная линия новой.
 */
export interface NecklineShape {
  id: string;
  title: string;
  /** Глубина в долях высоты основы. */
  depth: number;
}

export const NECKLINES: NecklineShape[] = [
  { id: "round", title: "Круглая", depth: 0.16 },
  { id: "v", title: "V-образная", depth: 0.20 },
  { id: "square", title: "Квадратная", depth: 0.16 },
  { id: "boat", title: "Лодочка", depth: 0.10 },
];

const X0 = 0.285;
const X1 = 0.708;
const BOTTOM = 0.24;

/** SVG-слой горловины в размере основы (прозрачный фон, белая заливка, чёрная линия). */
export function necklineLayerSvg(w: number, h: number, shape: NecklineShape, view: "front" | "back" = "front"): string {
  const x0 = X0 * w, x1 = X1 * w, mid = (x0 + x1) / 2;
  // спинка обычно менее глубокая, чем перед
  const depth = shape.depth * h * (view === "back" ? 0.8 : 1);
  let d: string;
  if (shape.id === "v") d = `M ${x0} 0 L ${mid} ${depth} L ${x1} 0`;
  else if (shape.id === "square") d = `M ${x0} 0 L ${x0} ${depth} L ${x1} ${depth} L ${x1} 0`;
  else if (shape.id === "boat") d = `M ${x0} 0 Q ${mid} ${depth * 0.8} ${x1} 0`;
  else d = `M ${x0} 0 Q ${mid} ${depth * 2} ${x1} 0`;
  const sw = Math.max(1.5, w / 150);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`
    + `<rect x="${x0}" y="0" width="${x1 - x0}" height="${BOTTOM * h}" fill="#ffffff"/>`
    + `<path d="${d}" fill="none" stroke="#222222" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"/>`
    + `</svg>`;
}

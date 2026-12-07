import { ELEMENT_ROLES, KIND_TITLES, type ChainConstruction, type ElementKind, type ElementLink } from "@stroykroy/pattern-engine";
export { ELEMENT_ROLES, KIND_TITLES };
export type { ElementKind, ElementLink };

export interface SavedConstruction extends ChainConstruction {
  id: string;
  name: string;
  script: string;
  /** Файл в базе алгоритмов на GitHub (путь) и его версия (sha) на момент последней загрузки. */
  repoFile?: string;
  repoSha?: string;
  /** Исходный текст .ALG (если построение импортировано) — по нему можно заново перевести файл новым переводчиком. */
  source?: string;
  /** Если построение прочитано из .rb в папке VS Code: папка, участки склеенного текста (файл/строка) и карта строк скрипта → строки текста. */
  rb?: { dir: string; segments: { file: string; start: number; fileLine: number; count: number }[]; lineMap: number[] };
  /** Раздел и категория каталога. */
  section?: string;      // «Женская одежда» / «Мужская одежда» / «Детская одежда»
  category?: string;     // «Свитшоты», «Платья»…
  /** Швейное или вязаное изделие: разделяет каталог и запрещает вязание по швейной выкройке. */
  craft?: "sew" | "knit";
  /** Для основы: какие элементы пользователь может выбрать на сайте (вид → id построений-элементов). Пусто — любые подходящие. */
  allowed?: Record<string, string[]>;
  /** Для основы: вид → true, если вариант «без этого элемента» на сайте запрещён (рукав обязателен). */
  required?: Record<string, boolean>;
  /** Для основы: как лекала выглядят в магазине (название, описание, цена, фото). */
  shop?: ShopInfo;
  /** Для элемента (рукав, воротник…): фото, которые на сайте показываются вместо фото основы, когда элемент выбран. */
  photos?: string[];
  /** Технический рисунок для сайта: у основы свой, у элемента свой; элемент накладывается на основу по контрольным точкам. */
  sketch?: Sketch;
  /** Какие значения опций можно дать покупателю: опция → отмеченные значения. Пусто — все доступные. */
  shownValues?: Record<string, number[]>;
  /** Связи опций: родитель → значение → зависимая опция → допустимые значения. */
  deps?: Record<string, Record<string, Record<string, string[]>>>;
}

/** Точка на рисунке в пикселях самого рисунка. */
export interface SketchPt { x: number; y: number }
/**
 * Технический рисунок (PNG с прозрачным фоном).
 * Основа: anchors — для каждого вида элемента две точки, куда он «приклеивается» (например, верх левой и правой проймы).
 * Элемент: points — две соответствующие точки на его рисунке; behind — рисовать под основой (например, капюшон сзади).
 */
export interface Sketch {
  src: string;
  w: number;
  h: number;
  anchors?: Record<string, (SketchPt | null)[]>;
  points?: (SketchPt | null)[];
  behind?: boolean;
  /** Рукав нарисован для ЛЕВОЙ стороны рисунка (слева от зрителя); по умолчанию — для правой. */
  drawnLeft?: boolean;
  /** Элемент: опция, от значения которой меняется рисунок (например, opt_8 — длина рукава), и рисунки по значениям. */
  variantOption?: string;
  variants?: Record<string, SketchVariant>;
  /** Для основы: варианты можно накладывать поверх (горловина) вместо замены всей картинки. */
  variantMode?: "replace" | "overlay";
  /** Какие значения опции перечислены (через запятую), если опция не задаёт их сама. */
  variantValues?: string;
  /** Калибровка наложения горловины/низа: прямоугольник области на рисунке основы (пиксели рисунка). */
  calib?: { x: number; y: number; w: number; h: number };
  /** То же для линии низа (форма трусов / низа изделия). */
  calibBottom?: { x: number; y: number; w: number; h: number };
  /** Вид сзади: те же поля (у основы — рисунок и точки привязки, у элемента — рисунок, точки, «под основой», рисунки по значениям). */
  back?: Sketch;
}
/** Рисунок элемента для одного значения опции. */
export interface SketchVariant { src: string; w: number; h: number; points?: (SketchPt | null)[]; neckline?: string }

/** Витрина: то, что покупатель видит в магазине на странице лекал. */
export interface ShopInfo {
  /** Название для сайта (если пусто — название построения). */
  title?: string;
  description?: string;
  /** Цена в рублях. */
  price?: number;
  /** Фото: небольшие JPEG в виде data-URL (до SHOP_MAX_PHOTOS штук). */
  photos?: string[];
  /** Выставлять в магазин. Снятая галочка — модель остаётся в каталоге студии, но на сайт не попадает. */
  forSale?: boolean;
}
export const SHOP_MAX_PHOTOS = 15;

export const MODES: { id: "ready" | "constructor"; title: string; hint: string }[] = [
  { id: "ready", title: "Готовые изделия", hint: "дизайнерские модели целиком" },
  { id: "constructor", title: "Конструктор", hint: "основа + рукава, воротники и другие элементы на выбор" },
];
export const modeOf = (c: { mode?: "constructor" | "ready" }): "constructor" | "ready" => c.mode ?? "constructor";
export const SECTIONS = ["Женская одежда", "Мужская одежда", "Детская одежда"];
export const CATEGORY_HINTS = ["Платья", "Жакеты", "Юбки", "Свитшоты", "Брюки", "Пальто", "Блузки", "Топы"];

/** Швейное (включая кроеный трикотаж) или машинное вязание. Явное поле главное. */
export function craftOf(c: { craft?: "sew" | "knit"; name?: string }): "sew" | "knit" {
  if (c.craft === "knit" || c.craft === "sew") return c.craft;
  const n = (c.name ?? "").toLowerCase();
  // Только явные признаки машинного вязания. «Свитер», «джемпер», «кардиган» —
  // это может быть кроеный трикотаж, поэтому по ним НЕ угадываем.
  return /(вязальн|манишк|вязан|(^|[^a-zа-я])reg\d|(^|[^a-zа-я])pdk\d)/i.test(n)
    ? "knit"
    : "sew";
}

/** По имени файла Leko угадываем, что это: WSL… — рукав, WSC…/COLLAR — воротник; остальное — основа. */
export function guessKind(fileName: string): ElementKind {
  const n = fileName.toUpperCase();
  // коды по схеме транслита: группа (1-2 буквы) + изделие: RK — рукав, VR — воротник, MN — манжета (JRK41001, MVR10001…)
  if (/^[A-Z]{1,2}RK\d/.test(n) || /^WSL/.test(n) || /SLEEVE/.test(n)) return "sleeve";
  if (/^[A-Z]{1,2}(MN|KM)\d/.test(n) || /^[MWK]CF/.test(n) || /CUFF|MANGET/.test(n)) return "cuff";
  if (/^[A-Z]{1,2}VR[A-Z]?\d/.test(n) || /^[A-Z]{1,2}VT\d/.test(n) || /^WSC/.test(n) || /COLLAR/.test(n)) return "collar";
  return "base";
}

const STORAGE_KEY = "stroykroy:constructions";
const SELECTED_KEY = "stroykroy:selected-construction";

function newId(): string {
  return `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function loadConstructions(): SavedConstruction[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    return [];
  } catch {
    return [];
  }
}

/*
 * Хранение. В localStorage браузера помещается около 5 МБ — база алгоритмов (десятки .rb с частями parts/…) туда не влезает,
 * и раньше сохранение молча не получалось: после перезапуска мастерская «забывала» элементы, пока их не откроешь снова.
 * Теперь полный список (с текстами построений) лежит в IndexedDB (сотни МБ), а в localStorage — лёгкая копия без больших текстов
 * у построений из папки/базы (их тексты и так перечитываются из файлов).
 */
const DB_NAME = "stroykroy", DB_STORE = "kv", DB_KEY = "constructions";
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("нет IndexedDB")); return; }
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(DB_STORE)) r.result.createObjectStore(DB_STORE); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
/** Полный список из IndexedDB (null — его там ещё нет или база недоступна). */
export async function loadConstructionsFull(): Promise<SavedConstruction[] | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const q = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(DB_KEY);
      q.onsuccess = () => resolve(Array.isArray(q.result) ? (q.result as SavedConstruction[]) : null);
      q.onerror = () => resolve(null);
    });
  } catch { return null; }
}
let lastFull = "";
export function saveConstructions(list: SavedConstruction[]): void {
  // полная копия — в IndexedDB
  void (async () => {
    try {
      const db = await openDb();
      db.transaction(DB_STORE, "readwrite").objectStore(DB_STORE).put(list, DB_KEY);
    } catch { /* без IndexedDB — останется лёгкая копия */ }
  })();
  // лёгкая копия — в localStorage: у построений из файлов без больших текстов (их перечитывает «Папка VS Code» / база)
  try {
    const light = list.map((c) => (c.repoFile ? { ...c, script: "", source: undefined, rb: undefined } : c));
    const txt = JSON.stringify(light);
    if (txt !== lastFull) { localStorage.setItem(STORAGE_KEY, txt); lastFull = txt; }
  } catch {
    // тихо игнорируем (например, если localStorage недоступен) — работа в студии не должна падать из-за этого
  }
}

export function loadSelectedId(): string | null {
  try {
    return localStorage.getItem(SELECTED_KEY);
  } catch {
    return null;
  }
}

export function saveSelectedId(id: string): void {
  try {
    localStorage.setItem(SELECTED_KEY, id);
  } catch {
    // игнорируем
  }
}

export function createConstruction(name: string, script: string): SavedConstruction {
  return { id: newId(), name, script };
}

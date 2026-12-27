import type { GradingSet } from "./gradingModel";
import type { IncrementResult } from "./gradingIncrement";
import type { PointOverrideValue } from "./gradingPointDeltas";

/**
 * Снимок раздела «Градация по приращению»: загруженные комплекты, выбранная
 * пара, правки Δ и уже построенные новые размеры. Сохраняется в IndexedDB,
 * чтобы работу можно было открыть после перезагрузки страницы и заново
 * скачать из неё PDF/DXF/PLT.
 */
export interface GradingWorkData {
  version: 1;
  sets: GradingSet[];
  fromId: string;
  toId: string;
  manualMapping: Record<string, string | null>;
  forceAngles: Record<string, number>;
  globalAngle: number;
  pointOverrides: Record<string, PointOverrideValue>;
  newSizesText: string;
  newSizesTouched: boolean;
  increments: Record<string, IncrementResult> | null;
  /** Только метка и множитель: сами контуры восстанавливаются из increments. */
  generatedSpecs: { label: string; k: number }[];
  previewId: string;
  assemblyLabel: string;
  showGeneratedInPreview: boolean;
}

export interface SavedGradingWork {
  id: string;
  name: string;
  savedAt: string;
  data: GradingWorkData;
}

// Та же база, что у сохранённых построений (constructions.ts): один object store
// kv, но отдельный ключ — работы по градации не затирают модели.
const DB_NAME = "stroykroy";
const DB_STORE = "kv";
const STORAGE_KEY = "gradingWorks.v1";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("IndexedDB недоступен")); return; }
    // Без номера версии: откроем существующую базу любых версий и не помешаем
    // constructions.ts; если базы ещё нет, сработает onupgradeneeded.
    const rq = indexedDB.open(DB_NAME);
    rq.onupgradeneeded = () => {
      if (!rq.result.objectStoreNames.contains(DB_STORE)) rq.result.createObjectStore(DB_STORE);
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error ?? new Error("Не удалось открыть IndexedDB"));
  });
}

export async function loadGradingWorks(): Promise<SavedGradingWork[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const rq = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(STORAGE_KEY);
      rq.onsuccess = () => resolve(Array.isArray(rq.result) ? (rq.result as SavedGradingWork[]) : []);
      rq.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function saveGradingWorks(list: SavedGradingWork[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Не удалось сохранить работу"));
    tx.onabort = () => reject(tx.error ?? new Error("Сохранение работы прервано"));
    tx.objectStore(DB_STORE).put(list, STORAGE_KEY);
  });
}

export function newGradingWorkId(): string {
  return `gw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

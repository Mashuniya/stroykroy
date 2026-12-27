import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { type GradingPath, type GradingPiece, type GradingSet, GRADING_SET_COLORS, readFileSizeLabel, uniquePiecesByName } from "./gradingModel";
import { piecesFromOperatorList, sizeTextFromTexts } from "./pdfGradingCore";

let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;
async function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

/** Загружает векторный PDF как комплект лекал. */
export async function importPdfFile(file: File, setIndex = 0): Promise<GradingSet> {
  const pdfjs = await getPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, disableFontFace: true, useSystemFonts: true, isEvalSupported: false }).promise;
  const pieces: GradingPiece[] = [];
  const texts: string[] = [];
  try {
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const view = page.view;
      const opList = await page.getOperatorList();
      const res = piecesFromOperatorList(
        opList.fnArray,
        opList.argsArray,
        pdfjs.OPS as unknown as Record<string, number>,
        view[2] - view[0],
        view[3] - view[1],
      );
      pieces.push(...res.pieces);
      texts.push(...res.texts);
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  if (!pieces.length) {
    throw new Error(`В PDF «${file.name}» не найдено деталей. Нужен векторный PDF, в котором каждая деталь — группа с замкнутым контуром и подписью.`);
  }
  // Если в одном PDF несколько страниц, нумерация страниц уже сделана в id; сделаем id уникальными.
  const idBase = `set${setIndex}-${Date.now().toString(36)}`;
  pieces.forEach((p, i) => { p.id = `${idBase}-p${i}`; });
  uniquePiecesByName(pieces);
  const fileSize = readFileSizeLabel(file.name);
  const labeled = sizeTextFromTexts(texts);
  const sizeLabel = labeled ?? fileSize.label;
  const sizeValue = /^\d+(?:[.,]\d+)?$/.test(sizeLabel) ? Number(sizeLabel.replace(",", ".")) : fileSize.value;
  return {
    id: idBase,
    fileName: file.name,
    sizeLabel,
    sizeValue,
    color: GRADING_SET_COLORS[setIndex % GRADING_SET_COLORS.length],
    pieces,
  };
}

// для тестов и повторного использования в других импортерах
export type { GradingSet, GradingPiece, GradingPath };

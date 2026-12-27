/**
 * Проверка преобразования фото в схему без браузера и без реальной вкладки.
 * Запуск: node apps/studio/src/knitting/photoToPattern.test.ts
 */
import assert from "node:assert/strict";
import {
  MAX_PATTERN_HEIGHT,
  MAX_PATTERN_WIDTH,
  clearMaskedCells,
  countDarkCells,
  embedBitmap,
  fitCropInFrame,
  normalizeCrop,
  orientImage,
  proportionalHeight,
  renderPhotoPattern,
  type RgbaImage,
} from "./photoToPattern.ts";
import { encodeMonoPngDataUrl, encodeMonoPngFromBits } from "./ayabPng.ts";

const gauge = { stitchesPer10: 28, rowsPer10: 40 };

function pixels(width: number, height: number, values: number[][]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const j = (y * width + x) * 4;
      const v = values[y][x];
      data[j] = v;
      data[j + 1] = v;
      data[j + 2] = v;
      data[j + 3] = 255;
    }
  }
  return { width, height, data };
}

function bitmapText(bitmap: { width: number; height: number; bits: Uint8Array }): string {
  const rows: string[] = [];
  for (let y = 0; y < bitmap.height; y++) {
    let row = "";
    for (let x = 0; x < bitmap.width; x++) row += bitmap.bits[y * bitmap.width + x] ? "#" : ".";
    rows.push(row);
  }
  return rows.join("\n");
}

// Тёмные клетки должны остаться тёмными, светлые — светлыми, без зеркального переворота.
const diagonal = pixels(2, 2, [
  [0, 255],
  [255, 0],
]);
const diagonalBitmap = renderPhotoPattern(diagonal, { x: 0, y: 0, width: 2, height: 2 }, {
  width: 2,
  height: 2,
  mode: "threshold",
  threshold: 128,
});
assert.equal(bitmapText(diagonalBitmap), "#.\n.#", "порог или ориентация схемы неверны");
assert.equal(countDarkCells(diagonalBitmap), 2);

const inverted = renderPhotoPattern(diagonal, { x: 0, y: 0, width: 2, height: 2 }, {
  width: 2,
  height: 2,
  mode: "threshold",
  invert: true,
});
assert.equal(bitmapText(inverted), ".#\n#.", "инверсия должна менять оба цвета");

// Кадрирование: в расчёт попадает только выделенный фрагмент, лишнее не протекает в схему.
const corner = pixels(4, 4, [
  [0, 0, 255, 255],
  [0, 0, 255, 255],
  [255, 255, 255, 255],
  [255, 255, 255, 255],
]);
const cropped = renderPhotoPattern(corner, { x: 0, y: 0, width: 2, height: 2 }, {
  width: 2,
  height: 2,
  mode: "threshold",
});
assert.equal(bitmapText(cropped), "##\n##", "в схему попал пиксель за пределами кадра");
assert.deepEqual(normalizeCrop({ x: -10, y: -10, width: 2, height: 2 }, 4, 4), {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
});
assert.deepEqual(normalizeCrop({ x: 3, y: 3, width: 100, height: 100 }, 4, 4), {
  x: 3,
  y: 3,
  width: 1,
  height: 1,
});

// Уменьшение усредняет площадь. Верхняя половина чёрная, нижняя белая → без дизеринга серый порог.
const halves = pixels(2, 2, [
  [0, 0],
  [255, 255],
]);
const averaged = renderPhotoPattern(halves, { x: 0, y: 0, width: 2, height: 2 }, {
  width: 1,
  height: 1,
  mode: "threshold",
  threshold: 129,
});
assert.equal(averaged.bits[0], 1, "средняя яркость должна считаться по площади");
const averagedWhite = renderPhotoPattern(halves, { x: 0, y: 0, width: 2, height: 2 }, {
  width: 1,
  height: 1,
  mode: "threshold",
  threshold: 127,
});
assert.equal(averagedWhite.bits[0], 0, "порог должен сравниваться с усреднённой яркостью");

// Прозрачный фон — светлый, а не чёрный.
const transparent = pixels(1, 1, [[0]]);
transparent.data[3] = 0;
const transparentResult = renderPhotoPattern(transparent, { x: 0, y: 0, width: 1, height: 1 }, {
  width: 1,
  height: 1,
  mode: "threshold",
});
assert.equal(transparentResult.bits[0], 0, "прозрачный фон должен остаться светлым");

// Дизеринг градиента даёт оба цвета и повторяется при тех же параметрах.
const gradientData = new Uint8ClampedArray(32 * 4 * 4);
for (let y = 0; y < 4; y++) {
  for (let x = 0; x < 32; x++) {
    const j = (y * 32 + x) * 4;
    const v = Math.round((x / 31) * 255);
    gradientData[j] = v;
    gradientData[j + 1] = v;
    gradientData[j + 2] = v;
    gradientData[j + 3] = 255;
  }
}
const gradient: RgbaImage = { width: 32, height: 4, data: gradientData };
const dithered = renderPhotoPattern(gradient, { x: 0, y: 0, width: 32, height: 4 }, {
  width: 32,
  height: 4,
  mode: "dither",
});
const ditheredAgain = renderPhotoPattern(gradient, { x: 0, y: 0, width: 32, height: 4 }, {
  width: 32,
  height: 4,
  mode: "dither",
});
assert.deepEqual(dithered.bits, ditheredAgain.bits, "дизеринг должен быть детерминирован");
assert.ok(dithered.bits.includes(1) && dithered.bits.includes(0), "нужны оба цвета");
const grayTone = pixels(8, 4, Array.from({ length: 4 }, () => Array.from({ length: 8 }, () => 150)));
const grayThreshold = renderPhotoPattern(grayTone, { x: 0, y: 0, width: 8, height: 4 }, {
  width: 8,
  height: 4,
  mode: "threshold",
  threshold: 100,
});
const grayDither = renderPhotoPattern(grayTone, { x: 0, y: 0, width: 8, height: 4 }, {
  width: 8,
  height: 4,
  mode: "dither",
  threshold: 100,
});
assert.equal(countDarkCells(grayThreshold), 0);
assert.ok(countDarkCells(grayDither) > 0, "дизеринг должен передавать полутона");

// Яркость и инверсия влияют на тон; неподвижная схема не меняется от соседнего запуска.
const mid = pixels(1, 1, [[100]]);
const normalMid = renderPhotoPattern(mid, { x: 0, y: 0, width: 1, height: 1 }, {
  width: 1,
  height: 1,
  mode: "threshold",
});
const brightMid = renderPhotoPattern(mid, { x: 0, y: 0, width: 1, height: 1 }, {
  width: 1,
  height: 1,
  mode: "threshold",
  brightness: 60,
});
assert.equal(normalMid.bits[0], 1);
assert.equal(brightMid.bits[0], 0);

// Главное для вязания: квадрат при плотности 28 п. × 40 р. превращается в 28 × 40, а не в 28 × 28.
assert.equal(proportionalHeight(100, 100, 28, gauge), 40);
assert.equal(proportionalHeight(300, 200, 30, gauge), 29); // 30 × (2/3) × (40/28)
assert.deepEqual(fitCropInFrame(100, 100, 28, 40, gauge), { width: 28, height: 40 });
assert.deepEqual(fitCropInFrame(100, 100, 100, 100, gauge), { width: 70, height: 100 });
assert.deepEqual(fitCropInFrame(200, 100, 100, 100, gauge), { width: 100, height: 71 });

// Мотив в полном прямоугольнике детали: поля светлые, рисунок по центру.
const fourByThree = embedBitmap({ width: 2, height: 1, bits: Uint8Array.from([1, 1]) }, 4, 3);
assert.equal(bitmapText(fourByThree), "....\n.##.\n....");
assert.equal(bitmapText(embedBitmap(diagonalBitmap, 4, 4)), "....\n.#..\n..#.\n....");

// Ластик меняет только отмеченные клетки, не перерисовывая остальные.
const erased = clearMaskedCells(diagonalBitmap, Uint8Array.from([1, 0, 0, 1]));
assert.equal(bitmapText(erased), "..\n..");
const partlyErased = clearMaskedCells(diagonalBitmap, Uint8Array.from([1, 0, 0, 0]));
assert.equal(bitmapText(partlyErased), "..\n.#");

// Повороты и отражения исходного кадра.
const marked = pixels(2, 1, [[10, 20]]);
const rotated = orientImage(marked, 1);
assert.equal(rotated.width, 1);
assert.equal(rotated.height, 2);
assert.equal(rotated.data[0], 10, "верхняя левая клетка после поворота");
assert.equal(rotated.data[4], 20, "вторая клетка после поворота");
const flipped = orientImage(marked, 0, true);
assert.equal(flipped.data[0], 20);
assert.equal(orientImage(orientImage(marked, 1), 3).data[0], marked.data[0]);
const square = pixels(2, 2, [
  [1, 2],
  [3, 4],
]);
const mirroredThenRotated = orientImage(orientImage(square, 0, true, false), 1, false, false);
assert.deepEqual(
  Array.from({ length: 4 }, (_, i) => mirroredThenRotated.data[i * 4]),
  [4, 2, 3, 1],
  "поворот после отражения должен вращать уже видимый кадр",
);

// Ограничения нынешнего формата и защита от мусора.
assert.throws(
  () => renderPhotoPattern(diagonal, { x: 0, y: 0, width: 2, height: 2 }, {
    width: MAX_PATTERN_WIDTH + 1,
    height: 1,
  }),
  /Размер схемы/,
);
assert.throws(
  () => renderPhotoPattern(diagonal, { x: 0, y: 0, width: 2, height: 2 }, {
    width: 1,
    height: MAX_PATTERN_HEIGHT + 1,
  }),
  /Размер схемы/,
);
assert.throws(() => proportionalHeight(100, 100, 28, { ...gauge, rowsPer10: 0 }), /плотность/);

// Итоговый PNG для библиотеки: заголовок IHDR должен говорить bit depth = 1, grayscale, нужные размеры.
const pngBlob = await encodeMonoPngFromBits(2, 2, diagonalBitmap.bits);
const png = new Uint8Array(await pngBlob.arrayBuffer());
assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
const pngView = new DataView(png.buffer);
assert.equal(pngView.getUint32(16), 2);
assert.equal(pngView.getUint32(20), 2);
assert.equal(png[24], 1, "глубина цвета должна быть 1 бит");
assert.equal(png[25], 0, "тип цвета должен быть grayscale");
const dataUrl = await encodeMonoPngDataUrl(2, 2, diagonalBitmap.bits);
assert.ok(dataUrl.startsWith("data:image/png;base64,"));

console.log("photoToPattern: ok");

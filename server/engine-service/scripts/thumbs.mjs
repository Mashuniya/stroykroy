// Предгенерация картинок вариантов опций (горловины, форма низа) для всех моделей.
// Запуск на сервере: sudo -u www-data node scripts/thumbs.mjs [id модели]
// Результат — файлы в SK_THUMBS_DIR (по умолчанию /var/lib/stroykroy/thumbs),
// их отдаёт движок по /api/variants, пока модель не изменилась.
import fs from "node:fs";
import path from "node:path";
import { variantThumbs } from "../src/core.mjs";

const MODELS_DIR = process.env.STROYKROY_MODELS_DIR ?? "/var/lib/stroykroy/models";
const OUT = process.env.SK_THUMBS_DIR ?? "/var/lib/stroykroy/thumbs";
const only = process.argv[2] || "";
const OPTS = [
  ["opt_5", "front", "top"],
  ["opt_6", "back", "top"],
  ["opt_31", "hem", "bottom"],
];

fs.mkdirSync(OUT, { recursive: true });
const files = fs.readdirSync(MODELS_DIR).filter((f) => f.endsWith(".json") && (!only || f === only + ".json"));
for (const f of files) {
  const model = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, f), "utf8"));
  for (const [option, piece, part] of OPTS) {
    const file = path.join(OUT, `${model.id}__${option}__${piece}__${part}__v4.json`);
    const t0 = Date.now();
    const r = variantThumbs(model, {}, { option, piece, part });
    if (r.error) {
      console.log(model.id, option, "пропуск:", r.error, `${Date.now() - t0}мс`);
      continue;
    }
    fs.writeFileSync(file, JSON.stringify({ ok: true, part, piece, items: r.items }));
    console.log(model.id, option, "готово:", r.items.length, `${Date.now() - t0}мс`);
  }
}



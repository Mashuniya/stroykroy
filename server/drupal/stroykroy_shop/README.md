# stroykroy_shop — магазин лекал для Drupal (Commerce)

Что делает:
- при включении создаёт тип товара «Лекала» (поля: фото, раздел, категория, тип изделия, описание) и подключает рубль;
- страница `/admin/commerce/stroykroy-import` принимает файл `stroykroy-catalog.json` из студии (формат версии 3) и
  создаёт/обновляет товары; модели без галочки «Выставить лекала в магазин» скрываются с витрины.

Установка на сервере:
    git clone https://github.com/Mashuniya/stroykroy.git /opt/stroykroy-repo
    ln -s /opt/stroykroy-repo/server/drupal/stroykroy_shop /var/www/stroykroy/web/modules/custom/stroykroy_shop
    cd /var/www/stroykroy && sudo -u www-data bin/drush en stroykroy_shop -y

Обновление: `cd /opt/stroykroy-repo && git pull`, затем `sudo -u www-data bin/drush cr`.

Файлы оплаченных заказов: собираются при оплате, лежат в `/var/lib/stroykroy/orders/<номер>`.
Если движок в этот момент споткнулся, файлов нет — такие заказы видны в отчёте
«Заказы без файлов лекал» (`/admin/config` → «Заказы без файлов лекал»), собрать можно кнопкой
«Пересобрать файлы заказа» или ссылкой `/stroykroy/rebuild/НОМЕР`.

Крон дособирает файлы сам (`hook_cron` в `stroykroy_shop.module`): не чаще раза в 15 минут,
не больше 3 заказов и 2 минут за один прогон, заказ пропускается после 3 неудач — чтобы сломанное
построение не долбило движок. Настройки (по умолчанию — в скобках) можно переопределить в `settings.php`:
`stroykroy_retry_interval` (900), `stroykroy_retry_days` (14), `stroykroy_retry_limit` (3),
`stroykroy_retry_seconds` (120), `stroykroy_retry_max_fails` (3).

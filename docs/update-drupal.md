# Обновление Drupal на сервере stroykroy.com

Пошаговая инструкция для самостоятельного обновления ядра и модулей Drupal.
Все команды выполняются в SSH-консоли сервера (VPS SpaceWeb).
Пароли в этот файл и в чат не записывать.

## Где что лежит

- Сайт (Drupal): `/var/www/stroykroy` — отсюда запускаются `composer` и `bin/drush`.
- Наш код (модуль магазина, движок лекал): `/opt/stroykroy-repo`.
- Модели лекал: `/var/lib/stroykroy/models`.
- Файлы оплаченных заказов: `/var/lib/stroykroy/orders`.
- Журнал ошибок построения: `/var/lib/stroykroy/errors.log`.
- Настройки сайта и доступ к базе: `/var/www/stroykroy/web/sites/default/settings.php`.
- Composer: `/usr/bin/composer`, PHP: `php8.3`.

## 1. Резервная копия (всегда первым шагом)

```
cd /var/www/stroykroy
sudo -u www-data bin/drush sql:dump | gzip > ~/db-$(date +%F).sql.gz
cp composer.json ~/composer.json.bak && cp composer.lock ~/composer.lock.bak
ls -la ~/db-*.sql.gz
```

Размер файла дампа не должен быть нулевым.

## 2. Что устарело

```
cd /var/www/stroykroy
php8.3 /usr/bin/composer outdated "drupal/*"
php8.3 /usr/bin/composer audit
```

Обновления со сменой основной версии (например, 3.x → 4.x) сначала показать Claude или специалисту.

## 3. Обновление

Только ядро и тема админки:

```
php8.3 /usr/bin/composer update "drupal/core-*" drupal/gin --with-all-dependencies
```

Все модули Drupal:

```
php8.3 /usr/bin/composer update "drupal/*" --with-all-dependencies
```

Если packagist не отвечает (ошибка `curl 28`), просто повторить команду, иногда нужно 3–4 попытки.

## 4. Применить изменения и сбросить кеш

```
sudo -u www-data bin/drush updb -y
sudo -u www-data bin/drush cr
```

## 5. Проверка

```
sudo -u www-data bin/drush core:requirements --severity=2
php8.3 /usr/bin/composer audit
sudo -u www-data bin/drush watchdog:show --count=20 --severity=3
```

Первая команда: пустая таблица (одни заголовки) значит, что проблем нет.
Вторая: должно быть «No security vulnerability advisories found». Сообщение про
«abandoned packages» (заброшенные пакеты `oomphinc/composer-installers-extender`,
`webmozart/path-util`) — предупреждение, а не уязвимость, срочных действий не требует.
Третья: `--severity=3` — это уровень «Ошибка» (цифрой, т. к. drush показывает уровни по-русски);
если список пустой, свежих ошибок нет.

Composer при запуске от root спрашивает «Continue as root/super user?» — ответить `yes`.
Затем вручную открыть: страницу товара с конфигуратором, корзину,
оформление тестового заказа, страницу «Файлы заказа».

## 6. Режим обслуживания (если на сайте есть живые покупатели)

Включить перед шагом 3:

```
sudo -u www-data bin/drush state:set system.maintenance_mode 1 --input-format=integer
```

Выключить после проверки:

```
sudo -u www-data bin/drush state:set system.maintenance_mode 0 --input-format=integer
sudo -u www-data bin/drush cr
```

## 7. Если что-то сломалось

Вернуть версии пакетов:

```
cd /var/www/stroykroy
cp ~/composer.json.bak composer.json && cp ~/composer.lock.bak composer.lock
php8.3 /usr/bin/composer install
sudo -u www-data bin/drush cr
```

Если после отката сайт всё равно не работает, восстановить базу из дампа (подставить дату):

```
zcat ~/db-ДАТА.sql.gz | sudo -u www-data bin/drush sql:cli
```

## Полезное

Открыть консоль базы данных (пароль подставляется автоматически):

```
cd /var/www/stroykroy
sudo -u www-data bin/drush sql:cli
```

Обновить наш код магазина и движка (не относится к обновлению Drupal). Строка с `npx tsc` пересобирает движок лекал: без неё сервер продолжает работать на старой версии движка, потому что собранная папка `dist` в репозиторий не попадает:

```
cd /opt/stroykroy-repo && git pull origin main
cd /opt/stroykroy-repo/packages/pattern-engine && npx tsc -p .
sudo systemctl restart stroykroy-engine
cd /var/www/stroykroy && sudo -u www-data bin/drush cr
```

## 8. Почему `symfony_mailer` 2.x пока не ставится (29.11.2026)

Сайт стоит на сборке **Commerce Kickstart 5.1.0** (`centarro/commerce_kickstart`). Это метапакет: он не даёт кода,
только фиксирует «какие модули и каких версий поставить». В нём жёстко прописано:

    "drupal/symfony_mailer": "^1.2"

Поэтому `composer require drupal/symfony_mailer:^2.0` падает на конфликте, и версии Kickstart, которая разрешает 2.x,
не существует (у пакета всего две версии — 5.0.0 и 5.1.0, обе требуют ^1.2).

Состояние на 29.11.2026: `symfony_mailer` **1.6.2 — последняя в ветке 1.x**, обновиться внутри 1.x некуда.
Письма при этом работают: `default_transport: smtp`, `override: {}`, транспорт в `mailer_transport.mailer_transport.smtp`.
Решение: **остаёмся на 1.6.2**, обновление до 2.x переносим на момент, когда Kickstart поддержит 2.x,
либо на отдельную работу «отвязать сайт от сборки Kickstart».

### Что будет, если просто убрать метапакет (НЕ делать)

`composer remove centarro/commerce_kickstart` тянет за собой **все пакеты из его зависимостей**:
coffee, facets, facets_pretty_paths, pathauto, config_split, config_rewrite, ctools, core_views_facets,
recipe_tracker, bootstrap_styles, bootstrap_layout_builder, gin (тема), gin_toolbar и другие — они удаляются с диска,
и сайт остаётся с «модули указаны установленными, но отсутствуют». Плюс Composer может **упасть в середине удаления**:

    fatal: detected dubious ownership in repository at '/var/www/stroykroy/web/modules/contrib/...'

потому что часть модулей ставилась через git другим пользователем, а composer запускается от root.

### Как починить, если это уже случилось

    cd /var/www/stroykroy
    git config --global --add safe.directory '*'        # снять «dubious ownership»
    cp ~/composer.json.before-2x composer.json          # файлы, сохранённые до работ
    cp ~/composer.lock.before-2x composer.lock
    COMPOSER_ALLOW_SUPERUSER=1 php8.3 /usr/bin/composer install --no-interaction
    sudo -u www-data bin/drush cr
    sudo -u www-data bin/drush pm:list --status=enabled --type=module --format=list | wc -l

База при этом не меняется (до `updb` дело не доходит), поэтому достаточно восстановить пакеты.
Дамп базы перед работами: `~/db-before-2x-ДАТА.sql.gz`.

### Если когда-нибудь всё же понадобится 2.x

Единственный безопасный путь — **локальный форк метапакета**, без удаления пакетов: положить рядом каталог
с `composer.json` пакета `centarro/commerce_kickstart` версии 5.1.0, в котором единственное отличие —
`"drupal/symfony_mailer": "^1.2 || ^2.0"`, подключить его как `path`-репозиторий в `composer.json` сайта,
и только после этого обновлять `drupal/symfony_mailer` до `^2.0` (плюс `drush updb`, `drush config:export`,
проверка писем тестовым заказом). Обязательно в режиме обслуживания:

    sudo -u www-data bin/drush state:set system.maintenance_mode 1 --input-format=integer
    ...
    sudo -u www-data bin/drush state:set system.maintenance_mode 0 --input-format=integer

## 9. Обновление модулей 08.12.2026 (что сделано и на чём спотыкались)

Обновили в рамках разрешённых версий (Kickstart не ломали):

| Пакет | Было | Стало |
|---|---|---|
| drupal/metatag | 2.2.7 | 2.2.8 |
| drupal/coffee | 2.0.1 | 2.0.2 |
| drupal/advancedqueue | 1.7.0 | 1.8.0 |
| drupal/layout_builder_restrictions | 3.0.6 | 3.0.9 |
| drupal/smtp | 1.4.0 | 1.5.0 |
| phpmailer/phpmailer | 6.12.0 | 7.5.0 |
| drupal/section_library | 1.2.2 | 1.2.4 |
| drupal/commerce (7 пакетов) | 3.3.14 | 3.4.0 |
| drupal/field_group | 4.0.0 | 4.1.0 |

Закрыто 10 советов безопасности: девять по `phpmailer` (ReDoS в `html2text()`, инъекция заголовков в MIME-частях
и DKIM-полях; исправлено в 7.4.0) и один по `section_library` (CVE-2026-142422, XSS, SA-CONTRIB-2026-368;
исправлено в 1.2.4 / 2.0.3). После обновления `composer audit` чист.

**Не трогали мажорные (осознанно):** `symfony_mailer` 2.x и `mailer_transport` 2.x (Kickstart 5.1.0 требует `^1.2`),
`better_exposed_filters` 8.x, `coder` 9.x, `layout_builder_operation_link` 3.x, `section_library` 2.x.

### Грабли, на которые уже наступили (не повторять)

1. **После `composer update` обязательно перезагрузить PHP-FPM**, иначе сайт отдаёт **500**:
   веб-процесс держит в opcache старые классы. `drush` при этом работает (у него свой процесс), поэтому
   диагностика уводит в сторону.
   ```
   sudo systemctl reload php8.3-fpm
   ```
2. **Страница режима обслуживания падала с 500** (`ThemeHandler::addTheme(): null given`): в `settings.php` стояло
   `$settings['maintenance_theme'] = 'centarro_claro';`, а такой темы на сайте нет (осталась от Kickstart).
   Исправлено на `stark`. Проверка: включить обслуживание → ждём **503**, снять → **200**.
3. **`drush state:set` в Drush 12 понимает `--input-format`, а не `--input-type`** (с `--input-type` пишет,
   что опции нет, и обслуживание не включается).
4. **После обновления `smtp` изменились конфиги** `smtp.settings` (обновления 8007–8010) и появился `smtp.advanced` —
   сразу `sudo -u www-data bin/drush config:export -y`, иначе `config:status` не пуст.
5. **Долгий путь к «Не безопасно!»**: модуль Update показывает вердикт по своим закэшированным данным.
   Чтобы не гоняться за призраком, сначала `composer audit`, потом:
   ```
   sudo -u www-data bin/drush php:eval '\Drupal::state()->delete("update.last_check"); \Drupal::state()->delete("update_available_releases");'
   sudo -u www-data bin/drush cron
   sudo -u www-data bin/drush core:requirements --severity=2
   ```
   Ошибок быть не должно; «Требуется обновление» (Warning) — это нормально, если остались мажорные версии.
6. **Packagist из сети сервера отвечает через раз** (`curl error 28`). Лечится повтором `composer update`;
   `packages.drupal.org` при этом доступен.

### Порядок обновления (проверенный)

    cd /var/www/stroykroy
    sudo -u www-data bin/drush sql:dump | gzip > ~/db-before-upd-$(date +%F-%H%M).sql.gz
    cp composer.json ~/composer.json.before-upd && cp composer.lock ~/composer.lock.before-upd
    sudo -u www-data bin/drush state:set system.maintenance_mode 1 --input-format=integer
    COMPOSER_ALLOW_SUPERUSER=1 php8.3 /usr/bin/composer update <пакеты> --with-dependencies --no-interaction
    sudo systemctl reload php8.3-fpm
    sudo -u www-data bin/drush updb -y
    sudo -u www-data bin/drush cr
    sudo -u www-data bin/drush config:export -y
    sudo -u www-data bin/drush state:set system.maintenance_mode 0 --input-format=integer
    # проверки: главная, каталог, товар, корзина, конфигуратор (POST /sk-api/api/preview), тестовое письмо, тестовый заказ

## 10. Обновление ядра 21.12.2026 (Drupal 11.4.14 → 11.5.1) и новые советы

Повод: 16.12.2026 вышли 11.4.15 (патч безопасности в ветке 11.4) и 11.5.1 (рекомендуемая), плюс 12.0.1.
Взяли **11.5.1** — она закрывает тот же совет. 12.x не трогали.

    cd /var/www/stroykroy
    sudo -u www-data bin/drush sql:dump | gzip > ~/db-before-core-11.5.1-$(date +%F-%H%M).sql.gz
    cp composer.json ~/composer.json.before-core-11.5.1; cp composer.lock ~/composer.lock.before-core-11.5.1
    sudo -u www-data bin/drush state:set system.maintenance_mode 1 --input-format=integer
    COMPOSER_ALLOW_SUPERUSER=1 php8.3 /usr/bin/composer update "drupal/core*" --with-all-dependencies --no-interaction 2>&1 | tail -40
    sudo systemctl reload php8.3-fpm
    sudo -u www-data bin/drush updb -y
    sudo -u www-data bin/drush cr
    sudo -u www-data bin/drush state:set system.maintenance_mode 0 --input-format=integer
    sudo -u www-data bin/drush cr
    sudo -u www-data bin/drush config:export -y

После ядра `config:status` показал обычные для минорного обновления изменения схемы: `core.extension`,
`filter.format.basic_html/restricted_html`, `system.site`, `field.storage.*.body`, `field.field.*.body`,
отображения форм/представлений. Это лечится `config:export -y`, после которого `config:status` пуст.

### Что ещё обновилось в этот день

Мелкая партия (в тех же ветках): `smtp 1.5.0→1.6.0`, `admin_toolbar 3.6.3→3.8.0`,
`bootstrap_styles 1.2.6→1.2.7`, `search_api 1.43.0→1.44.0`, `commerce_kickstart_demo 1.3.0→1.3.1`,
`commerceguys/addressing 2.3.3→2.4.0`. Запустились обновления схемы `admin_toolbar_update_8006/8007`.

**После обновлений Composer показал 5 новых советов по 3 пакетам** — их не было 8 декабря:

| Пакет | Версия → | Что за совет |
|---|---|---|
| symfony/cache | 7.4.25 → **7.4.27** | CVE-2026-149635/149637 (high): Redis-адаптер без TLS (кластер/сентинел). Redis на сайте не используется — кеш в MySQL, практического риска не было |
| composer/installers | 2.3.0 → **2.4.0** | path traversal через install name (dev-зависимость) |
| vlucas/phpdotenv | 5.7.0 → **5.8.1** | два low (ReDoS) |

Закрыто одним заходом: `composer update symfony/cache composer/installers vlucas/phpdotenv --with-dependencies`,
FPM reload, `updb`, `cr`. Проверка: `composer audit --format=plain` → «No security vulnerability advisories found».

Вывод: **`composer audit` обязательно запускать после каждого обновления** — новые советы появляются
независимо от того, что мы обновили, и Composer пишет о них только в самом конце вывода.
`symfony/cache` при обновлении ядра не подтянулся (его не фиксирует `drupal/core-recommended`), но и не был
никем запрещён: `composer prohibits symfony/cache 7.4.27` — пусто.

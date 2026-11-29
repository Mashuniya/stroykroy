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

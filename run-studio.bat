@echo off
rem Мастерская одним двойным щелчком: обновления из git, закрытие старой копии, сборка движка, запуск, браузер.
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"
title Мастерская СтройКрой - не закрывайте это окно
set "PORT=1420"
for /f %%h in ('git rev-parse --short HEAD 2^>nul') do echo Версия мастерской: %%h
echo Папка мастерской: %~dp0
echo.

rem Без Node.js и npm мастерская не запустится — говорим об этом прямо, а не молча закрываемся
where node >nul 2>&1
if errorlevel 1 (
  echo Не найден Node.js. Установите его с https://nodejs.org ^(версия LTS^), затем запустите этот файл снова.
  pause
  exit /b 1
)
where npm.cmd >nul 2>&1
if errorlevel 1 (
  echo Не найден npm. Переустановите Node.js с https://nodejs.org и запустите этот файл снова.
  pause
  exit /b 1
)

rem Сначала обновление. Весь блок читается сразу: git может заменить этот файл, и дальше выполняется уже новая версия.
if not "%~1"=="updated" (
  echo Получаю обновления мастерской...
  set "OLD="
  for /f %%h in ('git rev-parse HEAD 2^>nul') do set "OLD=%%h"
  git pull --ff-only
  if errorlevel 1 (
    rem ветка могла разойтись или остались правки — пробуем подтянуть с перебазированием
    git pull --rebase --autostash
    if errorlevel 1 (
      echo.
      echo Мастерскую обновить не удалось: нет интернета или есть несохранённые правки.
      echo Запускаю версию, которая есть на компьютере.
      echo.
    )
  )
  for /f %%h in ('git rev-parse --short HEAD 2^>nul') do echo Версия мастерской после обновления: %%h
  set "BASE="
  for /f "usebackq delims=" %%d in (`node -p "try{JSON.parse(require('fs').readFileSync('apps/studio/.studio-watch.json','utf8')).dir||''}catch(e){''}"`) do set "BASE=%%d"
  rem если папка базы не выбрана (или выбрана без git) — берём соседнюю папку first рядом с мастерской
  if defined BASE if not exist "!BASE!\.git" if exist "%~dp0..\first\.git" set "BASE=%~dp0..\first"
  if not defined BASE if exist "%~dp0..\first\.git" set "BASE=%~dp0..\first"
  if defined BASE if exist "!BASE!\.git" (
    rem Сначала фиксируем то, что мастерская сохранила сама (рисунки и модели), —
    rem иначе git pull откажется работать с несохранёнными правками
    git -C "!BASE!" config user.name >nul 2>&1 || git -C "!BASE!" config user.name "Мастерская СтройКрой"
    git -C "!BASE!" config user.email >nul 2>&1 || git -C "!BASE!" config user.email "studio@stroykroy.local"
    git -C "!BASE!" add images >nul 2>&1
    git -C "!BASE!" add "модели.json" >nul 2>&1
    git -C "!BASE!" diff --cached --quiet
    if errorlevel 1 git -C "!BASE!" commit -m "рисунки и модели" >nul 2>&1
    echo Получаю обновления базы алгоритмов и моделей...
    git -C "!BASE!" pull --rebase --autostash
    if errorlevel 1 (
      echo.
      echo Базу обновить не удалось: нет интернета или есть несохранённые правки.
      echo Если не получится, напишите разработчику.
      echo.
    )
    rem Отправляем всегда: коммит мог быть сделан в прошлый раз, а push тогда не прошёл
    echo Отправляю изменения базы...
    git -C "!BASE!" push
    if errorlevel 1 (
      echo.
      echo Не удалось отправить в базу: нет интернета или не выполнен вход в GitHub.
      echo Запустите check-images.bat и пришлите окно разработчику.
      echo.
    )
  )
  set "NEEDINSTALL="
  if not exist node_modules set "NEEDINSTALL=1"
  if defined OLD (
    git diff --quiet !OLD! HEAD -- package-lock.json
    if errorlevel 1 set "NEEDINSTALL=1"
  )
  if defined NEEDINSTALL (
    echo Устанавливаю новые компоненты...
    call npm install
    if errorlevel 1 ( echo. & echo Не удалось установить компоненты. Проверьте интернет и запустите снова. & pause & exit /b 1 )
  )
  call "%~f0" updated
  exit /b
)

rem Старая копия мастерской занимает адрес: закрываем её
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort %PORT% -ErrorAction SilentlyContinue | Where-Object { $_.RemotePort -eq 0 } | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"

rem Значок на рабочем столе, чтобы не искать этот файл
powershell -NoProfile -Command "$p = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Мастерская СтройКрой.lnk'; $s = (New-Object -ComObject WScript.Shell).CreateShortcut($p); if ($s.TargetPath -ne '%~f0') { $s.TargetPath = '%~f0'; $s.WorkingDirectory = '%~dp0'; $s.Save() }"

echo Собираю движок...
call npm run engine:build
if errorlevel 1 (
  echo.
  echo Сборка не удалась. Сделайте снимок этого окна и отправьте разработчику.
  pause
  exit /b 1
)
echo.
echo Запускаю мастерскую, сейчас откроется браузер. Это окно не закрывайте, пока работаете.
call npm run dev --workspace=apps/studio -- --open
echo.
echo Мастерская остановлена. Окно закроется само.
"%SystemRoot%\System32\timeout.exe" /t 30





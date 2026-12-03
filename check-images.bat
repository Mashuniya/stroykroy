@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Проверка рисунков
echo === Мастерская: %CD% ===
git rev-parse --short HEAD 2>&1
git log -1 --format="%%ci %%s" 2>&1
echo.
set "BASE="
for /f "usebackq delims=" %%d in (`node -p "try{JSON.parse(require('fs').readFileSync('apps/studio/.studio-watch.json','utf8')).dir||''}catch(e){''}"`) do set "BASE=%%d"
echo === Папка базы: %BASE% ===
if not defined BASE goto :nobase
if not exist "%BASE%\.git" goto :nogit
git -C "%BASE%" rev-parse --short HEAD 2>&1
git -C "%BASE%" log -1 --format="%%ci %%s" 2>&1
echo.
echo === Файлы в images ===
dir /b "%BASE%\images" 2>nul || echo (папки images нет)
echo.
echo === Пользователь git в базе ===
git -C "%BASE%" config user.name 2>&1
git -C "%BASE%" config user.email 2>&1
echo.
echo === Пробую отправить images в базу ===
git -C "%BASE%" add images 2>&1
git -C "%BASE%" diff --cached --quiet
if errorlevel 1 (
  git -C "%BASE%" config user.name >nul 2>&1 || git -C "%BASE%" config user.name "Мастерская СтройКрой"
  git -C "%BASE%" config user.email >nul 2>&1 || git -C "%BASE%" config user.email "studio@stroykroy.local"
  git -C "%BASE%" commit -m "рисунки для сайта" 2>&1
) else (
  echo Новых файлов нет — уже закоммичено, пробую отправить.
)
echo === Push ===
git -C "%BASE%" push 2>&1
if errorlevel 1 echo Push не прошёл — смотрите текст выше.
goto :end

:nobase
echo Папка базы не выбрана: в мастерской нажмите «Папка VS Code -> сменить» и выберите папку first.
goto :end
:nogit
echo В папке базы нет .git — это не клон репозитория, отправка невозможна.
goto :end

:end
echo.
echo Скопируйте текст этого окна (или снимок экрана) и отправьте разработчику.
pause


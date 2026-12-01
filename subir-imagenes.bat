@echo off
rem Sube a GitHub los logos y portadas nuevos de la carpeta logos\ (y los que cambiaste o borraste).
rem Solo toca la carpeta logos\: nunca sube otros archivos. Doble clic para usarlo.
chcp 65001 >nul
cd /d "%~dp0"
title Subir imagenes a GitHub

git add -A -- logos
git diff --cached --quiet -- logos
if not errorlevel 1 (
  echo.
  echo No hay imagenes nuevas ni cambiadas en la carpeta logos.
  echo Copia ahi el logo o la portada y vuelve a darle doble clic.
  goto fin
)

echo.
echo Estas imagenes se van a subir:
git diff --cached --name-status -- logos
echo.

git commit -q -m "Imagenes nuevas en logos" -- logos
if errorlevel 1 goto error

git pull -q --rebase --autostash
if errorlevel 1 goto error

git push -q
if errorlevel 1 goto error

echo.
echo Listo. Ya estan en GitHub.
echo En un minuto aparecen en las listas del formulario: cierralo y vuelvelo a abrir.
echo El robot tambien las publica en las tarjetas en unos minutos.
goto fin

:error
echo.
echo No se pudo subir. Revisa que tengas internet y vuelve a intentarlo.
echo Si sigue fallando, toma una foto de esta ventana y mandasela a Claude.

:fin
echo.
pause

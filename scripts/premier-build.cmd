@echo off
rem Premier build sur un nouveau PC : npm install, puis installateur Windows (release\)
cd /d "%~dp0.."
title BZ Connect - premier build
where node >nul 2>nul || (echo [ERREUR] Node.js n'est pas installe : https://nodejs.org ^(version LTS^) & goto fin)
node -v
echo.
echo === npm install
call npm install || goto fin
echo.
echo === Compilation de l'installateur Windows
call npm run desktop:win || goto fin
echo.
echo [OK] Installateur dans le dossier release\
:fin
echo.
pause

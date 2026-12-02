@echo off
rem ============================================================================
rem  BZ Connect : premiere installation sur ce PC, envoi sur GitHub, puis build
rem  1. Relie ce dossier (telecharge en .zip) au depot GitHub BZ-telecom/bz-connect
rem  2. Envoie les changements locaux sur GitHub (commit "BZ Connect x.y.z")
rem  3. npm install puis compile l'installateur Windows (release\BZ-Connect-Setup-x.y.z.exe)
rem  Prerequis : Git et Node.js 20+ installes.
rem ============================================================================
setlocal
cd /d "%~dp0.."
title BZ Connect - installation, GitHub et build

where git >nul 2>nul || (echo [ERREUR] Git n'est pas installe : https://git-scm.com/download/win & goto fin)
where node >nul 2>nul || (echo [ERREUR] Node.js n'est pas installe : https://nodejs.org & goto fin)

for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set VERSION=%%v
echo Version : %VERSION%
echo.

rem ---- 1. Depot git (seulement la premiere fois)
if not exist ".git" (
  echo === Liaison du dossier au depot GitHub
  git init -b main || goto fin
  git remote add origin https://github.com/BZ-telecom/bz-connect.git || goto fin
)
git fetch origin main || goto fin
rem Garde les fichiers de ce dossier tels quels ; l'historique devient celui de GitHub
git reset --soft origin/main 2>nul || git reset origin/main || goto fin

rem Auteur des commits : meme identite que sur l'autre PC si rien n'est configure ici
git config user.name >nul 2>nul || git config user.name "hocine0slimani"
git config user.email >nul 2>nul || git config user.email "mosli3@ulaval.ca"

rem ---- 2. Envoi sur GitHub
echo.
echo === Envoi sur GitHub
git add -A || goto fin
git diff --cached --quiet && (echo Rien de nouveau a envoyer.) || (
  git commit -m "BZ Connect %VERSION% : softphone BZ Telecom pour FreePBX" || goto fin
)
git push origin HEAD:main || (echo [ERREUR] Envoi refuse : connecte-toi a GitHub dans la fenetre qui s'ouvre, puis relance. & goto fin)
echo [OK] Projet envoye sur https://github.com/BZ-telecom/bz-connect

rem ---- 3. Dependances et installateur Windows
echo.
echo === npm install
call npm install || goto fin
echo.
echo === Compilation de l'installateur Windows
call npm run desktop:win || goto fin
echo.
echo [OK] Installateur : release\BZ-Connect-Setup-%VERSION%.exe

:fin
echo.
pause

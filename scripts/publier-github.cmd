@echo off
rem ============================================================================
rem  BZ Connect : envoyer ce dossier sur GitHub (BZ-telecom/bz-connect, branche main)
rem   1. Relie ce dossier au depot GitHub (premiere fois seulement)
rem   2. Part de la version GitHub actuelle (PR #1 de Martin deja fusionnee)
rem      et y ajoute les changements de ce dossier en un commit
rem   3. Verification TypeScript, puis envoi
rem ============================================================================
setlocal
cd /d "%~dp0.."
title BZ Connect - envoi sur GitHub
where git >nul 2>nul || (echo [ERREUR] Git n'est pas installe : https://git-scm.com/download/win & goto fin)

for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set VERSION=%%v
echo Version : %VERSION%

if not exist ".git" (
  echo === Liaison du dossier au depot GitHub
  git init -b main || goto fin
  git remote add origin https://github.com/BZ-telecom/bz-connect.git || goto fin
)
git config user.name >nul 2>nul || git config user.name "Hocine Slimani"
git config user.email >nul 2>nul || git config user.email "hocine.slimani@bzinc.ca"

echo.
echo === Recuperation de GitHub
git fetch origin main || goto fin
rem Historique = celui de GitHub ; les fichiers de ce dossier restent tels quels
git reset -q origin/main || goto fin
rem package-lock.json : on garde celui de GitHub (npm sur ce PC l'a reecrit)
git checkout origin/main -- package-lock.json || goto fin

echo.
echo === Verification TypeScript
call npx tsc --noEmit || (echo [ERREUR] Erreurs TypeScript : rien n'a ete envoye. & goto fin)

echo.
echo === Commit
git add -A || goto fin
git status --short
git diff --cached --quiet && (echo Aucun changement a envoyer. & goto fin)
git commit -q -m "BZ Connect %VERSION% : gardes, touches en pages et glisser-deposer, correctifs QR permanent (Electron, horloge, diagnostics)" || goto fin

echo.
echo === Envoi sur GitHub
git push origin HEAD:main || (echo [ERREUR] Envoi refuse : connecte-toi a GitHub dans la fenetre qui s'ouvre, puis relance. & goto fin)
echo.
echo [OK] Envoye sur https://github.com/BZ-telecom/bz-connect
git log --oneline -3

:fin
echo.
pause

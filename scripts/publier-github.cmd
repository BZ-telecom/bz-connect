@echo off
rem ============================================================================
rem  BZ Connect : envoyer ce dossier sur GitHub (BZ-telecom/bz-connect, branche main)
rem   Usage : double-clic (message de message-commit.txt s'il existe, sinon par
rem   defaut) ou publier-github.cmd "message"
rem   1. Verifie que ce dossier est a jour avec GitHub (sinon : recuperer-github.cmd)
rem   2. Verification TypeScript
rem   3. Un commit avec tous les changements (package-lock.json compris), puis envoi
rem ============================================================================
setlocal
cd /d "%~dp0.."
title BZ Connect - envoi sur GitHub
where git >nul 2>nul || (echo [ERREUR] Git n'est pas installe : https://git-scm.com/download/win & goto fin)
if not exist ".git" (echo [ERREUR] Ce dossier n'est pas relie a GitHub. & goto fin)

for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set VERSION=%%v
echo Version : %VERSION%
set "MSG=%~1"
if "%MSG%"=="" if exist "message-commit.txt" set /p MSG=<"message-commit.txt"
if "%MSG%"=="" set "MSG=correctifs de securite npm (electron-builder 26, tar 8, minimatch 11) et installateur NSIS"

git config user.name >nul 2>nul || git config user.name "Hocine Slimani"
git config user.email >nul 2>nul || git config user.email "hocine.slimani@bzinc.ca"

echo.
echo === Recuperation de GitHub
git fetch origin main || goto fin
git merge-base --is-ancestor origin/main HEAD || (echo [ERREUR] GitHub a des changements que ce dossier n'a pas. Lance d'abord recuperer-github.cmd, puis relance. & goto fin)

echo.
echo === Verification TypeScript
call npx tsc --noEmit || (echo [ERREUR] Erreurs TypeScript : rien n'a ete envoye. & goto fin)

echo.
echo === Commit
git add -A || goto fin
git status --short
git diff --cached --quiet && (echo Aucun changement a envoyer. & goto envoi)
git commit -q -m "BZ Connect %VERSION% : %MSG%" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -m "Claude-Session: https://claude.ai/code/session_019gBkmkFWkN4k9PXXKtLGo6" || goto fin

:envoi
echo.
echo === Envoi sur GitHub
git push origin HEAD:main || (echo [ERREUR] Envoi refuse : connecte-toi a GitHub dans la fenetre qui s'ouvre, puis relance. & goto fin)
echo.
echo [OK] Envoye sur https://github.com/BZ-telecom/bz-connect
git log --oneline -3

:fin
echo.
pause

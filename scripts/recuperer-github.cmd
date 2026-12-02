@echo off
rem ============================================================================
rem  BZ Connect : recuperer les derniers changements de GitHub (branche main)
rem   - git pull en avance rapide seulement : si tu as des changements locaux
rem     non envoyes qui touchent les memes fichiers, rien n'est ecrase (arret).
rem   - npm install pour suivre le package-lock.json de GitHub
rem   - verification TypeScript
rem ============================================================================
setlocal
cd /d "%~dp0.."
title BZ Connect - recuperation depuis GitHub
where git >nul 2>nul || (echo [ERREUR] Git n'est pas installe. & goto fin)
if not exist ".git" (echo [ERREUR] Ce dossier n'est pas relie a GitHub : lance d'abord publier-github.cmd. & goto fin)

echo === Etat local
git status --short
echo.
echo === Recuperation de GitHub
git pull --ff-only origin main || (echo [ERREUR] Recuperation impossible sans ecraser des changements locaux : rien n'a ete modifie. & goto fin)
echo.
git log --oneline -5
echo.
echo === Fichiers modifies par la recuperation
git diff --stat ORIG_HEAD HEAD
echo.
echo === npm install
call npm install || goto fin
echo.
echo === Verification TypeScript
call npx tsc --noEmit || (echo [ATTENTION] Erreurs TypeScript apres la recuperation. & goto fin)
echo.
echo [OK] Dossier a jour avec GitHub.

:fin
echo.
pause

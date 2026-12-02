@echo off
rem ============================================================================
rem  BZ Connect : corriger les 17 vulnerabilites npm
rem   1. electron-builder 25 -> 26.18 (corrige tar, node-gyp, minimatch, glob,
rem      builder-util-runtime... : 16 des 17 alertes viennent de lui)
rem   2. npm audit fix (cross-spawn, sans changement majeur)
rem   3. nouvel audit, verification TypeScript, puis compilation d'essai
rem ============================================================================
setlocal
cd /d "%~dp0.."
title BZ Connect - correction des vulnerabilites
echo === electron-builder 26
call npm install --save-dev electron-builder@^26.18.0 || goto fin
echo.
echo === npm audit fix
call npm audit fix
echo.
echo === Nouvel audit
call npm audit --json > audit-npm-apres.json
call npm audit
echo.
echo === Verification TypeScript
call npx tsc --noEmit || (echo [ERREUR] Erreurs TypeScript. & goto fin)
echo.
echo === Compilation d'essai de l'installateur Windows
call npm run desktop:win > build-apres-correctif.log 2>&1
if errorlevel 1 (echo [ERREUR] La compilation a echoue : voir build-apres-correctif.log & goto fin)
echo [OK] Compilation reussie. Installateur dans release\
:fin
echo.
pause

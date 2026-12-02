@echo off
rem ============================================================================
rem  BZ Connect : corriger les 7 dernieres alertes npm (tar, minimatch)
rem   Les deux viennent des outils de build (electron-builder, Capacitor CLI,
rem   node-gyp), qui demandent encore tar 7 et minimatch 9/10.
rem   package.json force donc tar 8.0.2+ et minimatch 11.0.9+ ("overrides").
rem   1. inspection AVANT : versions utilisees et fonctions appelees
rem   2. npm install (applique les overrides)
rem   3. audit, inspection APRES, TypeScript, compilation d'essai
rem ============================================================================
setlocal
cd /d "%~dp0.."
title BZ Connect - correction des vulnerabilites (2)
echo === Inspection avant
node scripts\verifier-deps-build.cjs > verif-deps-avant.txt 2>&1
type verif-deps-avant.txt
echo.
echo === npm install (overrides tar / minimatch)
call npm install || goto fin
echo.
echo === Nouvel audit
call npm audit --json > audit-npm-apres2.json
call npm audit
echo.
echo === Inspection apres
node scripts\verifier-deps-build.cjs > verif-deps-apres.txt 2>&1
type verif-deps-apres.txt
echo.
echo === Verification TypeScript
call npx tsc --noEmit || (echo [ERREUR] Erreurs TypeScript. & goto fin)
echo.
echo === Compilation d'essai de l'installateur Windows
call npm run desktop:win > build-apres-correctif2.log 2>&1
if errorlevel 1 (echo [ERREUR] La compilation a echoue : voir build-apres-correctif2.log & goto fin)
echo [OK] Compilation reussie. Installateur dans release\
:fin
echo.
pause

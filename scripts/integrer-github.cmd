@echo off
rem ============================================================================
rem  BZ Connect : recuperer GitHub en gardant nos changements de
rem  src\data\keys.ts et src\data\settings.ts (deja fusionnes avec ceux de Martin
rem  dans le dossier fusion\). Les autres changements locaux ne sont pas touches.
rem ============================================================================
setlocal
cd /d "%~dp0.."
title BZ Connect - integration GitHub
if not exist "fusion\keys.ts" (echo [ERREUR] Dossier fusion introuvable. & goto fin)
if not exist "fusion\settings.ts" (echo [ERREUR] Dossier fusion introuvable. & goto fin)

echo === Recuperation de GitHub
git fetch origin main || goto fin
rem Nos versions fusionnees sont dans fusion\ : on remet temporairement celles du dernier commit
git checkout -- src/data/keys.ts src/data/settings.ts || goto fin
git pull --ff-only origin main || (echo [ERREUR] Recuperation impossible : rien d'autre n'a ete modifie. Les versions fusionnees sont toujours dans fusion\. & goto fin)

echo.
echo === Versions fusionnees (Martin + touches et places gardees)
copy /y "fusion\keys.ts" "src\data\keys.ts" >nul || goto fin
copy /y "fusion\settings.ts" "src\data\settings.ts" >nul || goto fin
rmdir /s /q fusion
git diff --stat

echo.
echo === Verification TypeScript
call npx tsc --noEmit || (echo [ERREUR] Erreurs TypeScript. & goto fin)
echo.
echo === Tests
call node --test tests/
echo.
echo [OK] GitHub recupere, nos changements gardes. Pour envoyer : scripts\publier-github.cmd
:fin
echo.
pause

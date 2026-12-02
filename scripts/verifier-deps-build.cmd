@echo off
rem Verifie que tar / minimatch forces par "overrides" marchent avec les outils de build
setlocal
cd /d "%~dp0.."
node scripts\verifier-deps-build.cjs > verif-deps-apres.txt 2>&1
type verif-deps-apres.txt
echo.
pause

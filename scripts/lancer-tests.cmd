@echo off
rem Verifie les types (tsc) puis lance tous les tests ; resultat dans tests-resultat.txt (racine du projet, ignore par git)
cd /d "%~dp0.."
echo === Verification des types (tsc) === > tests-resultat.txt
call npx tsc --noEmit >> tests-resultat.txt 2>&1
echo Code tsc : %ERRORLEVEL% >> tests-resultat.txt
echo === Tests === >> tests-resultat.txt
node --test "tests/*.mjs" >> tests-resultat.txt 2>&1
echo Code de sortie : %ERRORLEVEL% >> tests-resultat.txt
findstr /c:"pass " /c:"fail " /c:"Code" tests-resultat.txt
echo.
echo Resultat complet : tests-resultat.txt
timeout /t 5 >nul

@echo off
rem Lance tous les tests du projet ; resultat dans tests-resultat.txt (racine du projet, ignore par git)
cd /d "%~dp0.."
node --test "tests/*.mjs" > tests-resultat.txt 2>&1
echo Code de sortie : %ERRORLEVEL% >> tests-resultat.txt
findstr /c:"pass " /c:"fail " /c:"Code de sortie" tests-resultat.txt
echo.
echo Resultat complet : tests-resultat.txt
timeout /t 5 >nul

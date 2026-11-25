@echo off
rem Installateur Windows de test (accepte les certificats de electron\trusted-hosts.json)
rem Sortie dans release-test pour ne pas toucher aux fichiers de release
cd /d "%~dp0.."
call npm run desktop:win:test -- -c.directories.output=release-test
echo.
pause

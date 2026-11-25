@echo off
rem Installateur Windows pour les clients (release\Bz-Direct-Setup-x.y.z.exe)
cd /d "%~dp0.."
call npm run desktop:win
echo.
pause

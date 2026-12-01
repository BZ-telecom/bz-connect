@echo off
rem Lance le nettoyage (voir nettoyage-modules.ps1) sans changer la politique PowerShell.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nettoyage-modules.ps1"
pause

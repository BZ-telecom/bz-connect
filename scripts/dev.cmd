@echo off
REM Lance le serveur de developpement (Vite) : https://<IP>:5173
cd /d "%~dp0.."
title BZ Connect - npm run dev
call npm run dev
pause

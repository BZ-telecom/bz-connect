@echo off
rem Trouve le port SIP UDP de sip04 (rapport : Claude outputs\sip-port-scan.txt)
cd /d "%~dp0.."
node tests\sip-port-scan.cjs sip04.bztelecom.ca 5060 5300
echo.
pause

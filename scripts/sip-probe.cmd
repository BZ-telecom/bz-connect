@echo off
rem Diagnostic reseau SIP vers le PBX (rapport : release-test\sip-probe.txt)
cd /d "%~dp0.."
node tests\sip-probe.cjs sip111.bztelecom.ca 5174 111
echo.
pause

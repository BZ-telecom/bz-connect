@echo off
rem Auto-test du mode SIP classique dans l app de bureau, contre un PBX simule (aucun vrai appel)
rem Rapport : release-test\sip-selftest.txt
cd /d "%~dp0.."
call npm run build
set BZ_SIP_SELFTEST=1
call npx electron .
echo.
type release-test\sip-selftest.txt
echo.
pause

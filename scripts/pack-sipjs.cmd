@echo off
rem Archive de sip.js pour les tests du mode SIP (dossier release-test, ignore par git)
cd /d "%~dp0.."
if not exist release-test mkdir release-test
powershell -NoProfile -Command "Compress-Archive -Path node_modules\sip.js\lib,node_modules\sip.js\package.json -DestinationPath release-test\sipjs.zip -Force"
echo termine > release-test\sipjs.done

@echo off
rem BZ Connect : rapport des vulnerabilites npm (lecture seule, ne modifie rien)
cd /d "%~dp0.."
title BZ Connect - audit npm
call npm audit --json > audit-npm.json
call npm ls --depth=0 > audit-npm-ls.txt 2>&1
call node -v > audit-node.txt
call npm -v >> audit-node.txt
echo [OK] Rapport ecrit : audit-npm.json

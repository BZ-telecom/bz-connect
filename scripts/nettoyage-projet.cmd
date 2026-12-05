@echo off
rem BZ Connect : nettoyage du projet (5 decembre 2026)
rem  1. Retire du depot les fichiers que plus rien n'utilise (toujours recuperables dans l'historique git).
rem  2. Range les fichiers de travail non suivis (rapports, logs, zips) dans _archives\ (ignore par git).
rem Rien n'est efface definitivement. Ne touche pas a la connexion SIP, release\ ni release-test\.
cd /d "%~dp0.."
echo === Fichiers retires du depot === > nettoyage-resultat.txt
for %%F in (src\views\parking.html scripts\integrer-github.cmd scripts\audit-npm.cmd scripts\push-github.cmd scripts\remplacer-github.cmd scripts\nettoyage-modules.cmd scripts\nettoyage-modules.ps1) do (
  git rm -q --ignore-unmatch "%%F" >> nettoyage-resultat.txt 2>&1
  echo %%F >> nettoyage-resultat.txt
)
git rm -q --cached --ignore-unmatch src.zip >> nettoyage-resultat.txt 2>&1
echo src.zip (retire du suivi git) >> nettoyage-resultat.txt
echo === Ranges dans _archives === >> nettoyage-resultat.txt
if not exist _archives mkdir _archives
if not exist _archives\scripts mkdir _archives\scripts
for %%F in (audit-node.txt audit-npm.json audit-npm-apres.json audit-npm-apres2.json audit-npm-ls.txt build-apres-correctif.log build-apres-correctif2.log verif-deps-avant.txt verif-deps-apres.txt src.zip "src (2).zip") do (
  if exist %%F (
    move /y %%F _archives\ >nul
    echo %%~F >> nettoyage-resultat.txt
  )
)
for %%F in (installer-et-publier.cmd corriger-vulnerabilites.cmd corriger-vulnerabilites-2.cmd) do (
  if exist scripts\%%F (
    move /y scripts\%%F _archives\scripts\ >nul
    echo scripts\%%F >> nettoyage-resultat.txt
  )
)
echo Termine. >> nettoyage-resultat.txt
type nettoyage-resultat.txt
timeout /t 5 >nul

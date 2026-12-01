@echo off
rem Met GitHub (BZ-telecom/bz-connect) exactement a l'image de ce dossier :
rem fichiers modifies remplaces, fichiers absents d'ici supprimes sur GitHub.
rem L'historique de GitHub est garde (fusion « ours ») : rien n'est efface de l'historique,
rem seul le contenu final est celui de ce dossier.
rem Journal : Claude outputs\github-sync.log
setlocal EnableDelayedExpansion
cd /d "%~dp0.."
set "GIT="
where git >nul 2>&1 && set "GIT=git"
if not defined GIT (
  for /d %%D in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do (
    if exist "%%D\resources\app\git\cmd\git.exe" set "GIT=%%D\resources\app\git\cmd\git.exe"
  )
)
if not defined GIT ( echo [ERREUR] Git introuvable & pause & exit /b 1 )
if not exist "Claude outputs" mkdir "Claude outputs"
set "LOG=Claude outputs\github-sync.log"
> "%LOG%" echo === %DATE% %TIME%

echo Recuperation de GitHub...
"!GIT!" fetch origin >> "%LOG%" 2>&1 || ( type "%LOG%" & echo [ERREUR] fetch & pause & exit /b 1 )

>> "%LOG%" echo.
>> "%LOG%" echo === Commits presents sur GitHub et absents d'ici :
"!GIT!" log --oneline --format="%%h %%ad %%an : %%s" --date=short main..origin/main >> "%LOG%" 2>&1
>> "%LOG%" echo.
>> "%LOG%" echo === Fichiers que ces commits avaient modifies :
"!GIT!" diff --stat main...origin/main >> "%LOG%" 2>&1

rem Securite : aucun changement local non enregistre
"!GIT!" add -A >> "%LOG%" 2>&1
"!GIT!" diff --cached --quiet || "!GIT!" commit -m "Mise a jour avant synchronisation" >> "%LOG%" 2>&1

rem Fusion qui garde exactement le contenu d'ici
"!GIT!" merge -s ours --allow-unrelated-histories --no-edit -m "BZ Connect : contenu de GitHub remplace par la version locale" origin/main >> "%LOG%" 2>&1 || ( type "%LOG%" & echo [ERREUR] fusion & pause & exit /b 1 )

>> "%LOG%" echo.
>> "%LOG%" echo === Envoi
"!GIT!" push -u origin main >> "%LOG%" 2>&1
if errorlevel 1 (
  >> "%LOG%" echo [ERREUR] L'envoi a echoue.
) else (
  >> "%LOG%" echo [OK] GitHub est a jour : https://github.com/BZ-telecom/bz-connect
  >> "%LOG%" echo === Verification : differences entre ici et GitHub (doit etre vide)
  "!GIT!" diff --stat HEAD origin/main >> "%LOG%" 2>&1
)
"!GIT!" log --oneline -3 >> "%LOG%" 2>&1
type "%LOG%"
pause

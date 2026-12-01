@echo off
rem Envoie le projet sur GitHub (https://github.com/BZ-telecom/bz-connect)
rem Ne pousse jamais les secrets : voir .gitignore (cles, certificats, .env).
setlocal EnableDelayedExpansion
cd /d "%~dp0.."
set "REMOTE=https://github.com/BZ-telecom/bz-connect.git"

rem --- Git : celui du systeme, sinon celui de GitHub Desktop
set "GIT="
where git >nul 2>&1 && set "GIT=git"
if not defined GIT (
  for /d %%D in ("%LOCALAPPDATA%\GitHubDesktop\app-*") do (
    if exist "%%D\resources\app\git\cmd\git.exe" set "GIT=%%D\resources\app\git\cmd\git.exe"
  )
)
if not defined GIT (
  echo [ERREUR] Git introuvable. Installe Git for Windows : https://git-scm.com/download/win
  pause & exit /b 1
)
echo Git : !GIT!

rem --- Depot
if not exist ".git" (
  "!GIT!" init -b main || (pause & exit /b 1)
)
"!GIT!" remote get-url origin >nul 2>&1 || "!GIT!" remote add origin %REMOTE%
"!GIT!" remote set-url origin %REMOTE%

rem --- Identite de l'auteur des commits (demandee une seule fois)
set "GNAME=" & set "GMAIL="
for /f "delims=" %%A in ('"!GIT!" config user.name 2^>nul') do set "GNAME=%%A"
for /f "delims=" %%A in ('"!GIT!" config user.email 2^>nul') do set "GMAIL=%%A"
rem Sans identite git configuree : celle de BZ Telecom, pour ce depot seulement
if not defined GNAME "!GIT!" config user.name "BZ Telecom"
if not defined GMAIL "!GIT!" config user.email "telecom@bzinc.ca"

rem --- Ajout des fichiers
"!GIT!" add -A || (pause & exit /b 1)

rem --- Securite : aucun secret ne doit etre suivi
"!GIT!" ls-files | findstr /i /r "\.pem$ \.key$ \.p12$ \.pfx$ \.jks$ \.keystore$ \.env$ ^certs/" > "%TEMP%\bz-secrets.txt"
for %%S in ("%TEMP%\bz-secrets.txt") do if %%~zS gtr 0 (
  echo [ARRET] Des fichiers sensibles seraient envoyes :
  type "%TEMP%\bz-secrets.txt"
  echo Rien n'a ete envoye.
  pause & exit /b 1
)

rem --- Commit (version lue dans package.json)
set "VER="
for /f "tokens=2 delims=:, " %%V in ('findstr /c:"\"version\"" package.json') do if not defined VER set "VER=%%~V"
> "%TEMP%\bz-commit.txt" (
  echo BZ Connect !VER! : softphone BZ Telecom pour FreePBX
  echo.
  echo Application Windows et Mac ^(Electron^), Android et iOS ^(Capacitor^) et web.
  echo Notes de version : README.md, section Historique des versions.
  echo.
  echo Co-Authored-By: Claude Opus 5.5 ^<noreply@anthropic.com^>
  echo Claude-Session: https://claude.ai/code/session_019gBkmkFWkN4k9PXXKtLGo6
)
"!GIT!" diff --cached --quiet || "!GIT!" commit -F "%TEMP%\bz-commit.txt" || (pause & exit /b 1)

rem --- Envoi (une fenetre de connexion GitHub peut s'ouvrir)
echo.
echo Envoi vers %REMOTE% ...
"!GIT!" push -u origin main
if errorlevel 1 (
  echo.
  echo [ERREUR] L'envoi a echoue. Causes possibles :
  echo  - connexion GitHub refusee ^(compte sans acces a BZ-telecom/bz-connect^)
  echo  - le depot GitHub contient des commits absents d'ici ^(fais d'abord : git pull --rebase origin main^)
  echo Rien n'a ete ecrase sur GitHub.
) else (
  echo.
  echo [OK] Projet envoye sur https://github.com/BZ-telecom/bz-connect
)
"!GIT!" log --oneline -1
pause

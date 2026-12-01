@echo off
rem APK Android de test (release\BZ-Connect-Android.apk), à installer à la main sur le téléphone
cd /d "%~dp0.."
if not defined JAVA_HOME if exist "%ProgramFiles%\Android\Android Studio\jbr" set "JAVA_HOME=%ProgramFiles%\Android\Android Studio\jbr"
call npm run build || goto fin
call npx cap sync android || goto fin
pushd android
call gradlew.bat assembleDebug
set ERR=%ERRORLEVEL%
popd
if not "%ERR%"=="0" goto fin
if not exist release mkdir release
copy /y android\app\build\outputs\apk\debug\app-debug.apk release\BZ-Connect-Android.apk >nul
echo.
echo APK : release\BZ-Connect-Android.apk
:fin
echo.
pause

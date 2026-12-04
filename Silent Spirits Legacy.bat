@echo off
title Silent Spirits Legacy
echo.
echo  ============================================
echo   SILENT SPIRITS LEGACY - Temple of Frequency
echo  ============================================
echo.
cd /d "%~dp0"

set "PY="
if exist ".venv\Scripts\python.exe" set "PY=.venv\Scripts\python.exe"
if not defined PY where python >nul 2>nul & if not defined PY set "PY=python"
if not defined PY goto nopython

echo [*] Freeing any stuck server on port 8888...
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 8888 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }" >nul 2>nul

echo [*] Starting local server...
start "SSL-Server" /min cmd /c ".venv\Scripts\python.exe meditation-app\src\web\server.py 2>nul || python meditation-app\src\web\server.py 2>nul"

set TRIES=0
:waitloop
timeout /t 1 /nobreak >nul
powershell -NoProfile -Command "try{Invoke-WebRequest -Uri 'http://127.0.0.1:8888/src/web/player.html' -UseBasicParsing -TimeoutSec 2|Out-Null;exit 0}catch{exit 1}" >nul 2>nul
if not errorlevel 1 goto up
set /a TRIES=TRIES+1
if %TRIES% lss 15 goto waitloop
echo [X] Server did not start. Check that port 8888 is free.
pause
exit /b 1

:up
echo [*] Server is up - opening the Temple...
start "" "http://127.0.0.1:8888/src/web/player.html"
echo.
echo  The app is open. You can minimize or close this window;
echo  the server keeps running until you close the SSL-Server window.
echo.
timeout /t 4 >nul
exit /b 0

:nopython
echo [X] Python not found. Install Python 3 or restore the .venv folder.
pause
exit /b 1

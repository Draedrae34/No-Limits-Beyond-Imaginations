@echo off
REM Start the local meditation app server without interactive prompts
REM Usage: double-click this file or run from cmd in the repo root

pushd "%~dp0"

REM Prefer the project virtualenv Python if available
IF EXIST ".\.venv\Scripts\python.exe" (
    .\.venv\Scripts\python.exe ".\meditation-app\src\web\server.py"
) ELSE IF EXIST ".\venv\Scripts\python.exe" (
    .\venv\Scripts\python.exe ".\meditation-app\src\web\server.py"
) ELSE (
    python ".\meditation-app\src\web\server.py"
)

popd

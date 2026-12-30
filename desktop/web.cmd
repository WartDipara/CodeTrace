@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0CodeTrace Studio.exe" "%~dp0resources\app\web\server.cjs" --open
if errorlevel 1 (
    set /p "CT_REPLY=Startup failed. Press Enter to close."
    exit /b 1
)

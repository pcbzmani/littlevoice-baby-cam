@echo off
setlocal
cd /d "%~dp0"

set PORT=8787
set URL=http://127.0.0.1:%PORT%

echo.
echo  ============================================================
echo   LittleVoice - 100%% Offline Private Baby Cam
echo   Local-Only Address: %URL%
echo   Zero cloud calls - Zero data shared online
echo  ============================================================
echo.

where node >nul 2>&1
if %ERRORLEVEL%==0 (
  start "" "%URL%"
  node server.mjs
  goto :eof
)

where python >nul 2>&1
if %ERRORLEVEL%==0 (
  start "" "%URL%"
  python -m http.server %PORT% --bind 127.0.0.1
  goto :eof
)

echo [ERROR] Neither Node.js nor Python was found on PATH.
echo Please install Node.js or Python to run the local loopback server.
pause

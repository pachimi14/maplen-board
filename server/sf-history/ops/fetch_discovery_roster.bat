@echo off
rem Manual launch: double-click after new equipment is added (see README.md in this folder).
cd /d "%~dp0.."
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" ops\fetch_discovery_roster.py %*
) else (
    python ops\fetch_discovery_roster.py %*
)
set RC=%ERRORLEVEL%
echo.
echo exit code: %RC%
pause
exit /b %RC%

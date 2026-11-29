@echo off
cd /d "%~dp0"
title SoccerBot Scoreboard

set PY=
python --version >nul 2>&1 && set PY=python
if defined PY goto run

py -3 --version >nul 2>&1 && set PY=py -3
if defined PY goto run

echo Python was not found. Installing Python 3.13 with winget...
winget install -e --id Python.Python.3.13 --accept-package-agreements --accept-source-agreements
echo.
echo Python installed. Close this window and double-click start.bat again.
pause
exit /b

:run
%PY% server.py
echo.
echo The server stopped.
pause

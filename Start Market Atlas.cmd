@echo off
setlocal
cd /d "%~dp0"
set "ATLAS_PYTHON=python"
if exist ".venv\Scripts\python.exe" set "ATLAS_PYTHON=.venv\Scripts\python.exe"
"%ATLAS_PYTHON%" -c "import fastapi, uvicorn, dotenv, requests" >nul 2>&1
if errorlevel 1 (
    echo Install the dependencies first. See README.md for the commands.
    pause
    exit /b 1
)
echo Open the localhost address shown below after startup.
"%ATLAS_PYTHON%" -B app.py
if errorlevel 1 pause

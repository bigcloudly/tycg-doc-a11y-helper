@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
for %%I in ("%~dp0..") do set "REPO_ROOT=%%~fI"
set "PACK_PYTHON=%REPO_ROOT%\.venv\Scripts\python.exe"
if exist "%PACK_PYTHON%" goto venv
py -3 -c "import sys" >nul 2>&1
if errorlevel 1 goto fallback
py -3 "%~dp0pack_extension.py"
goto finish

:venv
"%PACK_PYTHON%" "%~dp0pack_extension.py"
goto finish

:fallback
python "%~dp0pack_extension.py"

:finish
set "PACK_EXIT=%errorlevel%"
if "%PACK_NO_PAUSE%"=="1" exit /b %PACK_EXIT%
pause
exit /b %PACK_EXIT%

@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
for %%I in ("%~dp0..") do set "REPO_ROOT=%%~fI"
set "PACK_PYTHON=%REPO_ROOT%\.venv\Scripts\python.exe"
if exist "%PACK_PYTHON%" goto venv
py -3 -c "import sys" >nul 2>&1
if errorlevel 1 goto fallback
py -3 "%~dp0pack_extension.py" %*
goto finish

:venv
"%PACK_PYTHON%" "%~dp0pack_extension.py" %*
goto finish

:fallback
python "%~dp0pack_extension.py" %*

:finish
set "PACK_EXIT=%errorlevel%"
for %%A in (%*) do if /i "%%~A"=="--no-pause" exit /b %PACK_EXIT%
set "PACK_COMMAND=%CMDCMDLINE%"
set PACK_COMMAND | findstr /i /c:" /c" >nul
if not errorlevel 1 pause
exit /b %PACK_EXIT%

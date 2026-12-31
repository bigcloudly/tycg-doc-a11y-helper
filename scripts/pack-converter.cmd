@echo off
setlocal DisableDelayedExpansion
"%SystemRoot%\System32\chcp.com" 65001 >nul
for %%I in ("%~dp0..") do set "REPO_ROOT=%%~fI"
set "PACK_PYTHON=%REPO_ROOT%\.venv\Scripts\python.exe"
if exist "%PACK_PYTHON%" goto venv
if not exist "%SystemRoot%\py.exe" goto missing
"%SystemRoot%\py.exe" -3 "%~dp0pack_converter.py"
goto finish

:venv
"%PACK_PYTHON%" "%~dp0pack_converter.py"
goto finish

:missing
echo 請建立 .venv 或安裝 Windows Python Launcher。
set "PACK_EXIT=1"
goto wait

:finish
set "PACK_EXIT=%errorlevel%"
:wait
pause
exit /b %PACK_EXIT%

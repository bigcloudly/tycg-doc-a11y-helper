@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
set "RELEASE_PYTHON=%~dp0..\.venv\Scripts\python.exe"
if not exist "%RELEASE_PYTHON%" set "RELEASE_PYTHON=python"
if "%~1"=="" goto prompt
"%RELEASE_PYTHON%" "%~dp0release.py" %*
exit /b %errorlevel%

:prompt
set "RELEASE_VERSION="
set /p "RELEASE_VERSION=請輸入發佈版本（例如 0.2.0） "
"%RELEASE_PYTHON%" "%~dp0release.py"
exit /b %errorlevel%

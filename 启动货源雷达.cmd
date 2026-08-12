@echo off
setlocal
cd /d "%~dp0"
title LDXP Radar

set "LDXP_POWERSHELL=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%LDXP_POWERSHELL%" set "LDXP_POWERSHELL=powershell.exe"

"%LDXP_POWERSHELL%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-desktop.ps1" %*
set "LDXP_EXIT_CODE=%ERRORLEVEL%"

if not "%LDXP_EXIT_CODE%"=="0" (
  echo.
  echo LDXP Radar could not start. Review the message above.
  pause
)

exit /b %LDXP_EXIT_CODE%

@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-omr.ps1"
if errorlevel 1 (
  echo See README.md for manual installation.
  pause
  exit /b 1
)
echo Ready. Go back to the studio and import a printed score.
pause

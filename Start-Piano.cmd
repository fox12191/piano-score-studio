@echo off
setlocal
set "APP=%~dp0release\v0.8.0\PianoScoreStudio-win32-x64\PianoScoreStudio.exe"
if not exist "%APP%" (
  echo Desktop build not found. See README.md for the build steps.
  pause
  exit /b 1
)
start "" "%APP%"

@echo off
setlocal
cd /d "%~dp0"
title UBI Forge Compact 1.5.1 (Neutralino)
if not exist release\UBI-Forge-Neutralino-1.5.1-Windows-x64.exe (
  echo Executable not found. Building it now...
  call build-neutralino.cmd
  if errorlevel 1 exit /b 1
)
start "" "release\UBI-Forge-Neutralino-1.5.1-Windows-x64.exe"
endlocal

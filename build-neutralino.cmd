@echo off
setlocal
cd /d "%~dp0"
title Build UBI Forge Compact (Neutralino)
if not exist node_modules (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 exit /b 1
)
node scripts\build-neutralino.mjs
if errorlevel 1 exit /b 1
echo.
echo Neutralino build completed: release\UBI-Forge-Neutralino-1.5.1-Windows-x64.exe
echo Self-contained web file: release\index.html
endlocal

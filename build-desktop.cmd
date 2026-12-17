@echo off
setlocal
cd /d "%~dp0"
title Build UBI Forge Desktop
if not exist node_modules (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 exit /b 1
)
call npm run build
if errorlevel 1 exit /b 1
call npx electron-builder --config electron-builder.yml --win portable --x64
if errorlevel 1 exit /b 1
echo.
echo Build completed: release\UBI-Forge-1.5.1-Windows-x64.exe
endlocal

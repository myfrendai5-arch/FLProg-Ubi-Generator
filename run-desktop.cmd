@echo off
setlocal
cd /d "%~dp0"
title UBI Forge Desktop
if not exist node_modules (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 exit /b 1
)
echo Building renderer...
call npm run build
if errorlevel 1 exit /b 1
echo Starting UBI Forge Desktop...
call npx electron electron/main.cjs
endlocal

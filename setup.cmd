@echo off
rem Double-click to set up the WebUntis MCP server on Windows.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Opening https://nodejs.org - install the LTS version, then double-click this file again.
  start https://nodejs.org
  pause
  exit /b 1
)
node setup.js
echo.
pause

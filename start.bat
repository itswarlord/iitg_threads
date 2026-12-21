@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [start] ERROR: Node.js 20+ is required but "node" was not found in PATH.
  exit /b 1
)
node scripts\start.mjs %*

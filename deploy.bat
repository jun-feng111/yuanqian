@echo off
chcp 65001 >nul
cd /d "%~dp0"

if "%1"=="secret" (
  node tools\deploy.mjs secret
) else (
  node tools\deploy.mjs
)

echo.
pause

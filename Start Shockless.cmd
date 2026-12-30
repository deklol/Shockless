@echo off
cd /d "%~dp0"
node src\shockless-app\scripts\start-latest.mjs
if errorlevel 1 pause

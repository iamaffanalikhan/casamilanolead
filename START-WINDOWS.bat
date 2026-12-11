@echo off
REM Casa Milano Lead Desk - start on a Windows PC or server
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Install the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (echo Installing, please wait... & call npm install --omit=dev)
if not exist .env copy .env.example .env >nul
echo.
echo Starting Lead Desk. Open http://localhost:3000 in your browser (or the PORT in .env).
echo Keep this window open while people are using the system.
echo.
node src/server.js
pause

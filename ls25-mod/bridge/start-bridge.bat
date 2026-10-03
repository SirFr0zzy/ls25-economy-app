@echo off
rem Startet die LS25 Wirtschafts-Bridge (Node.js 22.9+ muss installiert sein)
cd /d "%~dp0"
if not exist .env copy .env.example .env >nul
node --env-file-if-exists=.env server.js
pause

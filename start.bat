@echo off
cd /d "%~dp0"
if not defined ADMIN_PASSWORD set /p ADMIN_PASSWORD=Password for the /data page: 
start http://localhost:3000
node server.js

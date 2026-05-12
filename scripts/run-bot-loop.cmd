@echo off
cd /d D:\botdiscord

:loop
node index.js >> bot.out.log 2>> bot.err.log
timeout /t 3 /nobreak >nul
goto loop

@echo off
chcp 65001 >nul
rem 더블클릭하면 이 창에서 봇을 켭니다. 창을 닫으면 봇도 꺼집니다.
rem 창 없이 켜거나 PC를 켤 때 자동으로 켜지게 하려면 manage.bat을 쓰세요.
title Claude Discord Bot
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-bot.ps1" foreground
echo.
echo 봇이 종료되었습니다. 위의 메시지를 확인하세요.
pause

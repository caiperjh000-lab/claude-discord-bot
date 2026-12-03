@echo off
rem 더블클릭으로 봇을 켭니다. 어느 폴더에서 열어도 이 파일이 있는 봇 폴더에서 실행합니다.
rem npm.cmd를 직접 부르므로 PowerShell 실행 정책의 영향을 받지 않습니다.
chcp 65001 >nul
title Claude Discord Bot
cd /d "%~dp0"
call npm.cmd start
echo.
echo 봇이 종료되었습니다. 위의 메시지를 확인하세요.
pause

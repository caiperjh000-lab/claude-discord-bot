@echo off
chcp 65001 >nul
rem 봇 관리 (더블클릭하면 메뉴): 설치·설정, 켜기, 끄기, 다시 켜기, 로그 보기, 자동 시작 등록/해제, 업데이트
title Claude Discord Bot 관리
rem 아래 줄은 나누지 않습니다: 업데이트가 이 파일을 바꿔도, 이미 읽어 둔 한 줄이라 끝까지 그대로 실행됩니다. (맨 끝은 끝난 값을 그대로 돌려주는 부분)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-bot.ps1" %* & (if not "%~1"=="" pause) & call exit /b %%ERRORLEVEL%%

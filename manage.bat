@echo off
chcp 65001 >nul
rem 봇 관리: 켜기, 끄기, 다시 켜기, 로그 보기, PC를 켜면 자동 시작 등록/해제
title Claude Discord Bot 관리
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-bot.ps1" %*
if "%~1"=="" exit /b
pause

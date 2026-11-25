@echo off
chcp 65001 >nul
rem Antigravity 한글화 패치를 지우고 원래대로 되돌리기
call "%~dp0install.cmd" --restore

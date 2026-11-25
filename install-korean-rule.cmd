@echo off
chcp 65001 >nul
rem 에이전트가 항상 한국어로 답하도록 전역 규칙을 추가합니다.
set "DST=%USERPROFILE%\.gemini\config\rules"
if not exist "%DST%" mkdir "%DST%"
if exist "%DST%\korean.md" (
  echo 이미 있어요: %DST%\korean.md
) else (
  copy /Y "%~dp0rules\korean.md" "%DST%\korean.md" >nul
  echo 추가했어요: %DST%\korean.md
)
echo 앱의 사용자 지정 ^> 스킬 및 규칙 에서 확인할 수 있어요.
echo.
pause

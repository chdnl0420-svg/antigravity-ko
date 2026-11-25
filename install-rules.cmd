@echo off
chcp 65001 >nul
rem 에이전트 전역 규칙을 추가합니다: 한국어로 답하기(korean.md), 만든 산출물 채팅에 보여주기(artifacts.md)
set "DST=%USERPROFILE%\.gemini\config\rules"
if not exist "%DST%" mkdir "%DST%"
for %%F in ("%~dp0rules\*.md") do (
  if exist "%DST%\%%~nxF" (
    echo 이미 있어요: %DST%\%%~nxF
  ) else (
    copy /Y "%%F" "%DST%\%%~nxF" >nul
    echo 추가했어요: %DST%\%%~nxF
  )
)
echo 앱의 사용자 지정 ^> 스킬 및 규칙 에서 확인할 수 있어요.
echo.
pause
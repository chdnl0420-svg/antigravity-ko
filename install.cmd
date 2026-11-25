@echo off
chcp 65001 >nul
setlocal
rem Antigravity 한글화 패치 적용 (업데이트 후 다시 실행해도 됩니다)
set "AG=%LOCALAPPDATA%\Programs\Antigravity\Antigravity.exe"
if not exist "%AG%" (
  echo Antigravity 가 설치된 위치를 찾지 못했어요: %AG%
  goto :end
)
tasklist /FI "IMAGENAME eq Antigravity.exe" /NH | find /I "Antigravity.exe" >nul
if not errorlevel 1 (
  echo Antigravity 를 완전히 종료한 뒤 다시 실행해 주세요.
  goto :end
)
where node >nul 2>nul
if not errorlevel 1 (
  node "%~dp0patch.js" %*
) else (
  rem Node.js 가 없으면 Antigravity 에 들어 있는 Node 를 사용
  set "ELECTRON_RUN_AS_NODE=1"
  "%AG%" "%~dp0patch.js" %*
)
:end
echo.
pause

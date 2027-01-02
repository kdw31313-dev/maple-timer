@echo off
chcp 65001 >nul
cd /d "%~dp0.."
echo 화장한 비올레타 자동 클릭 로컬 도우미를 시작합니다 (기본 OFF)...
echo 창에서 on 을 입력하면 자동 클릭이 켜지고, off 를 입력하면 꺼집니다.
echo.
node "automation\helper-server.cjs" %*
pause

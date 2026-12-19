@echo off
cd /d "%~dp0"
echo.
echo App Treinos rodando em http://localhost:8000
echo No celular (mesmo Wi-Fi), use um destes enderecos:
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do for /f "tokens=*" %%b in ("%%a") do echo   http://%%b:8000
echo.
echo Feche esta janela para parar.
start "" http://localhost:8000
python -m http.server 8000

@echo off
setlocal
chcp 65001 >nul

set "EXE=%~dp0launcher\dist\NaoBotLauncher.exe"
if exist "%EXE%" (
    start "" /D "%~dp0" "%EXE%" %*
    exit /b 0
)

echo [NaoBot Launcher] ยังไม่ได้คอมไพล์ไฟล์ NaoBotLauncher.exe
echo กรุณารันคำสั่งนี้ใน PowerShell ที่โฟลเดอร์โปรเจกต์ก่อนใช้งาน:
echo.
echo     .\scripts\install-launcher.ps1
echo.
pause
exit /b 1

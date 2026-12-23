@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\export-to-usb.ps1" %*
set "EXPORT_EXIT=%ERRORLEVEL%"
echo.
if not "%EXPORT_EXIT%"=="0" echo Export failed. Error code: %EXPORT_EXIT%
pause
exit /b %EXPORT_EXIT%

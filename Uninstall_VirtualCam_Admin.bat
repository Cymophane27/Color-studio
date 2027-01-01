@echo off
cd /d "%~dp0"
set "DLL=%~dp0native\PSEyeVirtualCam64.dll"
if not exist "%DLL%" (
    echo [ERROR] native\PSEyeVirtualCam64.dll not found!
    pause
    exit /b 1
)
net session >nul 2>&1
if %errorLevel% neq 0 (
    powershell -Command "Start-Process -FilePath 'regsvr32.exe' -ArgumentList '/u \"%DLL%\"' -Verb RunAs"
    exit /b 0
)
regsvr32.exe /u "%DLL%"

@echo off
setlocal
set "SCRIPT=%~dp0scripts\install-autostart.ps1"
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator permission...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',([char]34 + $env:SCRIPT + [char]34),'-AutoSetup','-PauseOnExit')"
    exit /b %errorlevel%
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" -AutoSetup -PauseOnExit

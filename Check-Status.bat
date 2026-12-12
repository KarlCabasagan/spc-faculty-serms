@echo off
setlocal
set "SCRIPT=%~dp0scripts\status.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" -PauseOnExit

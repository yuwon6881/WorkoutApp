@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-on-watch.ps1" %*
exit /b %ERRORLEVEL%

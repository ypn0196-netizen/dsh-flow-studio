@echo off
setlocal
chcp 65001 >nul
set "FLOW_NODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%FLOW_NODE%" set "FLOW_NODE=node"
"%FLOW_NODE%" "%~dp0install-desktop.mjs" --no-backup
set "RESULT=%ERRORLEVEL%"
pause
exit /b %RESULT%

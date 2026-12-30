@echo off
cd /d "%~dp0"
set "PY="
for %%P in ("%LOCALAPPDATA%\Programs\Python\Python312\python.exe" "C:\Python314\python.exe") do if not defined PY if exist %%P set "PY=%%~P"
if not defined PY set "PY=python"
"%PY%" server.py %*
if errorlevel 1 pause

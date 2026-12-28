@echo off
cd /d "%~dp0"
echo A abrir o site das fotos das sapatilhas...
start "" "http://127.0.0.1:8765"
py -3 server.py
if errorlevel 1 python server.py
pause

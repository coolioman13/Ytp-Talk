@echo off
title Mario Talk Server
cd /d "%~dp0"
echo Starting Mario Talk at http://127.0.0.1:8765 ...
start "" "http://127.0.0.1:8765/"
python -m http.server 8765 --bind 127.0.0.1

@echo off
title Singalong - keep this window open while you sing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\server.ps1"
if errorlevel 1 pause

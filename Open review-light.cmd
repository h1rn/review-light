@echo off
setlocal
title review-light
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is missing. Install Node.js 20 or newer, then open this file again.
  pause
  exit /b 1
)
where git >nul 2>nul
if errorlevel 1 (
  echo Git is missing. Install Git, then open this file again.
  pause
  exit /b 1
)
node "%~dp0scripts\open-demo.mjs"
if errorlevel 1 pause

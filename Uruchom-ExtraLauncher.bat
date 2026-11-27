@echo off
title ExtraLauncher
cd /d "%~dp0"
if not exist node_modules (
  echo Instalowanie zaleznosci...
  call npm install
  if errorlevel 1 goto error
)
if exist out\main\index.js (
  call npm run start
) else (
  call npm run dev
)
goto end

:error
echo.
echo Nie udalo sie zainstalowac zaleznosci. Sprawdz Node.js i internet.
pause

:end

@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem This script deletes the mod folder it sits in, so it runs from a temporary copy (Windows reads
rem a running script from disk line by line) and from outside that folder.
if /i not "%~1"=="/copy" copy /y "%~f0" "%TEMP%\luk-mods-remove.bat" >nul 2>nul && "%TEMP%\luk-mods-remove.bat" /copy "%~dp0." %*
set "MODDIR=%~dp0."
if /i "%~1"=="/copy" (
  set "MODDIR=%~f2"
  shift /1
  shift /1
)
cd /d "%TEMP%"
chcp 65001 >nul
title Azur Promilia mods by LUK.GG - Remove all mods
rem ==========================================================================================
rem  Azur Promilia (JP) mods by LUK.GG - Remove all mods
rem
rem  Puts the original game files back, removes the Mods button from the launcher and deletes
rem  the mod folder (%LOCALAPPDATA%\luk-mods\azur-promilia-jp). The launcher's "Remove all mods"
rem  button runs this file too.
rem ==========================================================================================
set "PIDARG=-"
if /i "%~1"=="/fromlauncher" set "PIDARG=%~2"

rem Run from a download (no mods' code next to it): use the installed mod folder.
set "INSTALLED=%LOCALAPPDATA%\luk-mods\azur-promilia-jp"
if defined LUKMODS_HOME set "INSTALLED=%LUKMODS_HOME%"
if not exist "%MODDIR%\core\install\revert-all.js" set "MODDIR=%INSTALLED%"
if not exist "%MODDIR%\core\install\revert-all.js" (
  echo  The mods are not installed ^(no %INSTALLED%^), so there is nothing to remove.
  goto :finish
)

echo.
echo  Azur Promilia (JP) mods by LUK.GG - Remove all mods
echo.
echo  This puts the original game files back, removes the Mods button from the launcher
echo  (resources\app\ is deleted and resources\launcher.asar is renamed back to
echo  resources\app.asar) and deletes the mod folder with everything the mods saved,
echo  including the backups of the original game files.
echo.
if not "%PIDARG%"=="-" goto :run
set /p "LUKMODS_GO=  Press Enter to continue, or close this window to cancel..."

:run
call :find_launcher
if not defined LAUNCHER goto :finish

set "ELECTRON_RUN_AS_NODE=1"
set "__COMPAT_LAYER=RunAsInvoker"
"%LAUNCHER%" -e "const a=process.argv.slice(-2);require(require('path').join(a[0],'core','install','revert-all.js')).main({modDir:a[0],fromLauncherPid:a[1]==='-'?null:a[1]}).catch(e=>{console.error('');console.error('  Error: '+e.message);process.exitCode=1})" "%MODDIR%" "%PIDARG%"
set "RC=%ERRORLEVEL%"
set "ELECTRON_RUN_AS_NODE="
set "__COMPAT_LAYER="
if not "%RC%"=="0" echo  Nothing more was changed. Details are in the mod folder's log.txt

:finish
echo.
pause
exit /b

rem ------------------------------------------------------------------------------------------
:find_launcher
set "LAUNCHER="
if defined LUKMODS_LAUNCHER set "LAUNCHER=%LUKMODS_LAUNCHER%"
if defined LAUNCHER exit /b
set "KEY=Microsoft\Windows\CurrentVersion\Uninstall\bbbc3006-6fe5-52d1-8f2c-e554c31fefef"
for %%R in ("HKLM\SOFTWARE\%KEY%" "HKCU\Software\%KEY%" "HKLM\SOFTWARE\WOW6432Node\%KEY%") do (
  if not defined LAUNCHER for /f "tokens=2,*" %%A in ('%SystemRoot%\System32\reg.exe query %%R /v DisplayIcon 2^>nul ^| %SystemRoot%\System32\find.exe /i "DisplayIcon"') do set "LAUNCHER=%%B"
)
if defined LAUNCHER for /f "delims=," %%P in ("%LAUNCHER%") do set "LAUNCHER=%%~P"
if defined LAUNCHER if exist "%LAUNCHER%" exit /b
set "LAUNCHER="
for %%D in (C D E F G H I J K L M N O P Q R S T U V W X Y Z) do (
  if not defined LAUNCHER if exist "%%D:\YostarGames\AZUPRO_JP_Gamelauncher\AZUPRO_JP_Gamelauncher.exe" set "LAUNCHER=%%D:\YostarGames\AZUPRO_JP_Gamelauncher\AZUPRO_JP_Gamelauncher.exe"
)
if defined LAUNCHER exit /b
echo.
echo  The launcher was not found automatically.
set /p "LAUNCHER=  Drag AZUPRO_JP_Gamelauncher.exe into this window and press Enter: "
if defined LAUNCHER set "LAUNCHER=%LAUNCHER:"=%"
if defined LAUNCHER if exist "%LAUNCHER%" exit /b
echo  That file was not found.
set "LAUNCHER="
exit /b

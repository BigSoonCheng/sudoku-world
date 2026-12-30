@echo off
setlocal
chcp 65001 >nul
title Sudoku World
cd /d "%~dp0"
if errorlevel 1 goto directory_error
where node.exe >nul 2>nul
if errorlevel 1 goto node_missing
where npm.cmd >nul 2>nul
if errorlevel 1 goto npm_missing
if not defined SUDOKU_STARTUP_LOG set "SUDOKU_STARTUP_LOG=%~dp0startup.log"
set "SUDOKU_SERVER_LOG=%SUDOKU_STARTUP_LOG%.server-%RANDOM%.log"
>"%SUDOKU_STARTUP_LOG%" echo [%date% %time%] Sudoku World startup
if errorlevel 1 goto log_error
if exist "node_modules\" goto build
echo 正在安装运行所需文件，请稍候……
call npm.cmd install --include=dev >>"%SUDOKU_STARTUP_LOG%" 2>&1
if errorlevel 1 goto failed

:build
echo 正在准备游戏，请稍候……
call npm.cmd run build >>"%SUDOKU_STARTUP_LOG%" 2>&1
if errorlevel 1 goto failed
type "%SUDOKU_STARTUP_LOG%"
echo 正在启动游戏服务。游戏打开后，请保持此窗口运行。
node server.js --open 2>"%SUDOKU_SERVER_LOG%"
set "SUDOKU_EXIT_CODE=%ERRORLEVEL%"
type "%SUDOKU_SERVER_LOG%" >>"%SUDOKU_STARTUP_LOG%"
del /q "%SUDOKU_SERVER_LOG%" >nul 2>nul
if not "%SUDOKU_EXIT_CODE%"=="0" goto failed
echo 游戏服务已停止。
pause
exit /b 0

:failed
echo.
type "%SUDOKU_STARTUP_LOG%"
echo.
echo 启动失败。详细原因已保存在 "%SUDOKU_STARTUP_LOG%" 中。
pause
exit /b 1

:node_missing
echo 未找到 Node.js。请先安装 Node.js 22.12 或更新版本，然后重新启动。
pause
exit /b 1

:npm_missing
echo 未找到 npm。请修复或重新安装 Node.js，然后重新启动。
pause
exit /b 1

:directory_error
echo 无法打开游戏目录，请确认游戏文件夹仍然存在。
pause
exit /b 1

:log_error
echo 无法写入启动日志。请关闭重复的旧启动窗口后再试。
pause
exit /b 1

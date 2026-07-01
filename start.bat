@echo off
chcp 65001 >nul
REM Windows 启动：node server + 打开浏览器
cd /d "%~dp0"
set PORT=7321

where node >nul 2>&1
if errorlevel 1 (
  echo 请先安装 Node.js ^(https://nodejs.org/^) 后重试。
  pause
  exit /b 1
)

if not exist node_modules (
  echo 首次运行，安装依赖…
  call npm install
  if errorlevel 1 (echo 依赖安装失败 & pause & exit /b 1)
)

echo 启动服务（http://127.0.0.1:%PORT%）…
REM 前台启动：服务日志直接输出到本窗口；浏览器就绪后自动打开
start "" /b cmd /c "timeout /t 3 >nul && start "" http://127.0.0.1:%PORT%"
node server\index.js

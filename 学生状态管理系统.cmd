@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title 学生状态管理系统
cd /d "%~dp0"
rem 无 BOM UTF-8（改编码会炸中文）；菜单模式设 SSB_NO_PAUSE=1，子脚本不各自 pause。
rem 新电脑首次安装不在菜单里：直接双击根目录的 一键部署.cmd（见 README §12.1）。
if not "%~1"=="" (
  set "SSB_DIRECT=1"
  for %%A in (start stop reset tailscale lan update lantest) do if /i "/%%A"=="%~1" goto do_%%A
  echo 未知参数：%~1
  echo 可用：/start /stop /reset /tailscale /lan /update /lantest
  if not defined SSB_NO_PAUSE pause
  exit /b 1
)

rem 版本号只读一次，菜单重绘时不重复解析（findstr 比起 node/powershell 快）
set "APP_VER=?"
if exist "%~dp0version.json" (
  for /f "tokens=2 delims=:" %%V in ('findstr /c:"version" "%~dp0version.json"') do (
    for /f "tokens=1 delims=, " %%W in ("%%V") do set "APP_VER=%%~W"
  )
)

rem 跨网地址 / 局域网地址都写在 logs\access-urls.txt 里：启动器每次启动重写，
rem ASCII 的 key=value（local= / lan= / remote=），菜单直接读，不解析中文、不判 BOM。
rem 所以「菜单显示的地址」和「启动器给出的地址」永远是同一份。

:menu
set "SSB_NO_PAUSE=1"
set "STATUS=未运行"
for /f "delims=" %%A in ('netstat -ano -p tcp ^| findstr ":3210 " ^| findstr "LISTENING"') do set "STATUS=运行中"
rem 每次重绘都重读，刚在菜单里启动完服务也能立刻看到地址
set "URL_local="
set "URL_lan="
set "URL_remote="
if exist "%~dp0logs\access-urls.txt" (
  for /f "usebackq tokens=1,* delims==" %%A in ("%~dp0logs\access-urls.txt") do set "URL_%%A=%%B"
)
cls
echo   ===== 学生状态管理系统 !APP_VER! =====   服务：!STATUS!
if "!STATUS!"=="运行中" (
  if defined URL_local echo   本机    !URL_local!
  if defined URL_lan echo   局域网  !URL_lan!     ^<-- 手机连同一 Wi-Fi
  if defined URL_remote echo   跨网    !URL_remote!     ^<-- 手机开 Tailscale
  echo.
)
echo   1 启动/打开界面   2 停止服务   3 更多功能   0 退出
echo.
choice /c 1230 /n /m "请选择 [1-3,0退出]: "
if errorlevel 4 goto do_exit
if errorlevel 3 goto menu_more
if errorlevel 2 goto do_stop
if errorlevel 1 goto do_start
goto menu

:menu_more
cls
echo   ===== 更多功能 =====
echo.
echo   1 重置登录密码      2 检查更新         3 允许局域网访问
echo   4 局域网测试        5 绑定 Tailscale   6 打开备份目录   0 返回
echo.
echo   备份 data\backups\（每天 03:00，留 7 份）  ｜  新电脑首次安装双击根目录 一键部署.cmd
echo.
choice /c 1234560 /n /m "请选择 [1-6,0返回]: "
if errorlevel 7 goto menu
if errorlevel 6 goto do_openbackup
if errorlevel 5 goto do_tailscale
if errorlevel 4 goto do_lantest
if errorlevel 3 goto do_lan
if errorlevel 2 goto do_update
if errorlevel 1 goto do_reset
goto menu_more

:do_start
call "%~dp0tools\启动服务.cmd" & goto done
:do_stop
call "%~dp0tools\停止服务.cmd" & goto done
:do_reset
call "%~dp0tools\重置登录密码.cmd" & goto done
:do_tailscale
call "%~dp0tools\绑定Tailscale.cmd" & goto done
:do_lan
call "%~dp0tools\允许局域网访问.cmd" & goto done
:do_update
call "%~dp0tools\检查更新.cmd" & goto done
:do_openbackup
if not exist "%~dp0data\backups" mkdir "%~dp0data\backups" 2>nul
start "" "%~dp0data\backups"
goto done
:do_lantest
call "%~dp0tools\局域网测试模式.cmd" & goto done
:done
if defined SSB_DIRECT exit /b 0
echo.
echo   按任意键返回菜单…
pause >nul
goto menu
:do_exit
exit /b 0

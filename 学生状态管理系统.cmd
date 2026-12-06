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

rem ---------------------------------------------------------------- 顶部信息
rem 版本号只读一次，菜单重绘时不重复解析（findstr 比起 node/powershell 快）
set "APP_VER=?"
if exist "%~dp0version.json" (
  for /f "tokens=2 delims=:" %%V in ('findstr /c:"version" "%~dp0version.json"') do (
    for /f "tokens=1 delims=, " %%W in ("%%V") do set "APP_VER=%%~W"
  )
)

rem 跨网地址：绑定 Tailscale 时写进 logs\tailscale-url.txt，有就显示，省得去翻文件
set "REMOTE_URL="
if exist "%~dp0logs\tailscale-url.txt" (
  for /f "usebackq delims=" %%U in ("%~dp0logs\tailscale-url.txt") do if not defined REMOTE_URL set "REMOTE_URL=%%U"
)
rem 文件可能带 BOM，第一个字符不是 h 就切掉
if defined REMOTE_URL if not "!REMOTE_URL:~0,1!"=="h" set "REMOTE_URL=!REMOTE_URL:~1!"

rem 局域网地址：启动器每次都会把可用入口写进 logs\access-urls.txt（本机/局域网/跨网 各一行）
rem 注意：findstr 匹配中文在这个 chcp 65001 窗口里不可靠，直接按「：」拆行取第二段
set "LAN_URL="
if exist "%~dp0logs\access-urls.txt" (
  for /f "usebackq tokens=1,2 delims=：" %%A in ("%~dp0logs\access-urls.txt") do (
    if "%%A"=="局域网" if not defined LAN_URL set "LAN_URL=%%B"
  )
)

:menu
set "SSB_NO_PAUSE=1"
set "STATUS=未运行"
for /f "delims=" %%A in ('netstat -ano -p tcp ^| findstr ":3210 " ^| findstr "LISTENING"') do set "STATUS=运行中"
cls
echo   ===== 学生状态管理系统 !APP_VER! =====   服务:!STATUS!
echo   本机    http://127.0.0.1:3210
if defined LAN_URL echo   局域网  !LAN_URL!     ^<-- 手机连同一 Wi-Fi 用这条
if defined REMOTE_URL echo   跨网    !REMOTE_URL!     ^<-- 手机开 Tailscale 用这条
echo.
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
echo   4 局域网测试        5 绑定 Tailscale   0 返回
echo.
if defined REMOTE_URL echo   提示：跨网地址来自 logs\tailscale-url.txt，绑定 Tailscale 后自动出现。
echo   检查更新装完新版本后，回主菜单按 2 停、1 启，新代码才生效。
echo   新电脑首次安装不用走这里：关掉窗口，双击项目根目录的 一键部署.cmd。
echo.
choice /c 123450 /n /m "请选择 [1-5,0返回]: "
if errorlevel 6 goto menu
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
call "%~dp0tools\检查更新.cmd"
rem 服务不是 NSSM 托管时，update.ps1 只替换文件、不重启进程；这里问一句顺手重启
if errorlevel 1 goto done
echo.
echo   如果刚才装了新版本，正在跑的服务还是旧代码。
choice /c yn /n /m "  现在重启服务让新版本生效吗 [y=重启 / n=稍后]: "
if errorlevel 2 goto done
echo.
call "%~dp0tools\停止服务.cmd"
call "%~dp0tools\启动服务.cmd"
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

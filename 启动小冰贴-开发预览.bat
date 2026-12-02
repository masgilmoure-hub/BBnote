@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
echo ============================================
echo   小冰贴 (BBnote) 开发预览模式 (支持热更新)
echo   按 Win+D 显示桌面即可在右侧看到透明插件
echo   右下角系统托盘可管理显隐与锁定
echo ============================================
echo.
npm run tauri dev
pause

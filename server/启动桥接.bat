@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist config.json (
  copy config.example.json config.json >nul
  echo 已生成 config.json，记得用记事本改 token 和推送配置。
  notepad config.json
)
python bot_bridge.py
pause

#!/bin/bash
# ============================================================
#  爸妈故事机 - 一键安装腾讯云代理为系统服务（macOS launchd）
#  作用：注册为登录自启服务，崩溃自动重启，永久解决"服务总停"
#  使用：双击本文件，输入 Mac 开机密码（系统会提示）后即可
# ============================================================

LABEL="com.storymachine.proxy"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
APP_DIR="/Users/dy/Desktop/DY 的知识库搭建/JuJu 的 projects/讲故事模拟器"
PYTHON="/Users/dy/.workbuddy/binaries/python/versions/3.13.12/bin/python3"

echo "=============================================="
echo "  爸妈故事机 - 一键安装腾讯云代理服务"
echo "=============================================="

# 1. 先停掉可能已在跑的手动服务（避免端口冲突）
if lsof -ti:8000 >/dev/null 2>&1; then
  echo "检测到 8000 端口已有服务，先停止它……"
  kill $(lsof -ti:8000) 2>/dev/null
  sleep 1
fi

# 2. 如果已安装过，先卸载旧的
if launchctl list 2>/dev/null | grep -q "$LABEL"; then
  echo "检测到已安装过，先卸载旧服务……"
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
  launchctl unload "$PLIST" 2>/dev/null
  sleep 1
fi

# 3. 写入 plist 配置
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>$PYTHON</string>
        <string>$APP_DIR/server.py</string>
    </array>
    <key>WorkingDirectory</key>
    <string>$APP_DIR</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>/tmp/story_server.log</string>
    <key>StandardErrorPath</key>
    <string>/tmp/story_server.log</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PORT</key>
        <string>8000</string>
    </dict>
</dict>
</plist>
EOF

# 4. 注册并启动
echo "正在注册为系统服务（可能需要输入开机密码）……"
launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load "$PLIST"
sleep 3

# 5. 验证
if lsof -ti:8000 >/dev/null 2>&1; then
  echo ""
  echo "✅ 安装成功！服务已常驻运行："
  echo "   配置密钥：http://127.0.0.1:8000/setup?v=9"
  echo "   故事机：  http://127.0.0.1:8000/"
  echo "   （开机自动启动，崩溃自动重启，无需再手动开启）"
  echo ""
  echo "如需卸载：双击「卸载腾讯云服务.command」"
else
  echo ""
  echo "❌ 服务未能启动，请把窗口内容截图发给丁的助手。"
  echo "日志：/tmp/story_server.log"
  tail -5 /tmp/story_server.log 2>/dev/null
fi
echo ""
echo "本窗口可关闭。"

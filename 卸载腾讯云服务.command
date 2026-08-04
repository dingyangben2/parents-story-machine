#!/bin/bash
# 爸妈故事机 - 卸载腾讯云代理系统服务
LABEL="com.storymachine.proxy"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

echo "正在卸载腾讯云代理服务……"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
launchctl unload "$PLIST" 2>/dev/null
rm -f "$PLIST"
if lsof -ti:8000 >/dev/null 2>&1; then
  kill $(lsof -ti:8000) 2>/dev/null
  echo "已停止正在运行的代理进程。"
fi
echo "✅ 已卸载。以后需要时，双击「启动腾讯云代理.command」即可临时使用。"

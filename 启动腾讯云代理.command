#!/bin/bash
# 爸妈故事机 - 腾讯云签名代理启动器
# 双击此文件即可在 Mac 上启动本地服务（前台运行，请勿关闭此窗口）

cd "/Users/dy/Desktop/DY 的知识库搭建/JuJu 的 projects/讲故事模拟器"
clear
echo "=================================================="
echo "  爸妈故事机 - 腾讯云签名代理"
echo "  状态：运行中（请勿关闭此窗口）"
echo "  配置密钥：http://localhost:8000/setup"
echo "  故事机：  http://localhost:8000/"
echo "  日志文件：/tmp/story_server.log"
echo "=================================================="
echo ""
/Users/dy/.workbuddy/binaries/python/versions/3.13.12/bin/python3 server.py
echo ""
echo "服务已停止。如需重新使用，请再次双击本文件。"


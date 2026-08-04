#!/bin/bash
# 生成「爸妈故事机」macOS 桌面启动器 (.app)
# 用法：cd 项目目录 && bash make-desktop-app.sh
# 依赖：macOS 自带 sips + iconutil（无需安装任何东西）
set -e

PROJ="$(cd "$(dirname "$0")" && pwd)"
cd "$PROJ"

APP_NAME="爸妈故事机"
DEST="$HOME/Desktop/$APP_NAME.app"
SRC_PNG="app-logo-1024.png"

if [ ! -f "$SRC_PNG" ]; then
  echo "缺少 $SRC_PNG，无法生成图标"
  exit 1
fi

# 1) 生成多尺寸图标集
ICONSET="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$ICONSET"
declare -A sizes=( ["icon_16x16.png"]=16 ["icon_16x16@2x.png"]=32 ["icon_32x32.png"]=32 \
  ["icon_32x32@2x.png"]=64 ["icon_128x128.png"]=128 ["icon_128x128@2x.png"]=256 \
  ["icon_256x256.png"]=256 ["icon_256x256@2x.png"]=512 ["icon_512x512.png"]=512 \
  ["icon_512x512@2x.png"]=1024 )
for name in "${!sizes[@]}"; do
  sips -z "${sizes[$name]}" "${sizes[$name]}" "$SRC_PNG" --out "$ICONSET/$name" >/dev/null
done
iconutil -c icns "$ICONSET" -o app-logo.icns
rm -rf "$ICONSET"

# 2) 组装 .app
rm -rf "$DEST"
mkdir -p "$DEST/Contents/MacOS" "$DEST/Contents/Resources"
cp app-logo.icns "$DEST/Contents/Resources/app-logo.icns"

cat > "$DEST/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key><string>$APP_NAME</string>
    <key>CFBundleDisplayName</key><string>$APP_NAME</string>
    <key>CFBundleIdentifier</key><string>com.juju.storymachine.launcher</string>
    <key>CFBundleVersion</key><string>1.0</string>
    <key>CFBundleShortVersionString</key><string>1.0</string>
    <key>CFBundleExecutable</key><string>AppRun</string>
    <key>CFBundleIconFile</key><string>app-logo</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
    <key>LSMinimumSystemVersion</key><string>10.13</string>
    <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

cat > "$DEST/Contents/MacOS/AppRun" <<'RUN'
#!/bin/bash
URL="http://localhost:8000/?v=26"
LABEL="gui/$(id -u)/com.storymachine.proxy"
if ! curl -s -o /dev/null --max-time 2 "$URL"; then
  launchctl kickstart -k "$LABEL" 2>/dev/null
  for i in $(seq 1 12); do
    curl -s -o /dev/null --max-time 1 "http://localhost:8000/api/tcloud/status" && break
    sleep 1
  done
fi
open "$URL"
exit 0
RUN

chmod +x "$DEST/Contents/MacOS/AppRun"
touch "$DEST"
/usr/bin/SetFile -a V "$DEST" 2>/dev/null || true

echo "✅ 已生成：$DEST"
echo "   双击即可打开故事机（服务未起会自动拉起）。"

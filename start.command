#!/usr/bin/env bash
# macOS 双击启动：node server + 打开浏览器
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  osascript -e 'display notification "请先安装 Node.js（brew install node 或官网下载）" with title "MP4→WebP 启动失败"'
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "首次运行，安装依赖…"
  npm install
fi

node server/index.js &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT

# 等端口就绪再开浏览器
for _ in {1..30}; do
  if curl -s "http://127.0.0.1:${PORT:-7321}/api/ffmpeg/status" >/dev/null 2>&1; then break; fi
  sleep 0.3
done
open "http://127.0.0.1:${PORT:-7321}"

wait $SERVER_PID

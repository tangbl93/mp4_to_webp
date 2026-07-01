#!/usr/bin/env bash
set -euo pipefail

FFMPEG="${FFMPEG:-$(brew --prefix ffmpeg-full)/bin/ffmpeg}"
FPS=30
QUALITY=80

usage() {
  echo "用法: $0 <input.mp4> [output.webp]" >&2
  exit 1
}

[[ $# -lt 1 ]] && usage

input="$1"
[[ -f "$input" ]] || { echo "错误: 文件不存在: $input" >&2; exit 1; }

if [[ $# -ge 2 ]]; then
  out="$2"
else
  name="$(basename "${input%.mp4}")"
  mkdir -p output
  out="output/${name}.webp"
fi

mkdir -p "$(dirname "$out")"

"$FFMPEG" -y -hide_banner -i "$input" \
  -vf "fps=${FPS},setpts=N/(${FPS}*TB)" \
  -r "${FPS}" \
  -an \
  -c:v libwebp_anim \
  -q:v "${QUALITY}" \
  -preset photo \
  -loop 0 \
  -f webp \
  "$out"

echo "完成: $out"

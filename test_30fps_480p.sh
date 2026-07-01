#!/usr/bin/env bash
set -euo pipefail

FFMPEG="${FFMPEG:-$(brew --prefix ffmpeg-full)/bin/ffmpeg}"
FPS=30
QUALITY=80
mkdir -p output

shopt -s nullglob
for input in *.mp4; do
  name="${input%.mp4}"
  out="output/${name}.webp"

  "$FFMPEG" -y -hide_banner -ss 0 -t 30 -i "$input" \
    -vf "fps=${FPS},setpts=N/(${FPS}*TB),scale=-2:480:flags=lanczos" \
    -r "${FPS}" \
    -an \
    -c:v libwebp_anim \
    -q:v "${QUALITY}" \
    -preset photo \
    -loop 0 \
    -f webp \
    "$out"

  echo "完成: $out"
done

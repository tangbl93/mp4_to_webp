#!/usr/bin/env bash
# macOS 源码编译带 libwebp 的 ffmpeg → bin/darwin-<arch>/，作为"真·自包含"保底方案。
# 需 Xcode Command Line Tools（xcode-select --install）+ nasm + pkg-config（brew install nasm pkg-config）。
# 编译产物为共享库版（ffmpeg + lib/*.dylib），运行时由本工具用 DYLD_LIBRARY_PATH 解析，自包含、不依赖 brew。
set -euo pipefail

ARCH="$(uname -m)"
PREFIX="$(cd "$(dirname "$0")/.." && pwd)/bin/darwin-${ARCH}"
WORK="$(mktemp -d)"
FFMPEG_VER="n7.1"
WEBP_VER="1.4.0"

echo "==> 构建到 ${PREFIX}"
mkdir -p "${PREFIX}"

cd "${WORK}"
[ -f "libwebp-${WEBP_VER}.tar.gz" ] || curl -LO "https://github.com/webmproject/libwebp/archive/refs/tags/v${WEBP_VER}.tar.gz"
tar xzf "v${WEBP_VER}.tar.gz"
cd "libwebp-${WEBP_VER}"
./autogen.sh || true
./configure --prefix="${PREFIX}" --enable-static --disable-shared
make -j"$(sysctl -n hw.ncpu)"
make install

cd "${WORK}"
[ -f "ffmpeg.tar.bz2" ] || curl -L -o ffmpeg.tar.bz2 "https://github.com/FFmpeg/FFmpeg/archive/refs/tags/${FFMPEG_VER}.tar.bz2"
tar xf ffmpeg.tar.bz2
cd "FFmpeg-${FFMPEG_VER}"
PKG_CONFIG_PATH="${PREFIX}/lib/pkgconfig" ./configure \
  --prefix="${PREFIX}" \
  --enable-gpl \
  --enable-libwebp \
  --enable-shared \
  --disable-static \
  --disable-doc \
  --disable-programs \
  --enable-ffmpeg
make -j"$(sysctl -n hw.ncpu)"
make install

echo "==> 验证 libwebp_anim"
DYLD_LIBRARY_PATH="${PREFIX}/lib" "${PREFIX}/bin/ffmpeg" -hide_banner -encoders | grep libwebp_anim || {
  echo "✗ 编译产物不含 libwebp_anim，构建失败"; exit 1;
}

# 归整到本工具期望的布局：bin/darwin-<arch>/ffmpeg(+lib/)
cp -f "${PREFIX}/bin/ffmpeg" "${PREFIX}/ffmpeg"
chmod +x "${PREFIX}/ffmpeg"
echo "✓ 完成：${PREFIX}/ffmpeg（lib 在 ${PREFIX}/lib）"

# MP4 → 动画 WebP 转码工具

浏览器界面的本地批量转码工具：把 `.mp4`（等视频）转成**动画 WebP**。内置 ffmpeg（自带、无需用户手动安装），macOS + Windows 双平台。

## 特点

- **浏览器操作**：本机启动后用浏览器打开 `http://127.0.0.1:7321`，选目录/文件、配参数、看进度。
- **内置 ffmpeg**：放于 `bin/<平台>-<架构>/`，**必须含 `libwebp_anim`**（动画 WebP 编码器）。缺失时点「准备 ffmpeg」自动获取。
- **参数对齐现有脚本**：质量（`-q:v`，默认 80）、分辨率（默认 480P）、裁剪时长（默认不裁）、帧率（默认 30）。命令与 `test_*.sh` 完全一致。
- **安全**：仅监听 `127.0.0.1`，不暴露局域网；路径以数组形式传给 ffmpeg，安全处理中文/空格。

> ⚠️ 为什么必须 `libwebp_anim`：只有 `libwebp`（无 `_anim`）时 ffmpeg 不会报错，但只会生成**只有第一帧的静态 WebP**——这正是“和 mp4 效果不对”的根因。本工具对内置 ffmpeg 做硬校验，不通过就阻断，绝不静默回退。

## 运行

需要本机已装 [Node.js](https://nodejs.org)（≥18）。

### macOS
双击 `start.command`，或命令行：
```bash
npm install
npm start
```

### Windows
双击 `start.bat`，或：
```bat
npm install
npm start
```

打开浏览器访问 <http://127.0.0.1:7321>。

## 使用

1. **ffmpeg 状态**：页面顶部显示就绪状态；若不可用点「准备 ffmpeg」。
2. **输入**：「选择目录」或「选择单个文件」（走系统原生对话框）；也可手动粘贴路径后点「扫描」。勾选要处理的文件。
3. **参数**：质量滑块、分辨率、裁剪时长、帧率、输出目录。
4. **执行**：「开始转码」，实时查看每个文件的进度与日志；可「取消」。

输出默认写到 `<输入目录>/output/<文件名>.webp`。

## 内置 ffmpeg 的来源

- **Windows**：下载 [BtbN](https://github.com/BtbN/FFmpeg-Builds/releases) GPL 完整构建（含 `libwebp_anim`）到 `bin/win32-x64/`。
- **macOS**：
  - 默认从系统已验证含 `libwebp_anim` 的 ffmpeg（`brew ffmpeg-full` / `ffmpeg` / PATH）拷贝**二进制 + 其依赖 dylib** 到 `bin/darwin-<arch>/`，运行时用 `DYLD_LIBRARY_PATH` 自包含解析。
  - 若系统无合格 ffmpeg，运行 `bash scripts/build-ffmpeg-mac.sh` 从源码编译（`--enable-libwebp` → 必含 `libwebp_anim`），完全独立自包含。

手动触发获取：`npm run fetch-ffmpeg`。

## 参数与原脚本对应

| 参数 | UI | 对应脚本 |
|---|---|---|
| `-q:v 80` | 质量 80 | `QUALITY=80` |
| `scale=-2:480` | 480P | `test_*_480p.sh` |
| `-ss 0 -t 5/30` | 裁剪时长 | `test_5s/30fps*.sh` |
| 不裁 + 原分辨率 | 默认 | `test_file_30fps.sh` |

## 项目结构

```
server/        Express 后端（REST + SSE、ffmpeg/picker/jobs）
public/        前端 UI（HTML/JS/CSS）
scripts/       fetch-ffmpeg.js（获取内置 ffmpeg）、build-ffmpeg-mac.sh（源码编译）
bin/           内置 ffmpeg（自动获取，gitignore）
start.command / start.bat   双击启动
```

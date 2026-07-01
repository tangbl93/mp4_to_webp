// ffmpeg 二进制管理 + 命令拼装 + spawn/进度解析
// 本期：只用内置 bin/<platform>-<arch>/ffmpeg，不读 PATH/brew/环境变量。
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BIN_ROOT = path.join(ROOT, 'bin');

function pa() { return `${process.platform}-${process.arch}`; }
function binDir() { return path.join(BIN_ROOT, pa()); }
function exeName() { return process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'; }
function bundledFfmpegPath() { return path.join(binDir(), exeName()); }
function libDir() { return path.join(binDir(), 'lib'); }

// macOS：内置 ffmpeg 由 brew 动态库版拷贝而来，其 dylib 用绝对路径引用；
// 运行时把 DYLD_LIBRARY_PATH 指向 bin/<pa>/lib，让 dyld 从内置 lib 目录解析，从而自包含。
function spawnEnv() {
  const env = { ...process.env };
  if (process.platform === 'darwin' && fs.existsSync(libDir())) {
    env.DYLD_LIBRARY_PATH = libDir() + (env.DYLD_LIBRARY_PATH ? path.delimiter + env.DYLD_LIBRARY_PATH : '');
  }
  return env;
}

function spawnFfmpeg(args, opts = {}) {
  return spawn(bundledFfmpegPath(), args, { windowsHide: true, env: spawnEnv(), ...opts });
}

// 完整捕获一次 ffmpeg 的输出
function runCapture(args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let child;
    try { child = spawnFfmpeg(args); }
    catch (e) { return resolve({ code: -1, stdout: '', stderr: '', error: e.message }); }
    let out = '', err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, stdout: out, stderr: err, error: e.message }); });
    child.on('close', (code) => { clearTimeout(t); resolve({ code, stdout: out, stderr: err }); });
  });
}

function exists() { return fs.existsSync(bundledFfmpegPath()); }

// 硬门槛：必须能在 -encoders 输出里看到 libwebp_anim（光有 libwebp 只会出静态图）
async function libwebpAnimOk() {
  if (!exists()) return false;
  const { stdout, stderr } = await runCapture(['-hide_banner', '-encoders']);
  return /libwebp_anim\b/.test((stdout || '') + (stderr || ''));
}

async function versionString() {
  if (!exists()) return null;
  const { stdout, stderr } = await runCapture(['-version']);
  return ((stdout || '') + (stderr || '')).split('\n')[0] || null;
}

async function status() {
  const ex = exists();
  const ok = ex && (await libwebpAnimOk());
  return {
    ready: ok,
    exists: ex,
    hasLibwebpAnim: ok,
    path: ex ? bundledFfmpegPath() : null,
    binDir: binDir(),
    version: ok ? (await versionString()) : null,
    platform: process.platform,
    arch: process.arch,
  };
}

// 从 ffmpeg -i 的 stderr 解析时长
async function probeDuration(input) {
  const { stderr } = await runCapture(['-hide_banner', '-i', input], 60000);
  const m = /Duration:\s+(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr || '');
  if (!m) return null;
  return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]);
}

// 逐字节对齐现有 4 个脚本的命令模板
function buildArgs({ input, output, fps = 30, quality = 80, height = null, trimSec = null }) {
  const args = ['-y', '-hide_banner'];
  if (trimSec && Number(trimSec) > 0) args.push('-ss', '0', '-t', String(trimSec));
  args.push('-i', input);
  let vf = `fps=${fps},setpts=N/(${fps}*TB)`;
  if (height) vf += `,scale=-2:${height}:flags=lanczos`;
  args.push('-vf', vf, '-r', String(fps), '-an',
    '-c:v', 'libwebp_anim', '-q:v', String(quality),
    '-preset', 'photo', '-loop', '0', '-f', 'webp', output);
  return args;
}

// 运行一次转码；退出码非 0 拒绝。
// 注意：libwebp_anim 是缓冲型编码器，ffmpeg 进度里 time= 全程为 N/A（frame= 也停在 0），
// 无法算出可靠百分比。故解析 elapsed=（已用时间）驱动“不定式”进度，前端显示已用时。
// 若某编码器给出了有效 time=（非 N/A），则按 时长/裁剪 算百分比。
async function runTranscode({ input, output, fps, quality, height, trimSec, onProgress, registerCancel }) {
  const total = await probeDuration(input).catch(() => null);
  let effective = total;
  if (trimSec && Number(trimSec) > 0) effective = total ? Math.min(Number(trimSec), total) : Number(trimSec);
  const args = buildArgs({ input, output, fps, quality, height, trimSec });
  return new Promise((resolve, reject) => {
    const child = spawnFfmpeg(args);
    if (registerCancel) registerCancel(() => { try { child.kill('SIGKILL'); } catch {} });
    let tail = ''; // 上次未解析完的片段（chunk 边界可能劈开 elapsed= 等）
    const report = (text) => {
      if (!onProgress) return;
      const times = [...text.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
      const els = [...text.matchAll(/elapsed=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
      const toSec = (m) => (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]);
      const elapsed = els.length ? toSec(els[els.length - 1]) : null;
      const t = times.length ? toSec(times[times.length - 1]) : null;
      if (t != null && effective) {
        onProgress({ percent: Math.min(99, Math.round((t / effective) * 100)), elapsed: elapsed ?? t });
      } else {
        onProgress({ percent: null, elapsed, indeterminate: true });
      }
    };
    child.stderr.on('data', (d) => {
      tail += d.toString();
      // ffmpeg 进度行用 \r 连接；只在完整“行”上解析，避免 chunk 边界劈开关键字
      const parts = tail.split(/[\r\n]+/);
      tail = parts.pop() || '';
      if (parts.length) report(parts.join('\n'));
    });
    child.on('error', (e) => reject(new Error('ffmpeg 启动失败: ' + e.message)));
    child.on('close', (code) => {
      if (code === 0) { if (onProgress) onProgress({ percent: 100, done: true }); resolve({ output }); }
      else reject(new Error('ffmpeg 退出码 ' + code + ' (非 0)\n' + tail.split('\n').slice(-8).join('\n')));
    });
  });
}

module.exports = {
  pa, binDir, exeName, bundledFfmpegPath, libDir, spawnEnv,
  spawnFfmpeg, runCapture, exists, libwebpAnimOk, versionString,
  status, probeDuration, buildArgs, runTranscode,
};

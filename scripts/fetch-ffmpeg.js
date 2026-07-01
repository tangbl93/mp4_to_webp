// 准备内置 ffmpeg：确保 bin/<platform>-<arch>/ffmpeg 存在且含 libwebp_anim。
// - Windows：下载 BtbN GPL 完整静态构建（含 libwebp_anim），解压取 ffmpeg.exe。
// - macOS  ：从已验证含 libwebp_anim 的系统 ffmpeg（brew ffmpeg-full / ffmpeg / PATH）
//            拷贝二进制 + 其依赖的 dylib 到 bin/<pa>/（运行时用 DYLD_LIBRARY_PATH 自包含解析）。
//            若系统无合格 ffmpeg，则提示运行 scripts/build-ffmpeg-mac.sh 源码编译。
const fs = require('fs');
const path = require('path');
const { exec, execFile } = require('child_process');
const https = require('https');
const http = require('http');
const ffmpeg = require('../server/ffmpeg');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin');
const PA = `${process.platform}-${process.arch}`;
const EXE = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const DEST_DIR = path.join(BIN, PA);
const DEST = path.join(DEST_DIR, EXE);
const LIB_DIR = path.join(DEST_DIR, 'lib');

function sh(cmd) {
  return new Promise((resolve) => {
    exec(cmd, { maxBuffer: 1 << 22 }, (err, stdout, stderr) =>
      resolve({ err, stdout: (stdout || '').trim(), stderr: (stderr || '').trim() }));
  });
}

function download(url, destFile, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 10) return reject(new Error('重定向次数过多'));
    const mod = url.startsWith('http:') ? http : https;
    const req = mod.get(url, { headers: { 'User-Agent': 'mp4-to-webp-studio' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const next = new URL(res.headers.location, url).toString();
        res.resume();
        return resolve(download(next, destFile, redirectCount + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`下载失败 HTTP ${res.statusCode}: ${url}`)); }
      fs.mkdirSync(path.dirname(destFile), { recursive: true });
      const ws = fs.createWriteStream(destFile);
      res.pipe(ws);
      ws.on('finish', () => ws.close(() => resolve(destFile)));
      ws.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(180000, () => req.destroy(new Error('下载超时')));
  });
}

function sourceHasLibwebpAnim(bin) {
  return new Promise((resolve) => {
    execFile(bin, ['-hide_banner', '-encoders'], { maxBuffer: 1 << 22 }, (err, stdout, stderr) =>
      resolve(/libwebp_anim\b/.test((stdout || '') + (stderr || ''))));
  });
}

// macOS：拷贝系统合格 ffmpeg + 其 dylib 到 bin，使其自包含
async function macBootstrapFromSystem() {
  const candidates = [];
  const r1 = await sh('brew --prefix ffmpeg-full 2>/dev/null'); if (r1.stdout) candidates.push(path.join(r1.stdout, 'bin', 'ffmpeg'));
  const r2 = await sh('brew --prefix ffmpeg 2>/dev/null'); if (r2.stdout) candidates.push(path.join(r2.stdout, 'bin', 'ffmpeg'));
  const r3 = await sh('which ffmpeg 2>/dev/null'); if (r3.stdout) candidates.push(r3.stdout);

  for (const src of candidates) {
    if (!src || !fs.existsSync(src)) continue;
    if (!(await sourceHasLibwebpAnim(src))) { console.log(`  候选 ${src} 不含 libwebp_anim，跳过`); continue; }
    // dylib 目录：brew 在 <prefix>/lib
    const libGuess = path.join(path.dirname(src), '..', 'lib');
    fs.mkdirSync(DEST_DIR, { recursive: true });
    fs.copyFileSync(src, DEST);
    fs.chmodSync(DEST, 0o755);
    if (fs.existsSync(libGuess)) {
      fs.mkdirSync(LIB_DIR, { recursive: true });
      // 只取被 LC_LOAD_DYLIB 引用的 “libxxx.N.dylib” id 变体
      const ids = fs.readdirSync(libGuess).filter((f) => /^lib(av|sw|post|avcodec|avformat|avutil|avfilter|avdevice|swresample|swscale)\.\d+\.dylib$/.test(f));
      for (const f of ids) fs.copyFileSync(path.join(libGuess, f), path.join(LIB_DIR, f));
      console.log(`  已拷贝 ${ids.length} 个 dylib → ${LIB_DIR}`);
    }
    return { method: 'mac-system-copy', source: src };
  }
  return null;
}

async function fetchMac() {
  const sys = await macBootstrapFromSystem();
  if (sys) return sys;
  console.log('\n未找到带 libwebp_anim 的系统 ffmpeg。请运行源码编译以获得独立自包含 ffmpeg：');
  console.log('  bash scripts/build-ffmpeg-mac.sh');
  throw new Error('mac 暂无可用 ffmpeg 来源；请运行 scripts/build-ffmpeg-mac.sh');
}

async function fetchWindows() {
  const url = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip';
  const zipPath = path.join(BIN, 'ffmpeg-win.zip');
  console.log('下载 Windows ffmpeg（BtbN GPL）：', url);
  await download(url, zipPath);
  const AdmZip = require('adm-zip');
  const zip = new AdmZip(zipPath);
  // 精确命中 <pkg>/bin/ffmpeg.exe（包里 bin/ 下还有 ffprobe.exe、ffplay.exe，不能误抓）
  const entry =
    zip.getEntries().find((e) => /(^|\/)bin\/ffmpeg\.exe$/i.test(e.entryName)) ||
    zip.getEntries().find((e) => /(^|\/)ffmpeg\.exe$/i.test(e.entryName));
  if (!entry) throw new Error('zip 内未找到 ffmpeg.exe');
  fs.mkdirSync(DEST_DIR, { recursive: true });
  // extractEntryTo 走底层流式写盘，不把 ~200MB 一次性载入 JS 内存
  zip.extractEntryTo(entry.entryName, DEST_DIR, false, true);
  try { fs.chmodSync(DEST, 0o755); } catch {}
  try { fs.unlinkSync(zipPath); } catch {}
  return { method: 'btbn-download', source: url };
}

async function ensureFfmpeg(force) {
  if (!force) {
    const st = await ffmpeg.status();
    if (st.ready) return { skipped: true, status: st };
  }
  console.log(`准备内置 ffmpeg（${PA}）…`);
  const info = process.platform === 'win32' ? await fetchWindows() : await fetchMac();
  const ok = await ffmpeg.libwebpAnimOk(); // 用内置 + DYLD env 再验一次
  if (!ok) throw new Error('内置 ffmpeg 仍不含 libwebp_anim: ' + JSON.stringify(info));
  console.log('✓ 内置 ffmpeg 就绪且含 libwebp_anim:', info);
  return { ...info, status: await ffmpeg.status() };
}

if (require.main === module) {
  ensureFfmpeg(true).then((r) => console.log('完成:', r)).catch((e) => { console.error('失败:', e.message); process.exit(1); });
}

module.exports = { ensureFfmpeg };

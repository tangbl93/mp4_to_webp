// Express 服务：REST + SSE，仅绑定 127.0.0.1
const express = require('express');
const path = require('path');
const fs = require('fs');
const ffmpeg = require('./ffmpeg');
const picker = require('./picker');
const jobs = require('./jobs');
const { ensureFfmpeg } = require('../scripts/fetch-ffmpeg');

const PORT = Number(process.env.PORT) || 7321;
const HOST = '127.0.0.1';
const VIDEO_EXT = /\.(mp4|mov|mkv|avi|m4v|flv|webm|ts|wmv|mpeg|mpg)$/i;

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

function clamp(v, lo, hi, d) {
  v = Number(v);
  if (!isFinite(v)) return d;
  return Math.max(lo, Math.min(hi, v));
}

// ---- ffmpeg 状态 / 准备 ----
app.get('/api/ffmpeg/status', async (_req, res) => res.json(await ffmpeg.status()));

app.post('/api/ffmpeg/prepare', async (_req, res) => {
  try {
    const info = await ensureFfmpeg(true);
    res.json({ ok: true, info, status: await ffmpeg.status() });
  } catch (e) {
    res.json({ ok: false, error: e.message, status: await ffmpeg.status() });
  }
});

// ---- 目录/文件选择 ----
app.get('/api/pick', async (req, res) => {
  const p = req.query.type === 'file' ? await picker.pickFile() : await picker.pickFolder();
  res.json({ path: p || null });
});

// ---- 扫描视频文件 ----
app.post('/api/scan', (req, res) => {
  const dir = req.body && req.body.path;
  if (!dir || !fs.existsSync(dir)) return res.status(400).json({ error: '路径无效或不存在' });
  let st;
  try { st = fs.statSync(dir); } catch { return res.status(400).json({ error: '无法访问路径' }); }
  let files = [];
  try {
    if (st.isDirectory()) {
      files = fs.readdirSync(dir)
        .filter((f) => VIDEO_EXT.test(f))
        .map((f) => {
          const full = path.join(dir, f);
          let size = 0; try { size = fs.statSync(full).size; } catch {}
          return { name: f, path: full, size };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    } else if (VIDEO_EXT.test(dir)) {
      files = [{ name: path.basename(dir), path: dir, size: st.size }];
    }
  } catch (e) {
    return res.status(400).json({ error: '读取目录失败: ' + e.message });
  }
  res.json({ path: dir, files });
});

// ---- 发起转码 ----
app.post('/api/transcode', async (req, res) => {
  const b = req.body || {};
  const st = await ffmpeg.status();
  if (!st.ready) {
    return res.status(400).json({ error: '内置 ffmpeg 不可用或不含 libwebp_anim，请先点「准备 ffmpeg」', status: st });
  }
  if (!Array.isArray(b.items) || b.items.length === 0) {
    return res.status(400).json({ error: '未选择任何视频文件' });
  }
  const params = {
    items: b.items,
    quality: clamp(b.quality ?? 80, 0, 100, 80),
    height: b.resolution === 'original' ? null : clamp(Number(b.resolution), 120, 2160, 480),
    trimSec: b.trimSec && Number(b.trimSec) > 0 ? Number(b.trimSec) : null,
    fps: clamp(b.fps ?? 30, 1, 60, 30),
    outputDir: typeof b.outputDir === 'string' ? b.outputDir.trim() : '',
  };
  const job = jobs.createJob(params);
  jobs.runJob(job.id); // 串行异步执行
  res.json({ jobId: job.id });
});

// ---- SSE 进度流 ----
app.get('/api/jobs/:id/events', (req, res) => {
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).end();
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  jobs.replay(job.id, send);
  send({ type: 'snapshot', status: job.status, index: job.index, items: job.items });
  const unsub = jobs.subscribe(job.id, send);
  const ka = setInterval(() => { try { res.write(': keepalive\n\n'); } catch {} }, 15000);
  req.on('close', () => { unsub(); clearInterval(ka); });
});

// ---- 取消 ----
app.post('/api/jobs/:id/cancel', (req, res) => res.json({ ok: jobs.cancelJob(req.params.id) }));

app.listen(PORT, HOST, () => {
  console.log(`MP4→WebP 工具已启动： http://${HOST}:${PORT}`);
  ensureFfmpegOnStart();
});

async function ensureFfmpegOnStart() {
  const st = await ffmpeg.status();
  if (st.ready) { console.log('内置 ffmpeg 就绪：', st.version); return; }
  console.log('内置 ffmpeg 缺失或不含 libwebp_anim，开始准备…');
  try { await ensureFfmpeg(false); console.log('✓ ffmpeg 准备完成'); }
  catch (e) { console.error('准备 ffmpeg 失败：', e.message); }
}

module.exports = app;

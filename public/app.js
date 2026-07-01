const $ = (id) => document.getElementById(id);
let ffmpegReady = false;
let currentJobId = null;

// ---------- ffmpeg 状态 ----------
async function refreshStatus() {
  let s;
  try { s = await (await fetch('/api/ffmpeg/status')).json(); }
  catch { s = { ready: false }; }
  ffmpegReady = !!s.ready;
  const el = $('ffmpegStatus');
  if (s.ready) {
    el.className = 'ff-status ok';
    el.innerHTML = `✓ ffmpeg 就绪 · <code>${s.path}</code><br><small>${s.version || ''}</small>`;
  } else {
    el.className = 'ff-status bad';
    el.innerHTML = `✗ 内置 ffmpeg 不可用或不含 <code>libwebp_anim</code> <button id="prepareBtn">准备 ffmpeg</button>`;
    const b = $('prepareBtn'); if (b) b.onclick = prepareFfmpeg;
  }
}
async function prepareFfmpeg() {
  const b = $('prepareBtn'); if (b) b.disabled = true;
  $('ffmpegStatus').className = 'ff-status';
  $('ffmpegStatus').innerHTML = '准备中（下载/拷贝，请稍候，可能需要 1-2 分钟）…';
  try { await fetch('/api/ffmpeg/prepare', { method: 'POST' }); } catch {}
  await refreshStatus();
}

// ---------- 选择 / 扫描 ----------
async function pick(type) {
  const j = await (await fetch(`/api/pick?type=${type}`)).json();
  if (j.path) { $('pathInput').value = j.path; await scan(); }
}
$('pickFolder').onclick = () => pick('folder');
$('pickFile').onclick = () => pick('file');
$('scanBtn').onclick = scan;
$('pathInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') scan(); });

let scanned = [];
async function scan() {
  const p = $('pathInput').value.trim();
  if (!p) return;
  const j = await (await fetch('/api/scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }),
  })).json();
  const fl = $('fileList');
  fl.innerHTML = '';
  if (j.error) { fl.innerHTML = `<div class="err">${j.error}</div>`; scanned = []; updateCount(); return; }
  if (!j.files.length) { fl.innerHTML = '<div class="muted">该路径下没有视频文件</div>'; scanned = []; updateCount(); return; }
  scanned = j.files;
  j.files.forEach((f, i) => {
    const row = document.createElement('label');
    row.className = 'file-row';
    row.innerHTML = `<input type="checkbox" data-i="${i}" checked><span class="fname">${f.name}</span><small>${(f.size / 1048576).toFixed(1)} MB</small>`;
    fl.appendChild(row);
  });
  fl.querySelectorAll('input[type=checkbox]').forEach((c) => c.addEventListener('change', syncSelectAll));
  $('selectAll').checked = true;
  updateCount();
}

function selectedFiles() {
  return [...document.querySelectorAll('#fileList input[type=checkbox]:checked')]
    .map((c) => scanned[Number(c.dataset.i)].path);
}
function syncSelectAll() {
  const boxes = document.querySelectorAll('#fileList input[type=checkbox]');
  $('selectAll').checked = boxes.length > 0 && [...boxes].every((b) => b.checked);
  updateCount();
}
$('selectAll').onchange = () => {
  document.querySelectorAll('#fileList input[type=checkbox]').forEach((b) => (b.checked = $('selectAll').checked));
  updateCount();
};
function updateCount() {
  const n = selectedFiles().length;
  $('fileCount').textContent = scanned.length ? `已选 ${n} / ${scanned.length}` : '';
}

// ---------- 参数 ----------
$('quality').oninput = (e) => ($('qualityVal').textContent = e.target.value);

// ---------- 转码 ----------
$('startBtn').onclick = start;
$('cancelBtn').onclick = async () => {
  if (currentJobId) await fetch(`/api/jobs/${currentJobId}/cancel`, { method: 'POST' });
};

async function start() {
  if (!ffmpegReady) { alert('ffmpeg 未就绪，请先点「准备 ffmpeg」'); return; }
  const items = selectedFiles();
  if (!items.length) { alert('请先选择视频文件'); return; }
  $('startBtn').disabled = true;
  $('cancelBtn').disabled = false;
  $('log').textContent = '';
  const body = {
    items,
    quality: Number($('quality').value),
    resolution: $('resolution').value,
    trimSec: $('trimSec').value,
    fps: Number($('fps').value),
    outputDir: $('outputDir').value,
  };
  const j = await (await fetch('/api/transcode', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).json();
  if (j.error) {
    alert(j.error);
    $('startBtn').disabled = false;
    $('cancelBtn').disabled = true;
    return;
  }
  currentJobId = j.jobId;
  openSSE(j.jobId, items.map((p) => p.split('/').pop().split('\\').pop()));
}

function openSSE(jobId, names) {
  const ui = names.map((n) => ({ name: n, pct: 0, status: 'pending', elapsed: null, indeterminate: false }));
  renderProgress(ui);
  const es = new EventSource(`/api/jobs/${jobId}/events`);
  es.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    switch (ev.type) {
      case 'snapshot': break;
      case 'start': log(`开始：共 ${ev.total} 个文件`); break;
      case 'file-start':
        if (ui[ev.index]) ui[ev.index].status = 'running';
        renderProgress(ui); log(`▸ [${ev.index + 1}/${ui.length}] ${ev.name}`); break;
      case 'progress':
        if (ui[ev.index]) {
          ui[ev.index].status = 'running';
          ui[ev.index].pct = ev.percent;
          ui[ev.index].elapsed = ev.elapsed;
          ui[ev.index].indeterminate = ev.indeterminate;
        }
        renderProgress(ui); break;
      case 'file-done':
        if (ui[ev.index]) { ui[ev.index].status = 'done'; ui[ev.index].pct = 100; }
        renderProgress(ui); log(`  ✓ 完成: ${ev.output}`); break;
      case 'file-error':
        if (ui[ev.index]) ui[ev.index].status = 'error';
        renderProgress(ui); log(`  ✗ 失败: ${(ev.error || '').split('\n')[0]}`); break;
      case 'file-canceled':
        if (ui[ev.index]) ui[ev.index].status = 'canceled';
        renderProgress(ui); break;
      case 'end':
        log(`— 结束：${ev.status}`);
        es.close();
        $('startBtn').disabled = false;
        $('cancelBtn').disabled = true;
        currentJobId = null;
        break;
    }
  };
}

function fmtElapsed(s) {
  if (s == null) return '';
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return (m ? m + '分' : '') + sec + '秒';
}
function renderProgress(ui) {
  const area = $('progressArea');
  area.innerHTML = '';
  ui.forEach((u, i) => {
    const row = document.createElement('div');
    row.className = 'prow ' + u.status;
    const bar = u.status === 'running' && (u.indeterminate || u.pct == null)
      ? `<div class="bar indeterminate"><div class="fill"></div></div>`
      : `<div class="bar"><div class="fill" style="width:${Math.max(0, Math.min(100, u.pct || 0))}%"></div></div>`;
    const right = u.status === 'done' ? '100%'
      : u.elapsed != null ? fmtElapsed(u.elapsed)
      : u.pct ? u.pct + '%' : '…';
    row.innerHTML =
      `<span class="pname">${i + 1}. ${u.name}</span>` + bar + `<span class="ppct">${right}</span>`;
    area.appendChild(row);
  });
  const done = ui.filter((u) => u.status === 'done').length;
  $('overall').textContent = `${done}/${ui.length} 完成`;
}

function log(msg) {
  const el = $('log');
  el.textContent += msg + '\n';
  el.scrollTop = el.scrollHeight;
}

refreshStatus();

// 任务状态/串行队列/SSE 订阅/取消
const { runTranscode } = require('./ffmpeg');
const path = require('path');
const fs = require('fs');

const jobs = new Map();
let seq = 1;

function createJob(params) {
  const id = String(seq++);
  const job = {
    id,
    status: 'pending', // pending|running|done|error|canceled
    params,
    items: params.items.map((p) => ({ input: p, status: 'pending', percent: 0, error: null })),
    index: 0,
    logs: [],
    subs: new Set(),
    cancelFn: null,
    canceled: false,
  };
  jobs.set(id, job);
  return job;
}

function emit(job, ev) {
  job.logs.push(ev);
  if (job.logs.length > 3000) job.logs.splice(0, job.logs.length - 3000);
  for (const cb of job.subs) { try { cb(ev); } catch {} }
}

function subscribe(jobId, cb) {
  const job = jobs.get(jobId);
  if (!job) return () => {};
  job.subs.add(cb);
  return () => job.subs.delete(cb);
}

function replay(jobId, cb) {
  const job = jobs.get(jobId);
  if (job) for (const ev of job.logs) cb(ev);
}

async function runJob(jobId) {
  const job = jobs.get(jobId);
  if (!job || job.status === 'running') return;
  job.status = 'running';
  emit(job, { type: 'start', total: job.items.length });

  for (let i = 0; i < job.items.length; i++) {
    if (job.canceled) break;
    job.index = i;
    const item = job.items[i];
    item.status = 'running';
    const input = item.input;
    const name = path.basename(input);

    const outDir = job.params.outputDir && job.params.outputDir.trim()
      ? job.params.outputDir
      : path.join(path.dirname(input), 'output');
    fs.mkdirSync(outDir, { recursive: true });
    const base = name.replace(/\.[^.]+$/, '');
    const output = path.join(outDir, base + '.webp');

    emit(job, { type: 'file-start', index: i, input, output, name });
    try {
      await runTranscode({
        input, output,
        fps: job.params.fps,
        quality: job.params.quality,
        height: job.params.height,
        trimSec: job.params.trimSec,
        onProgress: (info) => {
          // libwebp_anim 缓冲型：percent 多为 null（不定式），用 elapsed 展示已用时
          if (info.percent != null) item.percent = info.percent;
          emit(job, {
            type: 'progress', index: i,
            percent: info.percent ?? null,
            elapsed: info.elapsed ?? null,
            indeterminate: !!info.indeterminate,
          });
        },
        registerCancel: (fn) => { job.cancelFn = fn; },
      });
      item.status = 'done'; item.percent = 100;
      emit(job, { type: 'file-done', index: i, output });
    } catch (e) {
      if (job.canceled) {
        item.status = 'canceled';
        emit(job, { type: 'file-canceled', index: i });
      } else {
        item.status = 'error'; item.error = e.message;
        emit(job, { type: 'file-error', index: i, error: e.message });
      }
    }
  }

  job.status = job.canceled ? 'canceled'
    : (job.items.some((i) => i.status === 'error') ? 'error' : 'done');
  emit(job, { type: 'end', status: job.status });
}

function cancelJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return false;
  job.canceled = true;
  if (job.cancelFn) { try { job.cancelFn(); } catch {} }
  return true;
}

function getJob(id) { return jobs.get(id); }

module.exports = { createJob, runJob, subscribe, replay, cancelJob, getJob };

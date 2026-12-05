import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { maxMusicSeconds, songSampleRate } from '../src/formats.js';

export class SongAnalysis {
  constructor({ bundle, script, temp, cache }) {
    this.python = path.join(bundle, 'runtime', 'python.exe');
    this.models = path.join(bundle, 'models');
    this.script = script;
    this.temp = temp;
    this.cache = cache;
  }

  get ready() {
    return [this.python, this.script, ...['vocals', 'drums', 'bass', 'other'].map((stem) =>
      path.join(this.models, stem + '.onnx'))].every(existsSync);
  }

  async run(sender, id, samples, tempo, meter) {
    const sampleCount = songSampleRate * 2;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) ||
        !(samples instanceof Float32Array) || samples.length % 2 !== 0 ||
        samples.length < sampleCount || samples.length > sampleCount * maxMusicSeconds ||
        !Number.isInteger(tempo) || (tempo !== 0 && (tempo < 40 || tempo > 240)) || ![2, 3, 4].includes(meter)) {
      throw new Error('歌曲分析参数无效。请选择 1 至 120 秒的有效音频。');
    }
    if (!this.ready) throw new Error('本机歌曲分析组件缺失。请打开完整的新版程序目录，源码版可运行 npm run setup:song。');
    if (this.job) throw new Error('上一段歌曲仍在处理。请等片刻再重试。');
    const job = { id, owner: sender.id, canceled: false, child: null };
    this.job = job;
    let folder;
    try {
      folder = await mkdtemp(path.join(this.temp, 'piano-song-'));
      const pcm = path.join(folder, 'segment.f32');
      await Promise.all([
        mkdir(this.cache, { recursive: true }),
        writeFile(pcm, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)),
      ]);
      if (job.canceled) return { canceled: true };
      return await this.execute(sender, job, pcm, folder, tempo, meter);
    } finally {
      if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 2 }).catch(console.warn);
      this.job = null;
    }
  }

  execute(sender, job, pcm, folder, tempo, meter) {
    const child = spawn(this.python, ['-X', 'utf8', '-u', this.script, pcm, this.models, String(tempo), String(meter)], {
      cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NUMBA_CACHE_DIR: this.cache, OPENBLAS_NUM_THREADS: '2', OMP_NUM_THREADS: '2' },
    });
    job.child = child;
    return new Promise((resolve, reject) => {
      let response;
      let detail = '';
      let timedOut = false;
      const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 600_000);
      const lines = createInterface({ input: child.stdout });
      lines.on('line', (line) => {
        let data;
        try { data = JSON.parse(line); } catch { return; }
        if (data.result || data.error) response = data;
        if (!job.canceled && data.stage && !sender.isDestroyed()) {
          sender.send('piano:song-progress', { id: job.id, stage: data.stage, progress: data.progress });
        }
      });
      child.stderr.setEncoding('utf8').on('data', (data) => { detail = (detail + data).slice(-4000); });
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(Object.assign(new Error('无法启动本机歌曲分析组件，请检查程序目录。'), { detail: error.message }));
      });
      child.once('close', (code) => {
        clearTimeout(timeout);
        if (job.canceled) return resolve({ canceled: true });
        if (timedOut) return reject(new Error('歌曲分析超时，请缩短片段再试。'));
        if (code === 0 && response) return resolve(response);
        console.warn('Local song analysis failed:', detail);
        reject(Object.assign(new Error('歌曲分析没有完成。请缩短片段，或确认新版程序目录完整后重试。'), { detail }));
      });
    });
  }

  cancel(sender, id) {
    const job = this.job;
    if (!job || (sender && (sender.id !== job.owner || id !== job.id))) return;
    job.canceled = true;
    job.child?.kill();
  }
}

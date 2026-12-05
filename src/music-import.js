import { pianoArrangements } from './arrangement.js';
import { maxMusicSeconds, musicSampleRate, songSampleRate } from './formats.js';
import { songArrangements } from './song-arrangement.js';

const songStages = { separate: '正在分离人声与伴奏', melody: '正在跟踪主旋律', rhythm: '正在对齐节拍', harmony: '正在识别调性与和弦' };

function transcribe(samples, signal, update) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./transcribe.worker.js', import.meta.url), { type: 'module' });
    const stop = () => finish(reject, signal.reason);
    const finish = (done, value) => {
      worker.terminate();
      signal.removeEventListener('abort', stop);
      done(value);
    };
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = (event) => {
      console.error('无法启动音频识别组件', event.message);
      finish(reject, new Error('无法启动音频识别组件。请重新启动工作台。'));
    };
    worker.onmessage = ({ data }) => {
      if (data.error) finish(reject, new Error(data.error));
      else if (data.notes) finish(resolve, data.notes);
      else update(data.progress);
    };
    worker.postMessage(samples, [samples.buffer]);
  });
}

async function monoSegment(buffer, start, end) {
  const context = new OfflineAudioContext(1, Math.round((end - start) * musicSampleRate), musicSampleRate);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start(0, start);
  const samples = (await context.startRendering()).getChannelData(0);
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  if (peak < .001) throw new Error('所选片段几乎没有声音。请调整开始和结束时间。');
  if (peak < .2) {
    const gain = Math.min(8, .2 / peak);
    for (let at = 0; at < samples.length; at++) samples[at] *= gain;
  }
  return samples;
}

function stereoSegment(buffer, start, end) {
  const first = Math.round(start * songSampleRate);
  const last = Math.min(buffer.length, Math.round(end * songSampleRate));
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1));
  const interleaved = new Float32Array((last - first) * 2);
  for (let i = first, j = 0; i < last; i++, j += 2) {
    interleaved[j] = left[i];
    interleaved[j + 1] = right[i];
  }
  return interleaved;
}

export function installMusicImport({ openMusic, analyseSong, cancelSong, onSongProgress, accept }) {
  const $ = (id) => document.getElementById(id);
  const dialog = $('music-dialog');
  const form = $('music-form');
  const choose = $('music-choose');
  const filename = $('music-filename');
  const progress = $('music-progress');
  const status = $('music-status');
  const submit = $('music-transcribe');
  const start = $('music-start');
  const end = $('music-end');
  const tempo = $('music-tempo');
  const fields = $('music-fields');
  const mode = $('music-mode');
  const songOptions = $('music-song-options');
  const meter = $('music-meter');
  const fills = $('music-fills');
  const isMobile = document.documentElement.dataset.platform === 'mobile';
  const maxDuration = isMobile ? 60 : maxMusicSeconds;
  let buffer;
  let session;
  let songRun;

  const pending = (working) => {
    choose.disabled = working;
    mode.disabled = working;
    fields.disabled = working;
    submit.disabled = working || !buffer;
    progress.hidden = !working;
    if (working) progress.removeAttribute('value');
  };

  function clearFile() {
    buffer = null;
    filename.textContent = '尚未选择音频';
    fields.hidden = true;
  }

  const updateMode = () => { songOptions.hidden = mode.value !== 'song'; };
  mode.onchange = updateMode;
  onSongProgress(({ id, stage, progress: fraction }) => {
    if (id !== songRun || !dialog.open || session.signal.aborted || !songStages[stage]) return;
    progress.value = fraction;
    status.textContent = songStages[stage] + ' · ' + Math.round(fraction * 100) + '%';
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    session.abort();
    clearFile();
  });
  choose.onclick = async () => {
    const { signal } = session;
    pending(true);
    status.textContent = '';
    try {
      const source = await openMusic();
      signal.throwIfAborted();
      if (source.canceled) return;
      clearFile();
      if (source.error) throw new Error(source.error);
      filename.textContent = source.filename;
      status.textContent = '正在读取音频…';
      let decoded;
      try {
        const decoder = new OfflineAudioContext(1, 1, songSampleRate);
        decoded = await decoder.decodeAudioData(source.bytes.slice().buffer);
      } catch {
        throw new Error('无法解码音频。请确认文件可播放，或转换为 WAV 后再试。');
      }
      signal.throwIfAborted();
      if (decoded.duration < 1) throw new Error('请选择至少 1 秒的音频。');
      buffer = decoded;
      start.value = 0;
      start.max = Math.floor((buffer.duration - 1) * 1000) / 1000;
      end.max = Math.floor(buffer.duration * 1000) / 1000;
      end.value = Math.min(Number(end.max), maxDuration);
      fields.hidden = false;
      status.textContent = '音频总长 ' + buffer.duration.toFixed(1) + ' 秒。';
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      if (!signal.aborted) pending(false);
    }
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!buffer || submit.disabled) return;
    const from = start.valueAsNumber;
    const to = end.valueAsNumber;
    const duration = to - from;
    if (!(duration >= 1 && duration <= maxDuration && from >= 0 && to <= buffer.duration)) {
      status.textContent = '请选择文件内 1 至 ' + maxDuration + ' 秒的片段。';
      return;
    }
    const title = filename.textContent.replace(/\.[^.]+$/, '').slice(0, 146) || '未命名音乐';
    const { signal } = session;
    const bpm = tempo.valueAsNumber || 0;
    const id = mode.value === 'song' ? crypto.randomUUID() : null;
    const stop = () => { void cancelSong(id); };
    pending(true);
    try {
      let drafts;
      if (id) {
        songRun = id;
        signal.addEventListener('abort', stop, { once: true });
        status.textContent = isMobile ? '正在加载手机本地识别模型…' : '正在加载本地人声分离模型…';
        const response = await analyseSong(id, stereoSegment(buffer, from, to), bpm, Number(meter.value));
        signal.throwIfAborted();
        if (response.error) throw new Error(response.error);
        if (response.canceled) return;
        drafts = songArrangements(response.result, { title, fills: fills.checked });
      } else {
        status.textContent = '正在加载本地乐器识别模型…';
        const samples = await monoSegment(buffer, from, to);
        const notes = await transcribe(samples, signal, (fraction) => {
          progress.value = fraction;
          status.textContent = '正在识别音符 · ' + Math.round(fraction * 100) + '%';
        });
        signal.throwIfAborted();
        drafts = pianoArrangements(notes, { title, tempo: bpm, duration });
      }
      status.textContent = '正在生成两种难度的乐谱…';
      await accept(drafts);
      if (!signal.aborted) dialog.close();
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      signal.removeEventListener('abort', stop);
      if (songRun === id) songRun = null;
      if (!signal.aborted) pending(false);
    }
  };

  return () => {
    session?.abort();
    session = new AbortController();
    form.reset();
    updateMode();
    clearFile();
    status.textContent = '';
    pending(false);
    dialog.showModal();
  };
}

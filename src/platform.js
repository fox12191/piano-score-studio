import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { maxMusicBytes, maxScoreBytes, maxProjectBytes, musicFormats, readableFormats, projectExtension } from './formats.js';

const native = Capacitor.isNativePlatform();
const platform = Capacitor.getPlatform();
const mobile = native || matchMedia('(max-width: 760px)').matches;
const root = document.documentElement;
root.dataset.platform = mobile ? 'mobile' : 'desktop';
root.dataset.appPlatform = native ? platform : 'web';
if (mobile) {
  const notes = document.querySelectorAll('#music-dialog .muted');
  if (notes[0]) notes[0].textContent = '在本机分析 WAV、MP3、FLAC 或 OGG，生成两种难度的钢琴谱。手机使用轻量多音符模型估计旋律和和弦，混合歌曲可能需要较多校对。';
  if (notes[1]) notes[1].textContent = '手机每次识别 1 至 60 秒；人声分离和桌面版高精度主唱跟踪尚未移植。建议先选主旋律清楚的短片段。';
  const songMode = document.querySelector('#music-mode option[value="song"]');
  if (songMode) songMode.textContent = '歌曲转谱 · 旋律与和弦（简化识别）';
}

const updateResponsiveMode = () => {
  if (native) return;
  root.dataset.platform = matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop';
};
window.addEventListener('resize', updateResponsiveMode, { passive: true });

const database = new Promise((resolve, reject) => {
  if (!indexedDB) return reject(new Error('本机文件存储不可用。'));
  const request = indexedDB.open('piano-score-studio-mobile', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'path' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transact(mode, action) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', mode);
    const store = tx.objectStore('files');
    let value;
    try { value = action(store); } catch (error) { reject(error); return; }
    tx.oncomplete = () => resolve(value?.result ?? value);
    tx.onerror = () => reject(tx.error || new Error('本机文件操作失败。'));
    tx.onabort = () => reject(tx.error || new Error('本机文件操作已取消。'));
  });
}

function chooseFiles(accept, multiple = false) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    let finished = false;
    let returnedFromPicker = false;
    const done = (value) => {
      if (finished) return;
      finished = true;
      window.removeEventListener('focus', returned);
      input.remove();
      resolve(value);
    };
    const returned = () => {
      returnedFromPicker = true;
      setTimeout(() => { if (!input.files?.length) done({ canceled: true }); }, 450);
    };
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.tabIndex = -1;
    input.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0';
    input.onchange = () => done({ files: [...(input.files || [])] });
    input.oncancel = () => done({ canceled: true });
    window.addEventListener('focus', returned, { once: true });
    document.body.append(input);
    input.click();
    setTimeout(() => { if (!returnedFromPicker && !input.files?.length) done({ canceled: true }); }, 120000);
  });
}

const safeName = (name) => String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').slice(0, 120) || '我的演奏';
const filePath = (id, filename) => `mobile://document/${id}/${encodeURIComponent(filename)}`;

async function rememberFile(file) {
  const bytes = await file.arrayBuffer();
  const path = filePath(crypto.randomUUID(), file.name);
  await transact('readwrite', (store) => store.put({ path, filename: file.name, bytes, updated: Date.now() }));
  return { filename: file.name, path, bytes: file };
}

async function openScore() {
  const picked = await chooseFiles('.musicxml,.xml,.mxl,.pdf,.png,.jpg,.jpeg,.tif,.tiff,.piano', true);
  if (picked.canceled) return picked;
  const files = [];
  for (const file of picked.files.slice(0, 20)) {
    const ext = file.name.split('.').at(-1).toLowerCase();
    const limit = ext === projectExtension ? maxProjectBytes : maxScoreBytes;
    if (!readableFormats.includes(ext)) files.push({ filename: file.name, error: '此文件格式不受支持。', stage: '读取文件' });
    else if (!file.size || file.size > limit) files.push({ filename: file.name, error: '文件为空或超过大小限制。', stage: '读取文件' });
    else files.push(await rememberFile(file));
  }
  return { files };
}

async function openMusic() {
  const picked = await chooseFiles('.wav,.mp3,.flac,.ogg,audio/*');
  if (picked.canceled) return picked;
  const [file] = picked.files;
  if (!file) return { canceled: true };
  if (!musicFormats.includes(file.name.split('.').at(-1).toLowerCase())) return { error: '请选择 WAV、MP3、FLAC 或 OGG 音频。' };
  if (!file.size || file.size > maxMusicBytes) return { error: '请选择有效且不超过 64 MB 的音频文件。' };
  return { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

async function openRecent(path) {
  const record = await transact('readonly', (store) => store.get(path));
  if (!record) return { files: [], error: '找不到此最近打开的文件。请重新从手机选择。' };
  return { files: [{ filename: record.filename, path, bytes: new File([record.bytes], record.filename) }] };
}

async function recent() {
  const records = await transact('readonly', (store) => store.getAll());
  return { files: (records || []).sort((a, b) => b.updated - a.updated).slice(0, 20).map((file) => file.path) };
}

function toBase64(input) {
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
  let binary = '';
  const block = 0x8000;
  for (let i = 0; i < bytes.length; i += block) binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + block)));
  return btoa(binary);
}

const extension = { project: projectExtension, score: 'musicxml', mxl: 'mxl', wave: 'wav', mp3: 'mp3', flac: 'flac', midi: 'mid', pdf: 'pdf', png: 'png' };

async function saveFile(kind, proposedName, bytes, destination) {
  const ext = extension[kind];
  if (!ext || !bytes || !bytes.byteLength) return { error: '导出内容为空或格式无效。' };
  const filename = safeName(proposedName) + '.' + ext;
  if (kind === 'project') {
    const path = destination?.startsWith('mobile://project/') ? destination : `mobile://project/${encodeURIComponent(filename)}`;
    await transact('readwrite', (store) => store.put({ path, filename, bytes, updated: Date.now() }));
    if (!native) {
      const blob = new Blob([bytes], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return { filename, path };
    }
  }
  if (native) {
    try {
      const relative = `PianoScoreStudio/${crypto.randomUUID()}-${filename}`;
      const written = await Filesystem.writeFile({ path: relative, data: toBase64(bytes), directory: Directory.Cache, recursive: true });
      const uri = await Filesystem.getUri({ directory: Directory.Cache, path: relative });
      await Share.share({ title: '导出 ' + filename, text: '琴谱工作台文件', files: [uri.uri || written.uri], dialogTitle: '保存或分享文件' });
    } catch (error) {
      if (kind !== 'project') return { error: '文件已生成，但无法打开手机分享面板。' + (error.message || '') };
    }
  } else if (kind !== 'project') {
    const blob = new Blob([bytes], { type: mimeType(ext) });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return { filename, path: kind === 'project' ? destination || `mobile://project/${encodeURIComponent(filename)}` : undefined };
}

function mimeType(ext) {
  return ({ pdf: 'application/pdf', png: 'image/png', wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', mid: 'audio/midi', musicxml: 'application/vnd.recordare.musicxml+xml', mxl: 'application/vnd.recordare.musicxml' })[ext] || 'application/octet-stream';
}

async function encodeAudio(kind, samples, rate) {
  if (kind === 'mp3') {
    const { Mp3Encoder } = await import('@breezystack/lamejs');
    const encoder = new Mp3Encoder(1, rate, 192);
    const chunks = [];
    for (let i = 0; i < samples.length; i += 1152) {
      const chunk = encoder.encodeBuffer(samples.subarray(i, i + 1152));
      if (chunk.length) chunks.push(chunk);
    }
    chunks.push(encoder.flush());
    return { bytes: await new Blob(chunks).arrayBuffer() };
  }
  if (kind === 'flac') {
    const [{ default: createFlac }, { Encoder }, { exportFlacFile }] = await Promise.all([
      import('libflacjs'), import('libflacjs/lib/encoder.js'), import('libflacjs/lib/utils/flac-utils.js'),
    ]);
    const codec = createFlac('release');
    if (!codec.isReady()) await new Promise((resolve) => codec.on('ready', resolve));
    const encoder = new Encoder(codec, { sampleRate: rate, channels: 1, bitsPerSample: 16, compression: 5, totalSamples: samples.length });
    try {
      for (let i = 0; i < samples.length; i += 4096) {
        const block = Int32Array.from(samples.subarray(i, i + 4096));
        if (!encoder.encode(block, block.length)) throw new Error('无法编码 FLAC 音频。');
      }
      if (!encoder.encode() || !encoder.metadata) throw new Error('无法完成 FLAC 编码。');
      return { bytes: await exportFlacFile(encoder.rawData, encoder.metadata, false).arrayBuffer() };
    } finally { encoder.destroy(); }
  }
  return { error: '此音频格式不受支持。' };
}

function webFullscreen(enabled) {
  if (enabled && !document.fullscreenElement) return document.documentElement.requestFullscreen?.().then(() => ({ fullscreen: true })) || Promise.resolve({ fullscreen: true });
  if (!enabled && document.fullscreenElement) return document.exitFullscreen().then(() => ({ fullscreen: false }));
  return Promise.resolve({ fullscreen: enabled });
}

const theme = (choice) => ({ dark: choice === 'black' || (choice === 'acrylic' && matchMedia('(prefers-color-scheme: dark)').matches), acrylic: false });
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const fullscreenCallbacks = new Set();
document.addEventListener('fullscreenchange', () => fullscreenCallbacks.forEach((callback) => callback(Boolean(document.fullscreenElement))));
const songProgressCallbacks = new Set();
const songWorkers = new Map();

if (native && platform === 'android' && !navigator.requestMIDIAccess) {
  const UsbMidi = registerPlugin('UsbMidi');
  Object.defineProperty(navigator, 'requestMIDIAccess', {
    configurable: true,
    value: async () => {
      const result = await UsbMidi.listDevices();
      const inputs = new Map();
      let selected;
      for (const device of result.devices || []) {
        const port = {
          id: String(device.id), name: device.name || 'USB MIDI 钢琴', type: 'input', state: 'connected', connection: 'closed',
          async open() {
            await UsbMidi.open({ id: this.id });
            selected = this;
            this.connection = 'open';
            return this;
          },
          async close() {
            if (selected === this) {
              await UsbMidi.close();
              selected = undefined;
            }
            this.connection = 'closed';
            return this;
          },
        };
        inputs.set(port.id, port);
      }
      await UsbMidi.addListener('midiMessage', (message) => {
        const port = inputs.get(String(message.deviceId));
        if (port !== selected || typeof port.onmidimessage !== 'function') return;
        port.onmidimessage({ data: Uint8Array.from(message.data || []), timeStamp: performance.now() });
      });
      return { inputs, onstatechange: null, sysexEnabled: false };
    },
  });
}

function analyseSong(id, samples, bpm, meter) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./mobile-song.worker.js', import.meta.url), { type: 'module' });
    const job = { worker, resolve, reject };
    songWorkers.set(id, job);
    worker.onmessage = ({ data }) => {
      if (data.progress) songProgressCallbacks.forEach((callback) => callback({ id, ...data.progress }));
      if (data.result) { songWorkers.delete(id); worker.terminate(); resolve({ result: data.result }); }
      if (data.error) { songWorkers.delete(id); worker.terminate(); reject(new Error(data.error)); }
    };
    worker.onerror = () => { songWorkers.delete(id); worker.terminate(); reject(new Error('手机本地识别组件启动失败。请缩短音频片段后重试。')); };
    worker.postMessage({ id, samples, bpm, meter }, [samples.buffer]);
  });
}

const webDesktop = {
  status: async () => ({ omrReady: false, version: native ? 'Android' : 'Web' }),
  openScore,
  openMusic,
  analyseSong,
  cancelSong: async (id) => { const job = songWorkers.get(id); if (job) { songWorkers.delete(id); job.worker.terminate(); job.resolve({ canceled: true }); } return { canceled: true }; },
  onSongProgress: (callback) => songProgressCallbacks.add(callback),
  recent,
  openRecent,
  recognize: async () => ({ error: 'Android 版印刷谱识别组件尚未安装。请导入 MusicXML/MXL，或使用 Windows 桌面版识别 PDF 和图片。', stage: '识别组件' }),
  printScore: async (pages) => {
    const { mobilePdf } = await import('./mobile-pdf.js');
    return { bytes: new Uint8Array(await mobilePdf(pages)) };
  },
  encodeAudio,
  saveFile,
  copyDiagnostics: async (text) => { await navigator.clipboard?.writeText(String(text)); return { copied: true }; },
  confirmClose: async () => ({ action: window.confirm('要保存此乐谱的修改吗？') ? 'save' : 'discard' }),
  theme,
  fullscreen: webFullscreen,
  onFullscreen: (callback) => fullscreenCallbacks.add(callback),
  onSystemTheme: (callback) => systemTheme.addEventListener('change', callback),
};

if (!window.pianoDesktop) window.pianoDesktop = webDesktop;

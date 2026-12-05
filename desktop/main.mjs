import { app, BrowserWindow, ipcMain, Menu, nativeTheme, protocol, session } from 'electron';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { printScore, registerFileHandlers } from './files.mjs';
import { Recognition } from './recognition.mjs';
import { SongAnalysis } from './song-analysis.mjs';

const studioUrl = 'pianostudio://app/';
const title = '琴谱工作台';
const projectRoot = app.getAppPath();
const dist = path.join(projectRoot, 'dist');
const profile = process.env.PIANO_STUDIO_TEST_PROFILE;
const recognition = new Recognition(projectRoot, process.resourcesPath);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};
const csp = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data: blob:", "worker-src 'self' blob:",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');
const overlayHeight = 38;
const supportsAcrylic = process.platform === 'win32' && Number(process.getSystemVersion().split('.').at(-1)) >= 22621;

app.setName(title);
if (profile) {
  const testPath = path.resolve(profile);
  mkdirSync(testPath, { recursive: true });
  app.setPath('userData', testPath);
}
protocol.registerSchemesAsPrivileged([{
  scheme: 'pianostudio',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

function isStudioUrl(url) {
  return url === studioUrl || url === studioUrl.slice(0, -1);
}

async function localResource({ url, method }) {
  if (method !== 'GET') return new Response(null, { status: 405 });
  const location = new URL(url);
  if (location.hostname !== 'app' || location.port || location.username || location.password) {
    return new Response(null, { status: 404 });
  }
  const resource = decodeURIComponent(location.pathname);
  if (resource !== '/' && !/^\/assets\/(?:pdf-(?:fonts|cmaps)\/|basic-pitch\/)?[\w.-]+$/.test(resource)) return new Response(null, { status: 404 });
  const file = resource === '/' ? 'index.html' : resource.slice(1);
  const bytes = await readFile(path.join(dist, file)).catch(() => null);
  if (!bytes) return new Response(null, { status: 404 });
  return new Response(bytes, { headers: {
    'Content-Type': contentTypes[path.extname(file)] || 'application/octet-stream',
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
  } });
}

async function encodeAudio(_sender, kind, samples, rate) {
  if (!['mp3', 'flac'].includes(kind) || rate !== 44_100 ||
      !(samples instanceof Int16Array) || !samples.length || samples.length > rate * 360) {
    throw new Error('音频参数无效。请选择六分钟以内的演奏范围。');
  }
  const workerFile = app.isPackaged ? path.join(process.resourcesPath, 'AudioCodecs', 'audio-encoder.mjs') :
    path.join(projectRoot, 'desktop', 'audio-encoder.mjs');
  const worker = new Worker(workerFile, { workerData: { kind, samples, rate } });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('音频编码超时。请缩短范围后重试。')), 60_000);
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('音频编码提前结束。请重试或导出 WAV。')));
    });
  } finally {
    clearTimeout(timer);
    void worker.terminate();
  }
}

function register(name, handler) {
  ipcMain.handle('piano:' + name, async (event, ...args) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent || !isStudioUrl(frame.url)) return { error: '无法从当前窗口执行此操作。' };
    try {
      return await handler(event.sender, ...args);
    } catch (error) {
      return { error: error.message || '操作失败。请重试。', stage: error.stage, detail: error.detail };
    }
  });
}

function configurePermissions() {
  // Chromium uses both permission types when opening a regular MIDI input.
  const localMidi = (contents, permission, url, details) =>
    (permission === 'midi' || permission === 'midiSysex') &&
    details.isMainFrame === true && isStudioUrl(contents?.getURL()) && isStudioUrl(url);
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) =>
    localMidi(contents, permission, origin, details));
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(localMidi(contents, permission, details.requestingUrl, details)));
}

function applyTheme(window, choice) {
  const dark = choice === 'black' || (choice === 'acrylic' && nativeTheme.shouldUseDarkColors);
  let acrylic = choice === 'acrylic' && supportsAcrylic;
  if (supportsAcrylic) {
    try {
      window.setBackgroundMaterial(acrylic ? 'acrylic' : 'none');
    } catch {
      acrylic = false;
    }
  }
  const background = dark ? '#18191d' : '#f2f3f6';
  window.setBackgroundColor(acrylic ? '#00000000' : background);
  window.setTitleBarOverlay({ color: acrylic ? '#00000000' : background, symbolColor: dark ? '#f4f5f8' : '#242631', height: overlayHeight });
  return { dark, acrylic };
}

function openWindow() {
  const window = new BrowserWindow({
    title, width: 1380, height: 940, minWidth: 760, minHeight: 620, show: false,
    backgroundColor: '#18191d', titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#18191d', symbolColor: '#f4f5f8', height: overlayHeight },
    webPreferences: {
      preload: path.join(projectRoot, 'desktop', 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: !profile,
    },
  });
  const systemChanged = () => window.webContents.send('piano:system-theme');
  window.on('enter-full-screen', () => window.webContents.send('piano:fullscreen-state', true));
  window.on('leave-full-screen', () => window.webContents.send('piano:fullscreen-state', false));
  nativeTheme.on('updated', systemChanged);
  window.on('closed', () => nativeTheme.off('updated', systemChanged));
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!isStudioUrl(url)) event.preventDefault();
  });
  if (!profile) window.once('ready-to-show', () => window.show());
  void window.loadURL(studioUrl);
  return window;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let main;
  app.on('second-instance', () => {
    if (main?.isMinimized()) main.restore();
    main?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => recognition.cancel());
  app.whenReady().then(() => {
    const songs = new SongAnalysis({
      bundle: app.isPackaged ? path.join(process.resourcesPath, 'SongAnalysis') : path.join(projectRoot, '.tools', 'SongAnalysis', 'bundle', 'SongAnalysis'),
      script: app.isPackaged ? path.join(process.resourcesPath, 'song-analysis.py') : path.join(projectRoot, 'desktop', 'song-analysis.py'),
      temp: app.getPath('temp'), cache: path.join(app.getPath('userData'), 'SongAnalysisCache'),
    });
    app.on('before-quit', () => songs.cancel());
    app.setAppUserModelId('app.pianostudio.desktop');
    protocol.handle('pianostudio', localResource);
    configurePermissions();
    Menu.setApplicationMenu(null);
    register('status', () => ({ omrReady: Boolean(recognition.executable), version: app.getVersion() }));
    register('recognize', (_sender, format, input) => recognition.recognize(format, input));
    register('analyse-song', (sender, id, samples, tempo, meter) => songs.run(sender, id, samples, tempo, meter));
    register('cancel-song', (sender, id) => songs.cancel(sender, id));
    register('print-score', printScore);
    register('encode-audio', encodeAudio);
    register('theme', (sender, choice) => applyTheme(BrowserWindow.fromWebContents(sender), choice));
    register('fullscreen', (sender, enabled) => {
      const window = BrowserWindow.fromWebContents(sender);
      if (typeof enabled !== 'boolean') throw new Error('无法切换全屏状态。');
      window.setFullScreen(enabled);
      return { fullscreen: window.isFullScreen() };
    });
    registerFileHandlers(register);
    main = openWindow();
  });
}

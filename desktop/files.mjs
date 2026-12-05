import { app, BrowserWindow, clipboard, dialog } from 'electron';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { maxMusicBytes, maxProjectBytes, maxScoreBytes, musicFormats, projectExtension, readableFormats, scanFormats, scoreFormats } from '../src/formats.js';

const exportFormats = {
  project: ['保存琴谱工程', '琴谱工程', projectExtension, maxProjectBytes],
  score: ['导出 MusicXML', 'MusicXML 五线谱', 'musicxml', maxScoreBytes + 1024],
  mxl: ['导出 MXL', '压缩 MusicXML', 'mxl', maxScoreBytes],
  wave: ['导出 WAV', 'WAV 音频', 'wav', maxProjectBytes],
  mp3: ['导出 MP3', 'MP3 音频', 'mp3', maxProjectBytes],
  flac: ['导出 FLAC', 'FLAC 无损音频', 'flac', maxProjectBytes],
  midi: ['导出 MIDI', 'MIDI 演奏', 'mid', maxScoreBytes],
  pdf: ['导出 PDF', 'PDF 乐谱', 'pdf', maxProjectBytes],
  png: ['导出 PNG', 'PNG 乐谱', 'png', maxProjectBytes],
};

async function atomicWrite(file, bytes) {
  const temporary = path.join(path.dirname(file), '.piano-' + randomUUID() + '.tmp');
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function registerFileHandlers(register) {
  const recentFile = path.join(app.getPath('userData'), 'recent-scores.json');
  const recent = readFile(recentFile, 'utf8').then((text) => JSON.parse(text)).then((list) =>
    Array.isArray(list) ? list.filter((file) => typeof file === 'string' && path.isAbsolute(file)).slice(0, 20) : [],
  ).catch(() => []);
  const writable = new Set();
  let writes = Promise.resolve();

  async function remember(file) {
    const list = await recent;
    list.splice(0, list.length, file, ...list.filter((item) => item !== file).slice(0, 19));
    writes = writes.catch(() => {}).then(() => atomicWrite(recentFile, JSON.stringify(list))).catch(console.warn);
    await writes;
  }

  async function openFile(file) {
    const filename = path.basename(file);
    const extension = path.extname(filename).slice(1).toLowerCase();
    const bad = (error) => ({ filename, path: file, stage: '读取文件', error });
    if (!readableFormats.includes(extension)) return bad('此文件格式不受支持。');
    const max = extension === projectExtension ? maxProjectBytes : maxScoreBytes;
    await remember(file);
    try {
      const info = await stat(file);
      if (!info.isFile() || !info.size || info.size > max) return bad('请选择有效且不超过 ' + max / (1024 * 1024) + ' MB 的文件。');
      const bytes = Uint8Array.from(await readFile(file));
      if (extension === projectExtension) writable.add(file);
      return { filename, path: file, bytes };
    } catch {
      return bad('无法读取文件。请检查它是否仍在原来的位置。');
    }
  }

  register('open-score', async (sender) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(sender), {
      title: '打开乐谱或琴谱工程',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '乐谱和琴谱工程', extensions: readableFormats },
        { name: 'MusicXML 五线谱', extensions: scoreFormats },
        { name: '印刷五线谱', extensions: scanFormats },
        { name: '琴谱工程', extensions: [projectExtension] },
      ],
    });
    if (canceled) return { canceled: true };
    const files = [];
    for (const file of filePaths.slice(0, 20)) files.push(await openFile(file));
    return { files };
  });
  register('open-music', async (sender) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(sender), {
      title: '选择要转谱的音乐',
      properties: ['openFile'],
      filters: [{ name: '音频文件', extensions: musicFormats }],
    });
    if (canceled || !filePaths.length) return { canceled: true };
    const [file] = filePaths;
    if (!musicFormats.includes(path.extname(file).slice(1).toLowerCase())) {
      throw new Error('请选择 WAV、MP3、FLAC 或 OGG 音频。');
    }
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || !info.size || info.size > maxMusicBytes) {
      throw new Error('请选择有效且不超过 64 MB 的音频文件。');
    }
    const bytes = await readFile(file).catch(() => null);
    if (!bytes?.length || bytes.length > maxMusicBytes) throw new Error('无法读取此音频文件。');
    return { filename: path.basename(file), bytes: Uint8Array.from(bytes) };
  });
  register('recent', async () => ({ files: await recent }));
  register('open-recent', async (_sender, file) => {
    if (!(await recent).includes(file)) throw new Error('找不到此最近打开的文件。');
    return { files: [await openFile(file)] };
  });
  register('copy-diagnostics', (_sender, message) => {
    clipboard.writeText(String(message).slice(0, 60000));
    return { copied: true };
  });
  register('confirm-close', async (sender, title) => {
    const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(sender), {
      type: 'warning', message: '要保存「' + String(title).slice(0, 160) + '」的修改吗？',
      buttons: ['保存', '放弃修改', '取消'], defaultId: 0, cancelId: 2, noLink: true,
    });
    return { action: ['save', 'discard', 'cancel'][response] };
  });

  register('save-file', async (sender, kind, proposedName, input, destination) => {
    if (!Object.hasOwn(exportFormats, kind)) throw new Error('不支持这个导出格式。');
    const [title, name, extension, max] = exportFormats[kind];
    if (!(input instanceof ArrayBuffer) || !input.byteLength || input.byteLength > max) {
      throw new Error('导出内容为空或超过文件大小限制，请缩短范围。');
    }
    const safe = String(proposedName).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').slice(0, 140) || '我的演奏';
    const knownProject = kind === 'project' && typeof destination === 'string' &&
      path.extname(destination).slice(1).toLowerCase() === projectExtension &&
      (writable.has(destination) || (await recent).includes(destination));
    let filePath = knownProject ? destination : null;
    if (!filePath) {
      const choice = await dialog.showSaveDialog(BrowserWindow.fromWebContents(sender), {
        title, defaultPath: path.join(app.getPath('documents'), safe + '.' + extension),
        filters: [{ name, extensions: [extension] }],
      });
      if (choice.canceled || !choice.filePath) return { canceled: true };
      filePath = choice.filePath;
      if (path.extname(filePath).slice(1).toLowerCase() !== extension) {
        throw new Error('文件名应以 .' + extension + ' 结尾。');
      }
    }
    try {
      await atomicWrite(filePath, Buffer.from(input));
      if (kind === 'project') {
        writable.add(filePath);
        await remember(filePath);
      }
      return { filename: path.basename(filePath), path: filePath };
    } catch {
      throw new Error('保存失败。请选择可写入的文件夹，或检查文件是否被其他程序占用。');
    }
  });
}

export async function printScore(sender, pages) {
  if (!Array.isArray(pages) || !pages.length || pages.length > 100 ||
      pages.some((page) => typeof page !== 'string' || !page.startsWith('<svg')) ||
      pages.reduce((length, page) => length + page.length, 0) > maxProjectBytes) {
    throw new Error('打印内容过大或无法读取，请缩短乐谱范围。');
  }
  const window = new BrowserWindow({
    show: false, parent: BrowserWindow.fromWebContents(sender),
    webPreferences: { javascript: false, contextIsolation: true, sandbox: true },
  });
  const body = pages.map((svg) => '<section><img src="data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') + '"></section>').join('');
  const html = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'"><style>' +
    '@page{size:A4;margin:12mm}body{margin:0;background:white}section{break-after:page;display:flex;justify-content:center}section:last-child{break-after:auto}img{display:block;max-width:100%;max-height:270mm;object-fit:contain}</style>' + body;
  const { mkdtemp } = await import('node:fs/promises');
  const { pathToFileURL } = await import('node:url');
  const folder = await mkdtemp(path.join(app.getPath('temp'), 'piano-print-'));
  try {
    const file = path.join(folder, 'print.html');
    await writeFile(file, html);
    await window.loadURL(pathToFileURL(file).href);
    return { bytes: Uint8Array.from(await window.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true })) };
  } finally {
    window.destroy();
    await rm(folder, { recursive: true, force: true, maxRetries: 2 });
  }
}

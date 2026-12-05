import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { maxScoreBytes, scanFormats } from '../src/formats.js';

const runFile = promisify(execFile);
function failure(message, stage = '识别谱线', detail = '') {
  return Object.assign(new Error(message), { stage, detail });
}
const signatures = {
  pdf: [Buffer.from('%PDF-')],
  png: [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  jpg: [Buffer.from([0xff, 0xd8, 0xff])],
  tif: [Buffer.from([0x49, 0x49, 0x2a, 0x00]), Buffer.from([0x4d, 0x4d, 0x00, 0x2a])],
};

export class Recognition {
  constructor(projectRoot, resourcesPath) {
    this.candidates = [
      path.join(resourcesPath, 'Audiveris', 'Audiveris.exe'),
      path.join(projectRoot, '.tools', 'Audiveris', 'Audiveris', 'Audiveris.exe'),
      path.join(process.env.ProgramFiles || 'C:/Program Files', 'Audiveris', 'Audiveris.exe'),
    ];
  }

  get executable() {
    if (process.env.AUDIVERIS_PATH) {
      const configured = path.resolve(process.env.AUDIVERIS_PATH);
      return existsSync(configured) ? configured : null;
    }
    return this.candidates.find((file) => existsSync(file)) || null;
  }

  async recognize(format, input) {
    if (!scanFormats.includes(format)) throw new Error('请选择 PDF、PNG、JPG 或 TIFF 格式的印刷五线谱。');
    if (!(input instanceof ArrayBuffer) || input.byteLength > maxScoreBytes) {
      throw new Error('请选择 20 MB 以内的文件，或把 PDF 拆成几段后重试。');
    }
    const binary = this.executable;
    if (!binary) throw failure('找不到 Audiveris 乐谱识别组件。请检查程序目录。', '识别组件');
    if (this.controller) throw new Error('有一份乐谱正在识别，请等待完成后再试。');
    const extension = { jpeg: 'jpg', tiff: 'tif' }[format] ?? format;
    const bytes = Buffer.from(input);
    if (!signatures[extension].some((prefix) => bytes.subarray(0, prefix.length).equals(prefix))) {
      throw new Error('文件内容与扩展名不符，或文件已损坏。请重新导出原文件。');
    }

    this.controller = new AbortController();
    let folder;
    try {
      folder = await mkdtemp(path.join(tmpdir(), 'piano-score-'));
      const file = path.join(folder, `score.${extension}`);
      await writeFile(file, bytes);
      const result = await runFile(binary, ['-batch', '-transcribe', '-export', '-output', folder, '--', file], {
        cwd: folder,
        timeout: 150_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        signal: this.controller.signal,
      }).catch((error) => error);

      const log = [result.stdout, result.stderr, result.message].filter(Boolean).join('\n').slice(-16000);
      if (this.controller.signal.aborted) throw failure('乐谱识别已取消。');
      if (result.killed) throw failure('本页识别超时。请尝试调整方向或换用更清晰的图片。', '识别谱线', log);
      if (['ENOENT', 'EACCES', 'EINVAL', 'UNKNOWN'].includes(result.code)) {
        console.error('Audiveris launch failed:', result.code);
        throw failure('乐谱识别组件无法启动。请检查程序目录中的 Audiveris。', '识别组件', log);
      }

      const names = await readdir(folder, { recursive: true });
      const scores = names.filter((name) => /\.(?:mxl|musicxml)$/i.test(name));
      if (scores.length > 1) throw failure('本页识别出多首曲目。请将它们分别保存后导入。', '生成 MusicXML', log);
      if (!scores.length) {
        console.error('Audiveris produced no score:', (result.stderr || result.stdout || result.message || '').slice(-1400));
        const message = /regularly spaced lines|too low interline|Sheet ignored/i.test(log)
          ? '未找到清晰的五线谱线。请检查本页的方向和分辨率后重试。'
          : '本页没有生成可用的五线谱。请检查原件后重试。';
        throw failure(message, '识别谱线', log);
      }
      const score = await readFile(path.join(folder, scores[0]));
      if (score.byteLength > maxScoreBytes) throw new Error('识别结果过大。请把乐谱分段导入。');
      return { bytes: Uint8Array.from(score), compressed: /\.mxl$/i.test(scores[0]), detail: log };
    } finally {
      try {
        if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 3 });
      } finally {
        this.controller = null;
      }
    }
  }

  cancel() {
    this.controller?.abort();
  }
}

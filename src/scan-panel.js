import { combinePages, detectPage, openScan, previewPage, recognizePage, rotatePage } from './scans.js';

const $ = (id) => document.getElementById(id);
const states = { waiting: '待识别', working: '识别中', ok: '已识别', failed: '待重试' };

export class ScanPanel {
  constructor({ document, task, message, merge, retrySource }) {
    this.document = document;
    this.task = task;
    this.message = message;
    this.merge = merge;
    this.retrySource = retrySource;
    this.revision = 0;
    $('scan-pages').onchange = () => this.page(Number($('scan-pages').value));
    $('scan-prev').onclick = () => this.page(this.document().scanPage - 1);
    $('scan-next').onclick = () => this.page(this.document().scanPage + 1);
    $('scan-rotate-left').onclick = () => this.rotate(-90);
    $('scan-rotate-right').onclick = () => this.rotate(90);
    $('scan-retry').onclick = () => void this.task(async () => {
      const doc = this.document();
      if (!doc) return;
      if (!doc.scan) return this.retrySource(doc);
      await this.recognize(doc, [doc.scan.pages[doc.scanPage]], true);
    });
    $('scan-diagnostics').onclick = () => void this.copy();
  }

  async load(doc, file, savedPages) {
    doc.scan?.dispose?.();
    doc.scan = await openScan(file);
    doc.scanPage = Math.min(doc.scanPage, doc.scan.pages.length - 1);
    for (const page of doc.scan.pages) {
      const saved = savedPages?.[page.index];
      if (saved && saved.index === page.index) {
        Object.assign(page, saved);
        if (page.status === 'working') page.status = 'waiting';
      }
    }
    await detectPage(doc.scan, doc.scan.pages[doc.scanPage]);
    this.refresh();
  }

  async recognize(doc, pages, history = false) {
    const all = doc.scan.pages;
    for (const page of pages) {
      const previousAngle = page.rotation;
      await recognizePage(doc.scan, page, (stage) => {
        doc.scanStage = stage;
        const count = all.filter((item) => item.status === 'ok' || item.status === 'failed').length;
        this.message(doc, doc.filename + ' · 第 ' + (page.index + 1) + ' / ' + all.length + ' 页 · ' + stage + '（已处理 ' + count + ' 页）');
        if (doc === this.document()) this.refresh(false);
      });
      if (doc === this.document()) this.refresh(doc.scanPage === page.index && previousAngle !== page.rotation);
    }
    doc.scanStage = null;
    const xml = combinePages(all, doc.title);
    if (xml) await this.merge(doc, xml, history);
    const missing = all.filter((item) => item.status !== 'ok').map((item) => item.index + 1);
    if (missing.length) {
      const first = all.find((item) => item.status === 'failed');
      this.message(doc, doc.filename + ' · 第 ' + missing.join('、') + ' 页待处理。' +
        (first ? first.stage + '：' + first.error : ''), true);
    } else {
      this.message(doc, doc.filename + ' · 已识别 ' + all.length + ' 页。请对照原件校对。');
    }
    this.refresh(false);
  }

  page(index) {
    const doc = this.document();
    if (!doc?.scan) return;
    doc.scanPage = Math.max(0, Math.min(doc.scan.pages.length - 1, index));
    this.refresh();
  }

  rotate(angle) {
    const doc = this.document();
    const page = doc?.scan?.pages[doc.scanPage];
    if (!page || page.status === 'working') return;
    rotatePage(page, angle);
    this.refresh();
  }

  async copy() {
    const doc = this.document();
    if (!doc) return;
    const diagnostics = [doc.filename || doc.title, doc.notice?.text, doc.diagnostics,
      ...((doc.scan?.pages || []).map((page) => [
        '第 ' + (page.index + 1) + ' 页 · ' + (page.stage || states[page.status]) + ' · 旋转 ' + (page.rotation ?? 0) + '°',
        page.error, page.detail,
      ].filter(Boolean).join('\n')))].filter(Boolean).join('\n\n');
    const result = await window.pianoDesktop.copyDiagnostics(diagnostics);
    $('scan-state').textContent = result.error || '诊断信息已复制。';
  }

  refresh(preview = true) {
    const doc = this.document();
    const scan = doc?.scan;
    const page = scan?.pages[doc.scanPage];
    $('scan-filename').textContent = doc?.filename || doc?.original?.filename || '';
    $('scan-pages').replaceChildren(...(scan?.pages || []).map((item) => new Option(
      '第 ' + (item.index + 1) + ' / ' + scan.pages.length + ' 页 · ' + states[item.status], item.index,
    )));
    if (page) $('scan-pages').value = page.index;
    $('scan-prev').disabled = !page || page.index === 0;
    $('scan-next').disabled = !page || page.index === scan.pages.length - 1;
    $('scan-rotate-left').disabled = $('scan-rotate-right').disabled = !page || page.status === 'working';
    $('scan-retry').disabled = Boolean(doc?.scanStage) || !(page || doc?.original?.path || (doc?.notice?.error && doc.path));
    $('scan-retry').textContent = page ? '重识别本页' : doc?.original?.path ? '载入原件' : '重试导入';
    $('scan-diagnostics').disabled = !doc?.filename;
    $('scan-state').textContent = doc?.scanStage || (page?.status === 'failed' ? page.stage + ' · ' + page.error :
      page ? states[page.status] + ' · 方向 ' + (page.rotation ?? 0) + '°' : doc?.original?.path ? '可从原路径重新载入预览。' : doc?.notice?.text || '暂无可预览的原件。');
    if (!preview) return;
    const target = $('scan-preview');
    const revision = ++this.revision;
    if (!page) {
      target.textContent = '原件预览';
      return;
    }
    target.textContent = '正在生成预览…';
    void previewPage(scan, page).then((canvas) => {
      if (revision === this.revision) target.replaceChildren(canvas);
    }).catch((error) => {
      if (revision === this.revision) target.textContent = '预览失败。' + error.message;
    });
  }
}

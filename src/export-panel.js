import { encodeWave, pcm16, renderRecording } from './audio.js';
import { printablePages, pngBytes } from './print.js';
import { compressScore, parseScore, performanceScore, sliceScore } from './score.js';
import { getSource, makeProgram, midiBytes, programEvents } from './timeline.js';
import { drawWaveform } from './transport.js';

const $ = (id) => document.getElementById(id);
const audioKinds = new Set(['wave', 'mp3', 'flac']);
const performanceKinds = new Set([...audioKinds, 'midi']);
const formatLabels = { pdf: 'PDF', png: 'PNG', score: 'MusicXML', mxl: 'MXL', midi: 'MIDI', wave: 'WAV', mp3: 'MP3', flac: 'FLAC' };

export function barStart(doc, index) {
  return doc.parsed.bars[index]?.start ?? doc.parsed.totalBeats + Math.max(0, index - doc.parsed.barCount) * doc.beats;
}

export function displayTime(seconds) {
  const minute = Math.floor(Math.max(0, seconds) / 60);
  const rest = Math.max(0, seconds) - minute * 60;
  return String(minute).padStart(2, '0') + ':' + rest.toFixed(1).padStart(4, '0');
}

export class ExportPanel {
  constructor({ document, play, stop, result }) {
    this.document = document;
    this.play = play;
    this.stop = stop;
    this.result = result;
    this.dialog = $('export-dialog');
    this.canvas = $('export-waveform');
    this.controls = ['export-source', 'export-range', 'export-rate', 'export-from', 'export-to', 'export-bpm'];
    for (const id of this.controls) $(id).oninput = () => {
      this.stop();
      this.describe(true);
    };
    this.dialog.onclose = () => this.stop();
    $('preview-export').onclick = () => void this.run(true);
    $('export-confirm').onclick = () => void this.run(false);
  }

  show() {
    const doc = this.document();
    if (!doc?.parsed) return;
    const kind = $('export-format').value;
    this.kind = kind;
    $('export-dialog').querySelector('h2').textContent = '导出 ' + formatLabels[kind] + ' 与试听';
    $('export-source').value = performanceKinds.has(kind) ? doc.transport : 'score';
    $('export-range').value = 'whole';
    $('export-rate').value = 'original';
    $('export-bpm').value = doc.bpm;
    $('export-from').value = 1;
    $('export-to').value = doc.parsed.barCount;
    $('export-status').textContent = '';
    this.describe(true);
    this.dialog.showModal();
  }

  plan() {
    const doc = this.document();
    const source = $('export-source').value;
    const mode = $('export-range').value;
    const bpm = $('export-rate').value === 'custom' ? Number($('export-bpm').value) : null;
    if (bpm !== null && (!Number.isInteger(bpm) || bpm < 30 || bpm > 300)) throw new Error('自定义速度应在 30–300 BPM 之间。');
    const base = getSource(doc, source);
    let from = 0;
    let to = base.end;
    let first = 0;
    let last = doc.parsed.barCount;
    if (mode !== 'whole') {
      const a = Number($('export-from').value);
      const b = Number($('export-to').value);
      if (!Number.isFinite(a) || !Number.isFinite(b) || b < a || a < (mode === 'bars' ? 1 : 0)) throw new Error('请输入有效的起止范围。');
      if (mode === 'bars') {
        if (!Number.isInteger(a) || !Number.isInteger(b) || a > 4000 || b > 4000) throw new Error('请填写整数小节号。');
        first = a - 1;
        last = Math.min(doc.parsed.barCount, b);
        from = barStart(doc, a - 1);
        to = Math.min(to, barStart(doc, b));
      } else {
        from = base.clock.beats(a);
        to = Math.min(to, base.clock.beats(b));
        first = doc.parsed.bars.findLastIndex((bar) => bar.start <= from);
        last = doc.parsed.bars.filter((bar) => bar.start < to - 1e-6).length;
      }
    }
    if (!(to > from) || (source === 'score' && !performanceKinds.has(this.kind) && last <= first)) throw new Error('所选范围内没有内容。');
    // Printed notation is always cut on measure boundaries.
    if (source === 'score' && !performanceKinds.has(this.kind) && mode === 'seconds') {
      from = barStart(doc, first);
      to = barStart(doc, last);
    }
    const program = makeProgram(doc, source, { from, to, bpm });
    return { doc, program, source, first, last, bpm, mode };
  }

  describe(clear) {
    const range = $('export-range').value;
    const seconds = range === 'seconds';
    $('export-from-label').hidden = $('export-to-label').hidden = range === 'whole';
    $('export-bpm-label').hidden = $('export-rate').value !== 'custom';
    for (const [id, label] of [['export-from', '起点'], ['export-to', '终点']]) {
      $(id).step = seconds ? '.1' : '1';
      $(id).min = seconds ? 0 : 1;
      $(id + '-label').querySelector('span').textContent = label + (seconds ? '（秒）' : '（小节）');
    }
    if (clear) this.canvas.getContext('2d').clearRect(0, 0, this.canvas.width, this.canvas.height);
    try {
      const { program, source, mode, first, last } = this.plan();
      $('export-summary').textContent = program.tempo[0].bpm + ' BPM' + (program.tempo.length > 1 ? ' · ' + program.tempo.length + ' 个速度段' : '') +
        '　/　预计 ' + displayTime(program.duration) + '　/　' + programEvents(program).length + ' 条事件' +
        (source === 'score' && mode !== 'whole' && !performanceKinds.has(this.kind) ? '　/　第 ' + (first + 1) + '–' + last + ' 小节' : '');
      $('export-confirm').disabled = Boolean(this.busy) || (performanceKinds.has(this.kind) && !program.notes.length);
      $('preview-export').disabled = Boolean(this.busy) || !program.notes.length;
    } catch (error) {
      $('export-summary').textContent = error.message;
      $('preview-export').disabled = $('export-confirm').disabled = true;
    }
  }

  async run(preview) {
    if (this.busy) return;
    this.busy = true;
    this.describe(false);
    const status = $('export-status');
    status.textContent = preview ? '正在生成试听…' : '正在准备导出…';
    const locked = this.controls.map($);
    locked.forEach((field) => { field.disabled = true; });
    try {
      const plan = this.plan();
      const { program, doc } = plan;
      const kind = this.kind;
      let bytes;
      if (preview || audioKinds.has(kind)) {
        const pcm = await renderRecording(program.notes, 'piano', program.duration);
        drawWaveform(this.canvas, pcm);
        if (preview) {
          if (this.dialog.open) await this.play(program, pcm);
          status.textContent = '试听 · ' + program.tempo[0].bpm + ' BPM · ' + displayTime(program.duration);
          return;
        }
        if (kind === 'wave') bytes = await encodeWave(pcm).arrayBuffer();
        else {
          status.textContent = '正在编码 ' + formatLabels[kind] + '…';
          const result = await window.pianoDesktop.encodeAudio(kind, pcm16(pcm), pcm.sampleRate);
          if (result.error) throw new Error(result.error);
          bytes = result.bytes;
        }
      } else if (kind === 'midi') {
        bytes = await midiBytes(program, doc);
      } else {
        const bpm = program.tempo[0].bpm;
        const xml = plan.source === 'score' ? sliceScore(doc.xml, plan.first, plan.last, bpm, Boolean(plan.bpm)) :
          performanceScore(program.notes, { bpm, beats: doc.beats, title: doc.title, ...doc.parsed.bars[0].key });
        if (kind === 'score') bytes = new TextEncoder().encode(xml).buffer;
        else if (kind === 'mxl') bytes = await compressScore(xml);
        else {
          const pages = await printablePages(xml, parseScore(xml, { allowEmpty: true }), doc.title, doc.view, doc.layout);
          if (kind === 'png') bytes = await pngBytes(pages);
          else {
            const pdf = await window.pianoDesktop.printScore(pages);
            if (pdf.error) throw new Error(pdf.error);
            bytes = pdf.bytes.buffer.slice(pdf.bytes.byteOffset, pdf.bytes.byteOffset + pdf.bytes.byteLength);
          }
        }
      }
      const suffix = ['pdf', 'png'].includes(kind) ? (doc.view === 'numbered' ? '-简谱' : '-五线谱') : '';
      const saved = await window.pianoDesktop.saveFile(kind, doc.title + suffix, bytes);
      if (saved.error) throw new Error(saved.error);
      status.textContent = saved.filename ? '已保存 ' + saved.filename : '已取消保存。';
      if (saved.filename) this.result(status.textContent);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      this.busy = false;
      locked.forEach((field) => { field.disabled = false; });
      this.describe(false);
    }
  }
}

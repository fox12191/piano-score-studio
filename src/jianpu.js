import { keyAlteration } from './score.js';

const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const tonics = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
const flags = { eighth: 1, '16th': 2, '32nd': 3, '64th': 4, '128th': 5 };
const spans = { half: 1, whole: 3, breve: 7 };
const svgNS = 'http://www.w3.org/2000/svg';

export const tonicName = ({ fifths }) => tonics[7 + fifths] || 'C';

export function numberedPitch(entry) {
  if (entry.pitch === null) return { degree: '0', octave: 0, accidental: '' };
  const step = letters.indexOf(entry.step);
  const tonic = letters.indexOf(tonicName(entry.key)[0]);
  const distance = (entry.octave - 4) * 7 + step - tonic;
  const octave = Math.floor(distance / 7);
  const written = keyAlteration(entry.step, entry.key.fifths);
  const difference = entry.alter - written;
  return { degree: String(distance - octave * 7 + 1), octave,
    accidental: difference > 0 ? '♯'.repeat(Math.min(4, difference)) : '♭'.repeat(Math.min(4, -difference)) };
}

function draw(parent, tag, attributes, label) {
  const node = document.createElementNS(svgNS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (label !== undefined) node.textContent = label;
  parent.append(node);
  return node;
}

function columns(bar) {
  const bins = new Map();
  const harmonies = new Map(bar.harmonies.map(({ offset, label }) => [Math.round(offset * 1e6) / 1e6, label]));
  for (const symbol of bar.symbols) {
    const offset = Math.round(symbol.offset * 1e6) / 1e6;
    const slot = bins.get(offset) || [];
    slot.push(symbol);
    bins.set(offset, slot);
  }
  for (const offset of harmonies.keys()) if (!bins.has(offset)) bins.set(offset, []);
  if (!bins.size) bins.set(0, []);
  return [...bins].sort(([a], [b]) => a - b).map(([offset, symbols]) => {
    const voices = new Map();
    for (const symbol of symbols) {
      const id = symbol.staff + ':' + symbol.voice;
      const voice = voices.get(id) || [];
      voice.push(symbol);
      voices.set(id, voice);
    }
    const staves = [[], []];
    for (const notes of voices.values()) staves[notes[0].staff - 1].push(notes.sort((a, b) => (b.pitch ?? -1) - (a.pitch ?? -1)));
    const noteWidth = (notes) => Math.max(...notes.map((item) => {
      const dashes = item.wholeRest ? Math.max(0, Math.ceil(item.length) - 1) : spans[item.type] || 0;
      return 26 + dashes * 11 + item.dots * 5;
    }));
    const laneWidth = (voices) => voices.reduce((width, notes) => width + noteWidth(notes), 0);
    const harmony = harmonies.get(offset);
    return { offset, staves, harmony, width: Math.max(35, (harmony?.length || 0) * 8 + 12, ...staves.map(laneWidth)), noteWidth };
  });
}

function makeRows(bars, width, staffCount) {
  const rows = [];
  let row;
  for (const bar of bars) {
    const grid = columns(bar);
    const need = Math.max(120, grid.reduce((sum, col) => sum + col.width, 0) + 26);
    if (!row || (row.width + need > width - 84 && row.bars.length)) {
      row = { bars: [], width: 0, staves: Array(staffCount).fill(58), height: 0 };
      rows.push(row);
    }
    row.width += need;
    row.bars.push({ bar, grid, need });
    grid.forEach(({ staves }) => row.staves.forEach((height, i) => {
      const largestChord = Math.max(1, ...staves[i].map((notes) => notes.length));
      row.staves[i] = Math.max(height, 36 + largestChord * 31);
    }));
  }
  for (const row of rows) {
    row.harmonyHeight = row.bars.some(({ bar }) => bar.harmonies.length) ? 19 : 0;
    row.height = row.staves.reduce((sum, item) => sum + item, 0) + 24 + row.harmonyHeight;
  }
  return rows;
}

function paintSymbol(group, note, x, y, interactive) {
  const { degree, octave, accidental } = numberedPitch(note);
  const size = note.grace ? 12 : 18;
  const line = flags[note.type] || (note.type ? 0 : Math.max(0, Math.min(4, Math.round(-Math.log2(note.length)) || 0)));
  const dashes = note.wholeRest ? Math.max(0, Math.ceil(note.length) - 1) : spans[note.type] || 0;
  if (accidental) draw(group, 'text', { x: x - 4, y: y - 2, 'text-anchor': 'end', 'font-size': 12 }, accidental);
  const digit = draw(group, 'text', { x, y, 'font-size': size, 'font-weight': 650 }, degree);
  if (interactive) {
    digit.dataset.noteBar = note.bar;
    digit.dataset.noteIndex = note.symbolIndex;
  }
  for (let dot = 0; dot < Math.abs(octave); dot++) {
    draw(group, 'circle', { cx: x + 5, cy: octave > 0 ? y - 18 - dot * 4 : y + 7 + line * 3 + dot * 4, r: 1.3 });
  }
  for (let flag = 0; flag < line; flag++) {
    draw(group, 'line', { x1: x - 1, x2: x + 12, y1: y + 3 + flag * 3, y2: y + 3 + flag * 3, stroke: '#22252d', 'stroke-width': 1.15 });
  }
  for (let dash = 0; dash < dashes; dash++) {
    const at = x + 16 + dash * 11;
    draw(group, 'line', { x1: at, x2: at + 7, y1: y - 6, y2: y - 6, stroke: '#22252d', 'stroke-width': 1.35 });
  }
  for (let dot = 0; dot < note.dots; dot++) draw(group, 'circle', { cx: x + 15 + dashes * 11 + dot * 5, cy: y - 5, r: 1.35 });
  if (note.continued || note.sustains) {
    const before = note.continued ? 8 : 1;
    const after = note.sustains ? 22 : 11;
    draw(group, 'path', { d: 'M ' + (x - before) + ' ' + (y - 15) + ' Q ' + (x + 4) + ' ' + (y - 32) + ' ' + (x + after) + ' ' + (y - 15),
      stroke: '#404657', fill: 'none', 'data-tie': 'yes' });
  }
  if (note.tuplet) draw(group, 'text', { x: x + 4, y: y - 22, 'font-size': 9, fill: '#6c5260' }, note.tuplet);
}

function renderPage(rows, width, parsed, title, index, count, printing, layout) {
  const classic = layout === 'classic';
  const header = classic ? 110 : 84;
  const contentHeight = rows.reduce((sum, row) => sum + row.height, header);
  const height = printing ? Math.max(1020, contentHeight + 24) : contentHeight;
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '简谱');
  svg.setAttribute('font-family', 'Segoe UI, Microsoft YaHei, sans-serif');
  svg.setAttribute('fill', '#22252d');
  draw(svg, 'rect', { width, height, fill: '#fff' });
  draw(svg, 'text', { x: width / 2, y: classic ? 53 : 37, 'text-anchor': 'middle',
    'font-size': classic ? 27 : 22, 'font-weight': 700,
    ...(classic ? { 'font-family': 'SimSun, Songti SC, serif' } : {}),
  }, title);
  const first = rows[0]?.bars[0]?.bar || parsed.bars[0];
  const bpm = first.tempos[0]?.bpm ?? parsed.bars.flatMap((bar) => bar.tempos)[0]?.bpm ?? 84;
  draw(svg, 'text', { x: 26, y: header - 20, 'font-size': 13, fill: '#4c5262' },
    '1=' + tonicName(first.key) + (first.key.mode === 'minor' ? '（小调，以 6 为主音）' : '') + '　' + first.meter.beats + '/' + first.meter.beatType + '　♩=' + bpm);
  if (count > 1) draw(svg, 'text', { x: width - 26, y: height - 19, 'text-anchor': 'end', 'font-size': 11, fill: '#666' }, (index + 1) + ' / ' + count);
  let y = header - 1;
  for (const row of rows) {
    const staffStarts = row.staves.map((_, i) => y + row.harmonyHeight + row.staves.slice(0, i).reduce((sum, item) => sum + item, 0));
    if (parsed.staffCount > 1) {
      staffStarts.forEach((top, i) => draw(svg, 'text', { x: 23, y: top + 29, 'font-size': 11, fill: '#646b7c' }, i ? '低' : '高'));
    }
    let x = 46;
    for (const { bar, grid, need } of row.bars) {
      const span = need + Math.max(0, (width - 72 - row.width) * need / row.width);
      const holder = draw(svg, 'g', { 'data-bar': bar.index });
      draw(holder, 'rect', { x, y, width: span, height: row.height - 10, fill: 'transparent' });
      draw(holder, 'line', { x1: x, x2: x, y1: y + 12, y2: y + row.height - 21, stroke: '#aeb4c2' });
      const prior = parsed.bars[bar.index - 1];
      const label = bar.number + (bar.warnings.size ? '  *' : '') +
        (prior && prior.key.fifths !== bar.key.fifths ? '  1=' + tonicName(bar.key) : '') +
        (prior && (prior.meter.beats !== bar.meter.beats || prior.meter.beatType !== bar.meter.beatType) ?
          '  ' + bar.meter.beats + '/' + bar.meter.beatType : '');
      draw(holder, 'text', { x: x + 8, y: y + 9, 'font-size': 10, fill: '#61677a' }, label);
      if (bar.warnings.size) draw(holder, 'title', {}, [...bar.warnings].join('、'));
      let at = x + 16;
      const widths = grid.reduce((sum, col) => sum + col.width, 0);
      for (const col of grid) {
        const columnWidth = (span - 24) * col.width / widths;
        const event = draw(holder, 'g', { 'data-offset': col.offset });
        draw(event, 'rect', { x: at - 7, y: y + 16, width: Math.max(15, columnWidth - 3), height: row.height - 35, fill: 'transparent' });
        if (col.harmony) {
          draw(event, 'text', { x: at, y: y + 25, 'font-size': 13, 'font-weight': 650, 'data-harmony': col.harmony }, col.harmony);
        }
        col.staves.forEach((voices, i) => {
          let voiceX = at;
          voices.forEach((notes) => {
            notes.forEach((note, j) => paintSymbol(event, note, voiceX, staffStarts[i] + 43 + j * 30, !printing));
            voiceX += col.noteWidth(notes);
          });
        });
        at += columnWidth;
      }
      x += span;
    }
    draw(svg, 'line', { x1: x, x2: x, y1: y + 12, y2: y + row.height - 21, stroke: '#aeb4c2' });
    y += row.height;
  }
  return svg;
}

export function numberedPages(parsed, title, width, { printing = false, layout } = {}) {
  const rows = makeRows(parsed.bars, width, parsed.staffCount);
  width = Math.max(width, ...rows.map((row) => row.width + 72));
  const pages = [[]];
  let y = 0;
  for (const row of rows) {
    if (printing && y && y + row.height > 900) {
      pages.push([]);
      y = 0;
    }
    pages.at(-1).push(row);
    y += row.height;
  }
  return pages.map((rows, index) => renderPage(rows, width, parsed, title, index, pages.length, printing, layout));
}

import { noteName } from './score.js';
import { getSource, makeProgram, positionLabel, programEvents } from './timeline.js';

const svgNS = 'http://www.w3.org/2000/svg';
const pixelsPerBeat = 61;
const rowHeight = 18;
const pageLength = 120;
export const trackColors = ['#ad9af1', '#70c9c5', '#ebad79', '#89aef2', '#e995aa', '#a8cc7f'];
const $ = (id) => document.getElementById(id);

function shape(tag, props) {
  const node = document.createElementNS(svgNS, tag);
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value);
  return node;
}

export class PianoRoll {
  constructor(onSeek, getBase) {
    this.onSeek = onSeek;
    this.getBase = getBase;
    this.scroll = $('roll-scroll');
    this.grid = $('roll-grid');
    this.ruler = $('roll-ruler');
    this.notes = $('roll-notes');
    this.playhead = $('roll-playhead');
    this.grid.onclick = (event) => this.seek(event, this.grid);
    this.ruler.onclick = (event) => this.seek(event, this.ruler);
    $('event-prev').onclick = () => this.eventPage(-1);
    $('event-next').onclick = () => this.eventPage(1);
    $('roll-mode').onclick = () => this.switch(false);
    $('events-mode').onclick = () => this.switch(true);
    this.scroll.scrollTop = 88;
  }

  switch(showEvents) {
    this.showEvents = showEvents;
    $('events-mode').setAttribute('aria-pressed', showEvents);
    $('roll-mode').setAttribute('aria-pressed', !showEvents);
    $('event-table').hidden = !showEvents;
    this.scroll.hidden = showEvents;
    if (showEvents) this.eventPage(0);
  }

  seek(event, surface) {
    if (event.target.closest('button') || !this.doc) return;
    this.onSeek(Math.min(this.end, Math.max(0, (event.clientX - surface.getBoundingClientRect().left) / pixelsPerBeat)));
  }

  draw(doc) {
    this.doc = doc;
    this.page = 0;
    this.notes.replaceChildren();
    this.ruler.replaceChildren();
    if (!doc?.parsed) {
      this.events = [];
      if (this.showEvents) this.eventPage(0);
      return;
    }
    const source = getSource(doc, doc.transport);
    this.end = Math.max(source.end, doc.parsed.totalBeats, 1);
    const width = Math.ceil(Math.max(15, this.end + 2) * pixelsPerBeat);
    this.scroll.style.setProperty('--roll-width', width + 'px');
    const height = 24 * rowHeight;
    this.notes.setAttribute('width', width);
    this.notes.setAttribute('height', height);
    const fragment = document.createDocumentFragment();
    for (let beat = 0; beat <= this.end + 2; beat++) {
      fragment.append(shape('line', { x1: beat * pixelsPerBeat, x2: beat * pixelsPerBeat, y1: 0, y2: height, stroke: 'var(--line)', 'stroke-opacity': .65 }));
    }
    const bars = doc.parsed.bars.map(({ number, start }) => ({ number, start }));
    for (let start = doc.parsed.totalBeats; start < this.end + 2; start += doc.beats) bars.push({ number: bars.length + 1, start });
    for (const bar of bars) {
      const x = bar.start * pixelsPerBeat;
      const label = document.createElement('button');
      label.textContent = bar.number;
      label.title = '跳到第 ' + bar.number + ' 小节';
      label.style.left = x + 'px';
      label.onclick = () => this.onSeek(bar.start);
      this.ruler.append(label);
      fragment.append(shape('line', { x1: x, x2: x, y1: 0, y2: height, stroke: 'var(--muted)', 'stroke-opacity': .5 }));
    }
    const highest = this.getBase() + 23;
    for (const [index, track] of source.tracks.entries()) {
      for (const note of track.notes) {
        const row = highest - note.pitch;
        if (row < 0 || row >= 24) continue;
        const x = source.clock.beats(note.start) * pixelsPerBeat;
        const length = (source.clock.beats(note.end) - source.clock.beats(note.start)) * pixelsPerBeat;
        fragment.append(shape('rect', { x: x + 1, y: row * rowHeight + 3, width: Math.max(3, length - 1), height: rowHeight - 6,
          rx: 2, fill: trackColors[index % trackColors.length], 'fill-opacity': .56 + note.velocity / 290,
          'data-pitch': note.pitch, 'data-track': track.id }));
      }
    }
    this.notes.append(fragment);
    this.events = programEvents(makeProgram(doc, doc.transport));
    this.position(doc.beat, false);
    if (this.showEvents) this.eventPage(0);
  }

  position(beat, follow) {
    const x = beat * pixelsPerBeat;
    this.playhead.style.transform = 'translateX(' + x + 'px)';
    const left = this.scroll.scrollLeft;
    const visible = this.scroll.clientWidth - 112;
    if (follow && visible > 0 && (x < left || x > left + visible - 30)) {
      this.scroll.scrollLeft = Math.max(0, x - visible * .25);
    }
  }

  eventPage(delta) {
    const count = Math.max(1, Math.ceil((this.events?.length || 0) / pageLength));
    this.page = Math.max(0, Math.min(count - 1, (this.page || 0) + delta));
    const table = $('event-rows');
    table.replaceChildren();
    const clock = this.doc?.parsed ? getSource(this.doc, this.doc.transport).clock : null;
    for (const event of (this.events || []).slice(this.page * pageLength, (this.page + 1) * pageLength)) {
      const row = table.insertRow();
      const values = [event.time.toFixed(3) + ' 秒', positionLabel(this.doc.parsed, clock.beats(event.time), this.doc.beats),
        event.track, event.type, event.pitch === undefined ? '—' : noteName(event.pitch), event.value];
      for (const value of values) row.insertCell().textContent = value;
    }
    $('event-page').textContent = (this.page + 1) + ' / ' + count + ' · ' + (this.events?.length || 0) + ' 条';
    $('event-prev').disabled = this.page === 0;
    $('event-next').disabled = this.page + 1 === count;
  }
}

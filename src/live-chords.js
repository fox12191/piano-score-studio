import { noteName } from './score.js';

const chordTypes = [
  ['0,4,7', ''], ['0,3,7', 'm'], ['0,3,6', 'dim'], ['0,4,8', 'aug'],
  ['0,2,7', 'sus2'], ['0,5,7', 'sus4'],
  ['0,4,7,10', '7'], ['0,4,7,11', 'maj7'], ['0,3,7,10', 'm7'], ['0,3,6,10', 'm7♭5'],
];

function chordName(pitches) {
  if (pitches.length === 0) return '等待弹奏';
  if (pitches.length === 1) return noteName(pitches[0]);
  const classes = [...new Set(pitches.map((pitch) => pitch % 12))];
  for (const root of classes) {
    const intervals = classes.map((pitch) => (pitch - root + 12) % 12).sort((a, b) => a - b).join(',');
    const match = chordTypes.find(([pattern]) => intervals === pattern);
    if (match) return noteName(root + 60).slice(0, -1) + match[1];
  }
  return pitches.length + ' 个音';
}

function drawStaff(Flow, container, pitches, clef) {
  const width = 234;
  container.replaceChildren();
  const context = new Flow.Renderer(container, Flow.Renderer.Backends.SVG).getContext();
  const stave = new Flow.Stave(8, 0, width - 16).addClef(clef);
  stave.setContext(context).draw();
  let top = stave.getYForLine(0) - 14;
  let bottom = stave.getYForLine(4) + 14;
  if (pitches.length) {
    const keys = pitches.map((pitch) => noteName(pitch).toLowerCase().replace('♯', '#').replace(/(-?\d+)$/, '/$1'));
    const note = new Flow.StaveNote({ keys, duration: 'w', clef });
    keys.forEach((key, index) => {
      if (key.includes('#')) note.addAccidental(index, new Flow.Accidental('#'));
    });
    Flow.Formatter.FormatAndDraw(context, stave, [note]);
    top = Math.min(top, ...note.getYs().map((y) => y - 10));
    bottom = Math.max(bottom, ...note.getYs().map((y) => y + 10));
  }
  const svg = container.firstElementChild;
  svg.setAttribute('viewBox', [0, top, width, bottom - top].join(' '));
  svg.setAttribute('width', width);
  svg.setAttribute('height', bottom - top);
  svg.setAttribute('aria-hidden', 'true');
}

export class LiveChords {
  constructor(panel) {
    this.panel = panel;
    this.name = document.getElementById('live-chord-name');
    this.hands = ['right', 'left'].map((hand) => ({
      staff: document.getElementById('chord-' + hand + '-staff'),
      notes: document.getElementById('chord-' + hand + '-notes'),
      clef: hand === 'right' ? 'treble' : 'bass',
    }));
  }

  update(held) {
    if (this.panel.hidden) return;
    this.pitches = [...new Set(held)].sort((a, b) => a - b);
    if (this.frame) return;
    this.frame = requestAnimationFrame(async () => {
      this.frame = null;
      try {
        this.renderer ??= import('vexflow').then(({ default: Vex }) => Vex.Flow);
        const Flow = await this.renderer;
        if (this.panel.hidden) return;
        const signature = this.pitches.join(',');
        if (this.signature === signature) return;
        this.signature = signature;
        this.name.textContent = chordName(this.pitches);
        this.hands.forEach(({ staff, notes, clef }) => {
          const pitches = this.pitches.filter((pitch) => clef === 'treble' ? pitch >= 60 : pitch < 60);
          notes.textContent = pitches.map(noteName).join(' · ') || '—';
          drawStaff(Flow, staff, pitches, clef);
        });
      } catch (error) {
        console.error('实时和弦绘制失败', error);
        this.name.textContent = '谱表显示失败';
      }
    });
  }
}

import { performanceScore } from './score.js';

function estimateTempo(notes) {
  // Combine near-simultaneous chord attacks, then estimate a beat from the typical spacing.
  const attacks = [];
  for (const { start } of notes) {
    if (!attacks.length || start - attacks.at(-1) >= .09) attacks.push(start);
  }
  const intervals = attacks.slice(1).map((attack, i) => attack - attacks[i])
    .filter((length) => length >= .18 && length <= 1.4)
    .sort((a, b) => a - b);
  if (intervals.length < 3) return 84;
  let tempo = 60 / intervals[Math.floor(intervals.length / 2)];
  while (tempo > 165) tempo /= 2;
  while (tempo < 60) tempo *= 2;
  return Math.round(tempo);
}

function arrangeHand(notes, { origin, beat, grid, staff, limit, melody = false, lift = false }) {
  const groups = new Map();
  for (const note of notes) {
    const slot = Math.max(0, Math.round((note.start - origin) / grid));
    if (!groups.has(slot)) groups.set(slot, []);
    groups.get(slot).push(note);
  }
  const starts = [...groups.keys()].sort((a, b) => a - b);
  return starts.flatMap((slot, i) => {
    const start = slot * grid;
    const next = (starts[i + 1] ?? Infinity) * grid;
    const ranked = groups.get(slot).sort((a, b) => {
      const preference = melody ? (b.pitch - a.pitch) * .009 : staff === 2 ? (a.pitch - b.pitch) * .006 : 0;
      return b.amplitude - a.amplitude + preference;
    });
    const chord = [];
    for (const note of ranked) {
      if (chord.some((chosen) => Math.abs(chosen.pitch - note.pitch) > 12 || chosen.pitch === note.pitch)) continue;
      chord.push(note);
      if (chord.length === limit) break;
    }
    return chord.map((note) => {
      const lengthGrid = Math.min(grid, beat / 2);
      const duration = Math.max(lengthGrid, Math.round((note.end - note.start) / lengthGrid) * lengthGrid);
      const pitch = lift && note.pitch < 60 ? note.pitch + 12 * Math.ceil((60 - note.pitch) / 12) : note.pitch;
      return { pitch, staff, start, end: Math.min(next, start + duration) };
    });
  });
}

export function pianoArrangements(detected, { title, tempo, duration }) {
  const notes = detected.map(({ pitchMidi: pitch, startTimeSeconds, durationSeconds, amplitude }) => ({
    pitch, start: Math.max(0, startTimeSeconds), end: Math.min(duration, startTimeSeconds + durationSeconds), amplitude,
  })).filter(({ pitch, start, end, amplitude }) => pitch >= 21 && pitch <= 108 && end - start >= .06 && amplitude >= .16)
    .sort((a, b) => a.start - b.start);
  if (!notes.length) throw new Error('这段音频里没有识别到清晰的音符。请换一段旋律更清楚的录音。');

  const bpm = tempo || estimateTempo(notes);
  const beat = 60 / bpm;
  const origin = notes[0].start;
  const treble = notes.filter((note) => note.pitch >= 60);
  const bass = notes.filter((note) => note.pitch < 60);
  const common = { origin, beat };
  const beginner = [
    ...arrangeHand(treble.length ? treble : bass, { ...common, grid: beat, staff: 1, limit: 1, melody: true, lift: true }),
    ...arrangeHand(treble.length ? bass : [], { ...common, grid: 2 * beat, staff: 2, limit: 1 }),
  ];
  const advanced = [
    ...arrangeHand(treble, { ...common, grid: beat / 4, staff: 1, limit: 3 }),
    ...arrangeHand(bass, { ...common, grid: beat / 4, staff: 2, limit: 3 }),
  ];
  return [['入门', beginner], ['进阶', advanced]].map(([level, part]) => {
    const name = title + ' · ' + level;
    return { title: name, source: 'AI 转谱 · ' + level, bpm, xml: performanceScore(part, { bpm, beats: 4, title: name }) };
  });
}

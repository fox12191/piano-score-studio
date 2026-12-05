import { performanceScore } from './score.js';

const chordTones = {
  major: [0, 4, 7], minor: [0, 3, 7], dominant: [0, 4, 7, 10],
  'major-seventh': [0, 4, 7, 11], 'minor-seventh': [0, 3, 7, 10],
  diminished: [0, 3, 6], 'suspended-fourth': [0, 5, 7],
};

function nearestPitch(pitchClass, target, low, high) {
  const first = low + (pitchClass - low % 12 + 12) % 12;
  const last = high - (high % 12 - pitchClass + 12) % 12;
  return Math.min(last, Math.max(first, first + Math.round((target - first) / 12) * 12));
}

function quantizeMelody(melody, atBeat, grid) {
  const register = melody.map(({ pitch }) => pitch).sort((a, b) => a - b);
  const middle = register[Math.floor(register.length / 2)];
  const shift = middle < 61 ? 12 : middle > 78 ? -12 : 0;
  const onset = new Map();
  const snap = (beat) => Math.round(beat / grid) * grid;
  for (const note of melody) {
    const start = Math.max(0, snap(atBeat(note.start)));
    const length = note.end - note.start;
    const strength = note.confidence * Math.min(.6, length);
    if (onset.has(start) && onset.get(start).strength >= strength) continue;
    onset.set(start, { pitch: note.pitch + shift, staff: 1, start,
      end: Math.max(start + grid, snap(atBeat(note.end))), strength });
  }
  const notes = [...onset.values()].sort((a, b) => a.start - b.start);
  return notes.map((note, index) => {
    const next = notes[index + 1];
    const end = Math.min(note.end, next?.start ?? Infinity);
    // Very brief unvoiced consonants belong inside a musical phrase.
    return { ...note, end: next && next.start - end <= grid ? next.start : end };
  });
}

function accompany(chords, meter, advanced) {
  const notes = [];
  let lowTarget = 43;
  let upperTarget = 53;
  const add = (pitch, start, end) => notes.push({ pitch, staff: 2, start, end });
  for (const chord of chords) {
    const tones = chordTones[chord.kind];
    const pc = (interval) => (chord.root + interval) % 12;
    const low = nearestPitch(chord.bass ?? chord.root, lowTarget, 36, 50);
    const third = nearestPitch(pc(tones[1]), upperTarget, 46, 59);
    const color = nearestPitch(pc(tones.at(-1)), third + 4, 46, 59);
    lowTarget = low;
    upperTarget = (third + color) / 2;
    if (!advanced) {
      for (let beat = chord.from; beat < chord.to; beat += 2) {
        const end = Math.min(chord.to, beat + 2);
        add(low, beat, end);
        const companion = low + (pc(tones[1]) - low % 12 + 12) % 12;
        if (companion !== low) add(companion, beat, end);
      }
      continue;
    }
    for (let beat = chord.from; beat < chord.to; beat++) {
      const end = Math.min(chord.to, beat + 1);
      const phase = beat % meter;
      if (beat === chord.from || phase === 0) {
        add(low, beat, end);
        if (chord.to - beat <= 1 && third > low && third - low <= 12) add(third, beat, end);
      } else if (meter === 4 && phase === 2 && chord.bass === undefined) {
        add(nearestPitch(pc(tones[2]), low, 36, 52), beat, end);
      } else if (phase === 1 && end - beat >= 1) {
        add(third, beat, beat + .5);
        add(color, beat + .5, end);
      } else {
        add(third, beat, end);
        add(color, beat, end);
      }
    }
  }
  return notes;
}

function phraseFills(melody, chords, meter) {
  const fills = [];
  let recent = -Infinity;
  for (let i = 1; i < melody.length; i++) {
    const before = melody[i - 1];
    const next = melody[i];
    const gap = next.start - before.end;
    if (gap < 1.5 || gap > meter * 1.5) continue;
    const start = next.start - 1.25;
    if (start - recent < meter * 2) continue;
    const chord = chords.find(({ from, to }) => from <= start && to >= next.start);
    if (!chord) continue;
    const near = (target) => chordTones[chord.kind].map((tone) => nearestPitch((chord.root + tone) % 12, target, 60, 83))
      .sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
    const last = near(next.pitch).find((pitch) => pitch !== next.pitch);
    if (last === undefined) continue;
    const first = near((last + before.pitch) / 2).find((pitch) => pitch !== last && pitch !== before.pitch);
    if (first === undefined || Math.abs(first - last) > 7 || Math.abs(last - next.pitch) > 7) continue;
    fills.push({ pitch: first, staff: 1, start, end: start + .5 },
      { pitch: last, staff: 1, start: start + .5, end: start + 1 });
    recent = start;
  }
  return fills;
}

export function songArrangements(analysis, { title, fills }) {
  const { bpm, grid, fifths, mode, meter, duration, melody } = analysis;
  if (!melody.length) throw new Error('这段音频里没有检测到清晰的主唱。请换到有主唱的片段，或选择「乐器转谱」。');
  const period = grid[1] - grid[0];
  const atBeat = (seconds) => (seconds - grid[0]) / period;
  const last = Math.ceil(atBeat(duration) * 4) / 4;
  const chords = analysis.chords.map((chord) => ({ ...chord, to: Math.min(chord.to, last) }))
    .filter(({ from, to, kind }) => to > from && Object.hasOwn(chordTones, kind));
  const harmonies = [];
  for (const chord of chords) {
    harmonies.push({ ...chord, beat: chord.from });
    for (let beat = (Math.floor(chord.from / meter) + 1) * meter; beat < chord.to; beat += meter) {
      harmonies.push({ ...chord, beat });
    }
  }
  return ['入门', '进阶'].map((level, index) => {
    const right = quantizeMelody(melody, atBeat, index ? .25 : .5);
    const notes = [...right, ...accompany(chords, meter, Boolean(index))];
    if (index && fills) notes.push(...phraseFills(right, chords, meter));
    const name = title + ' · ' + level;
    const timed = notes.map((note) => ({ ...note, start: note.start * 60 / bpm, end: note.end * 60 / bpm }));
    return {
      title: name, source: '歌曲转谱 · ' + level, bpm, beats: meter,
      xml: performanceScore(timed, { bpm, beats: meter, title: name, fifths, mode, harmonies, leftDynamic: 'p' }),
    };
  });
}

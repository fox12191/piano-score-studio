import { BasicPitch, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';
import { setBackend } from '@tensorflow/tfjs';

const templates = {
  major: [0, 4, 7], minor: [0, 3, 7], dominant: [0, 4, 7, 10],
  'major-seventh': [0, 4, 7, 11], 'minor-seventh': [0, 3, 7, 10],
  diminished: [0, 3, 6], 'suspended-fourth': [0, 5, 7],
};
const fifthsForMajor = new Map([[0, 0], [7, 1], [2, 2], [9, 3], [4, 4], [11, 5], [6, 6], [1, 7], [5, -1], [10, -2], [3, -3], [8, -4], [1, -5], [6, -6], [11, -7]]);
const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

function monoAt22050(stereo) {
  const frames = Math.floor(stereo.length / 2);
  const mono = new Float32Array(Math.floor(frames / 2));
  for (let i = 0, j = 0; j < mono.length; i += 4, j++) mono[j] = (stereo[i] + stereo[i + 1] + stereo[i + 2] + stereo[i + 3]) * .25;
  return mono;
}

function chordAt(notes, at, beatLength) {
  const weights = new Float64Array(12);
  let total = 0;
  const end = at + beatLength * .82;
  for (const note of notes) {
    const overlap = Math.max(0, Math.min(end, note.end) - Math.max(at, note.start));
    if (overlap <= .015) continue;
    const register = note.pitch < 60 ? 1.45 : note.pitch > 79 ? .28 : .72;
    const amount = overlap * Math.max(.08, note.amplitude || .25) * register;
    weights[note.pitch % 12] += amount;
    total += amount;
  }
  if (total < beatLength * .035) return null;
  let best = null;
  for (let root = 0; root < 12; root++) {
    for (const [kind, intervals] of Object.entries(templates)) {
      let inChord = 0;
      let rootWeight = 0;
      for (const pitchClass of intervals) {
        const weight = weights[(root + pitchClass) % 12];
        inChord += weight;
        if (pitchClass === 0) rootWeight = weight;
      }
      const score = inChord / total + .18 * rootWeight / total - .035 * (intervals.length - 3);
      if (!best || score > best.score) best = { root, kind, score };
    }
  }
  return best && best.score >= .57 ? best : null;
}

function estimateKey(notes) {
  const histogram = new Float64Array(12);
  for (const note of notes) histogram[note.pitch % 12] += Math.max(.02, note.end - note.start) * Math.max(.1, note.amplitude || .3);
  const major = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const minor = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const correlate = (profile, root) => {
    let score = 0;
    for (let pc = 0; pc < 12; pc++) score += histogram[pc] * profile[(pc - root + 12) % 12];
    return score;
  };
  let result = { score: -Infinity, root: 0, mode: 'major' };
  for (let root = 0; root < 12; root++) for (const [mode, profile, tonic] of [['major', major, root], ['minor', minor, root]]) {
    const score = correlate(profile, root);
    if (score > result.score) result = { score, root: tonic, mode };
  }
  const majorRoot = result.mode === 'minor' ? (result.root + 3) % 12 : result.root;
  let fifths = fifthsForMajor.get(majorRoot) ?? 0;
  if (result.mode === 'minor') fifths = Math.max(-7, Math.min(7, fifths));
  return { fifths, mode: result.mode, tonic: names[result.root] };
}

function buildAnalysis(found, duration, selectedBpm, meter) {
  const notes = found.map(({ pitchMidi, startTimeSeconds, durationSeconds, amplitude }) => ({
    pitch: pitchMidi,
    start: Math.max(0, startTimeSeconds),
    end: Math.min(duration, startTimeSeconds + durationSeconds),
    amplitude: Number.isFinite(amplitude) ? amplitude : .35,
  })).filter((note) => note.pitch >= 36 && note.pitch <= 93 && note.end - note.start >= .065)
    .sort((a, b) => a.start - b.start);
  if (!notes.length) throw new Error('这段音频里没有识别到清晰的音符。请换一段旋律更清楚的录音。');

  const attacks = [];
  for (const note of notes) {
    if (!attacks.length || note.start - attacks.at(-1) > .11) attacks.push(note.start);
  }
  const intervals = attacks.slice(1).map((at, i) => at - attacks[i]).filter((step) => step >= .24 && step <= 1.5).sort((a, b) => a - b);
  let bpm = selectedBpm || (intervals.length ? Math.round(60 / intervals[Math.floor(intervals.length / 2)]) : 84);
  while (bpm > 160) bpm = Math.round(bpm / 2);
  while (bpm < 55) bpm *= 2;
  bpm = Math.max(40, Math.min(240, Math.round(bpm)));
  const beatLength = 60 / bpm;

  // Keep a single high-register melodic line and favor nearby pitches at each attack.
  const candidates = notes.filter((note) => note.pitch >= 57 && note.pitch <= 89 && note.end - note.start >= .085);
  const melody = [];
  for (const note of candidates) {
    const previous = melody.at(-1);
    if (previous && note.start - previous.start < .12) {
      const oldValue = previous.amplitude * 1.2 + Math.min(.25, previous.end - previous.start) + (previous.pitch >= 62 && previous.pitch <= 82 ? .15 : 0);
      const newValue = note.amplitude * 1.2 + Math.min(.25, note.end - note.start) + (note.pitch >= 62 && note.pitch <= 82 ? .15 : 0);
      if (newValue > oldValue) melody[melody.length - 1] = note;
      continue;
    }
    melody.push(note);
  }
  const cleanMelody = melody.filter((note, index) => {
    const prior = melody[index - 1];
    const next = melody[index + 1];
    return note.amplitude >= .11 || (prior && next && Math.abs(prior.pitch - note.pitch) <= 2 && Math.abs(next.pitch - note.pitch) <= 2);
  }).map((note) => ({ pitch: note.pitch, start: note.start, end: note.end, confidence: Math.max(.4, Math.min(.95, note.amplitude || .55)) }));
  if (!cleanMelody.length) throw new Error('没有找到可跟随的主旋律。请换一段旋律清楚、伴奏较少的音频。');

  const chordBeats = [];
  const beatCount = Math.ceil(duration / beatLength);
  for (let beat = 0; beat < beatCount; beat++) {
    const chord = chordAt(notes, beat * beatLength, beatLength);
    if (chord) chordBeats.push({ from: beat, to: beat + 1, root: chord.root, kind: chord.kind, score: chord.score });
  }
  const chords = [];
  for (const chord of chordBeats) {
    const last = chords.at(-1);
    if (last && last.root === chord.root && last.kind === chord.kind && chord.from - last.to < 2) last.to = chord.to;
    else chords.push({ from: chord.from, to: chord.to, root: chord.root, kind: chord.kind });
  }
  const key = estimateKey(notes);
  return {
    bpm, meter, duration, fifths: key.fifths, mode: key.mode,
    grid: [0, beatLength, duration + beatLength], melody: cleanMelody, chords,
  };
}

self.onmessage = async ({ data }) => {
  try {
    const { id, samples, bpm, meter } = data;
    if (!(samples instanceof Float32Array) || samples.length < 88_200 || samples.length > 44_100 * 2 * 60) {
      throw new Error('手机转谱片段应为 1–60 秒。请缩短选区后再试。');
    }
    const duration = samples.length / 2 / 44_100;
    self.postMessage({ progress: { stage: 'melody', progress: .08 } });
    await setBackend('cpu');
    const mono = monoAt22050(samples);
    const model = new BasicPitch(new URL('/assets/basic-pitch/model.json', self.location.href).href);
    await model.model;
    const frames = [];
    const onsets = [];
    await model.evaluateModel(mono, (frameBatch, onsetBatch) => {
      frames.push(...frameBatch);
      onsets.push(...onsetBatch);
    }, (progress) => self.postMessage({ progress: { stage: 'melody', progress: .08 + progress * .67 } }));
    const found = noteFramesToTime(outputToNotesPoly(frames, onsets));
    self.postMessage({ progress: { stage: 'rhythm', progress: .82 } });
    const result = buildAnalysis(found, duration, bpm, meter);
    self.postMessage({ progress: { stage: 'harmony', progress: .96 } });
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message || '手机本地识别失败，请换一段较短音频后重试。' });
  }
};

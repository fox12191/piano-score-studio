import { tones } from './audio.js';

export const toneLabels = { piano: '钢琴', electric: '电钢琴', organ: '管风琴' };
export const maxTracks = 15;
const epsilon = 1e-5;

export function clockFor(parsed, bpm = 84) {
  const markers = new Map([[0, bpm]]);
  for (const bar of parsed?.bars || []) {
    for (const tempo of bar.tempos) markers.set(bar.start + tempo.offset, tempo.bpm);
  }
  let last;
  const changes = [...markers].sort(([a], [b]) => a - b).map(([beat, bpm]) => {
    const time = last ? last.time + (beat - last.beat) * 60 / last.bpm : 0;
    return last = { beat, bpm, time };
  });
  const at = (beat) => changes.findLast((item) => item.beat <= beat) || changes[0];
  return {
    changes, at,
    seconds(beat) {
      const start = at(beat);
      return start.time + (beat - start.beat) * 60 / start.bpm;
    },
    beats(time) {
      const start = changes.findLast((item) => item.time <= time) || changes[0];
      return start.beat + (time - start.time) * start.bpm / 60;
    },
  };
}

export function barAt(parsed, beat) {
  return parsed?.bars.findLast((bar) => bar.start <= beat + epsilon) ?? null;
}

export function positionLabel(parsed, beat, beatsPerBar) {
  if (parsed && beat < parsed.totalBeats - epsilon) {
    const bar = barAt(parsed, beat);
    return bar.number + ' · ' + (1 + Math.max(0, beat - bar.start) * bar.meter.beatType / 4).toFixed(1);
  }
  const after = Math.max(0, beat - (parsed?.totalBeats || 0));
  const bar = (parsed?.barCount || 0) + 1 + Math.floor(after / beatsPerBar);
  return bar + ' · ' + (1 + after % beatsPerBar).toFixed(1);
}

export function newTrack(index, name = '钢琴 ' + (index + 1)) {
  return { id: crypto.randomUUID(), name, instrument: 'piano', tone: 'piano', channel: index < 9 ? index : (index + 1) % 16,
    muted: false, solo: false, notes: [], pedal: [] };
}

function validTrack(track) {
  const finite = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 3600;
  const notes = (Array.isArray(track?.notes) ? track.notes : []).slice(0, 12000).filter((note) =>
    Number.isInteger(note?.pitch) && note.pitch >= 0 && note.pitch <= 127 &&
    Number.isInteger(note.velocity) && note.velocity >= 1 && note.velocity <= 127 &&
    finite(note.start) && finite(note.end) && finite(note.soundEnd) && note.end > note.start && note.soundEnd >= note.end,
  ).map(({ pitch, velocity, start, end, soundEnd }) => ({ pitch, velocity, start, end, soundEnd }));
  const pedal = (Array.isArray(track?.pedal) ? track.pedal : []).slice(0, 12000).filter((event) =>
    finite(event?.time) && Number.isInteger(event.value) && event.value >= 0 && event.value <= 127,
  ).map(({ time, value }) => ({ time, value })).sort((a, b) => a.time - b.time);
  return {
    id: typeof track?.id === 'string' ? track.id : crypto.randomUUID(),
    name: typeof track?.name === 'string' ? track.name.slice(0, 80) : '钢琴',
    instrument: 'piano', tone: Object.hasOwn(tones, track?.tone) ? track.tone : 'piano',
    channel: Number.isInteger(track?.channel) && track.channel >= 0 && track.channel <= 15 ? track.channel : 0,
    muted: Boolean(track?.muted), solo: Boolean(track?.solo), notes, pedal,
  };
}

export function normalizeTracks(tracks) {
  const result = Array.isArray(tracks) ? tracks.slice(0, maxTracks).map(validTrack) : [];
  if (!result.length) result.push(newTrack(0));
  const ids = new Set();
  for (const track of result) {
    if (ids.has(track.id)) track.id = crypto.randomUUID();
    ids.add(track.id);
  }
  return result;
}

function scoreTrack(parsed, clock, tone) {
  const pedal = parsed.bars.flatMap((bar) => bar.pedals.flatMap(({ offset, pedal }) => {
    const time = clock.seconds(bar.start + offset);
    if (pedal === 'change') return [{ time, value: 0 }, { time: time + .001, value: 127 }];
    return [{ time, value: pedal === 'start' ? 127 : 0 }];
  })).sort((a, b) => a.time - b.time);
  const dynamics = parsed.bars.flatMap((bar) => bar.dynamics.map((mark) => ({ ...mark, beat: bar.start + mark.offset })))
    .sort((a, b) => a.beat - b.beat);
  const notes = parsed.entries.filter((entry) => !entry.grace && entry.chain[0] === entry).map((note) => {
    const tail = note.chain.at(-1);
    const beat = parsed.bars[note.bar].start + note.offset;
    const start = clock.seconds(beat);
    const end = clock.seconds(parsed.bars[tail.bar].start + tail.offset + tail.length);
    const held = pedal.findLast((event) => event.time <= end)?.value >= 64;
    const release = held ? pedal.find((event) => event.time > end && event.value < 64)?.time ?? clock.seconds(parsed.totalBeats) : end;
    const velocity = dynamics.findLast((mark) => mark.staff === note.staff && mark.beat <= beat + epsilon)?.velocity ?? 82;
    return { pitch: note.pitch, velocity, start, end, soundEnd: Math.max(end, release) };
  });
  return { id: 'score', name: '当前谱面', tone, channel: 0, notes, pedal };
}

export function getSource(doc, source) {
  const selected = doc.tracks.find((track) => track.id === doc.selected) || doc.tracks[0];
  const clock = clockFor(source === 'score' ? doc.parsed : null, doc.bpm);
  if (source === 'score') {
    return { clock, tracks: [scoreTrack(doc.parsed, clock, selected.tone)], end: doc.parsed.totalBeats };
  }
  const solo = doc.tracks.some((track) => track.solo);
  const last = doc.tracks.find((track) => track.id === doc.lastRecorded) || selected;
  const tracks = source === 'last' ? [last] : source === 'track' ? [selected] :
    doc.tracks.filter((track) => !track.muted && (!solo || track.solo));
  let end = 0;
  for (const track of tracks) for (const note of track.notes) end = Math.max(end, clock.beats(note.soundEnd));
  return { clock, tracks, end };
}

export function makeProgram(doc, source, { from = 0, to, bpm = null } = {}) {
  const base = getSource(doc, source);
  to = Math.min(base.end, to ?? base.end);
  from = Math.max(0, from);
  const clock = bpm ? clockFor(null, bpm) : base.clock;
  const origin = clock.seconds(from);
  const start = base.clock.seconds(from);
  const stop = base.clock.seconds(to);
  const translate = (time) => Math.max(0, clock.seconds(base.clock.beats(time)) - origin);
  const duration = Math.max(0, clock.seconds(to) - origin);
  const tracks = base.tracks.map((track) => {
    const notes = track.notes.filter((note) => note.start < stop && note.soundEnd > start).map((note) => {
      const first = translate(Math.max(note.start, start));
      const last = translate(Math.min(note.soundEnd, stop));
      const release = Math.min(last, Math.max(first + .001, translate(Math.min(note.end, stop))));
      return { pitch: note.pitch, velocity: note.velocity, tone: track.tone, start: first, end: release, soundEnd: last };
    });
    const pedal = track.pedal.filter((item) => item.time >= start && item.time < stop)
      .map(({ time, value }) => ({ time: translate(time), value }));
    if (track.pedal.findLast((item) => item.time < start)?.value >= 64) pedal.unshift({ time: 0, value: 127 });
    if (pedal.at(-1)?.value >= 64) pedal.push({ time: duration, value: 0 });
    return { ...track, notes, pedal };
  });
  const tempo = [{ beat: 0, bpm: clock.at(from).bpm }, ...clock.changes.filter((item) => item.beat > from && item.beat < to)
    .map((item) => ({ beat: item.beat - from, bpm: item.bpm }))];
  return { tracks, notes: tracks.flatMap((track) => track.notes), tempo, duration, from, to, clock, origin, source };
}

export function programEvents(program) {
  return program.tracks.flatMap((track) => [
    ...track.notes.flatMap((note) => [
      { type: '按键', time: note.start, pitch: note.pitch, value: note.velocity },
      { type: '松键', time: note.end, pitch: note.pitch, value: 0 },
    ]),
    ...track.pedal.map(({ time, value }) => ({ type: '踏板', time, value })),
  ].map((event) => ({ ...event, track: track.name }))).sort((a, b) => a.time - b.time);
}

export async function midiBytes(program, doc) {
  const { Midi } = await import('@tonejs/midi');
  const file = new Midi();
  file.name = doc.title;
  const ppq = file.header.ppq;
  file.header.tempos = program.tempo.map(({ beat, bpm }) => ({ ticks: Math.round(beat * ppq), bpm }));
  const meter = program.source === 'score' ? barAt(doc.parsed, program.from)?.meter : null;
  const timeSignatures = [{ ticks: 0, timeSignature: [meter?.beats || doc.beats, meter?.beatType || 4] }];
  if (meter) {
    for (const bar of doc.parsed.bars) {
      if (bar.start <= program.from || bar.start >= program.to) continue;
      const prior = timeSignatures.at(-1).timeSignature;
      const signature = [bar.meter.beats, bar.meter.beatType];
      if (signature[0] !== prior[0] || signature[1] !== prior[1]) {
        timeSignatures.push({ ticks: Math.round((bar.start - program.from) * ppq), timeSignature: signature });
      }
    }
  }
  file.header.timeSignatures = timeSignatures;
  file.header.update();
  const ticks = (seconds) => Math.max(0, Math.round((program.clock.beats(seconds + program.origin) - program.from) * ppq));
  const programs = { piano: 0, electric: 4, organ: 19 };
  for (const track of program.tracks) {
    const output = file.addTrack();
    output.name = track.name;
    output.channel = track.channel;
    output.instrument.number = programs[track.tone];
    for (const note of track.notes) {
      output.addNote({ midi: note.pitch, ticks: ticks(note.start), durationTicks: Math.max(1, ticks(note.end) - ticks(note.start)), velocity: note.velocity / 127 });
    }
    for (const event of track.pedal) output.addCC({ number: 64, ticks: ticks(event.time), value: event.value / 127 });
  }
  return file.toArray().buffer;
}

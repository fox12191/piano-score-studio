const maxSeconds = 180;
const maxNotes = 3500;
export const recordingLimitMs = maxSeconds * 1000;

export class Performance {
  constructor({ play, onInput }) {
    this.play = play;
    this.onInput = onInput;
    this.held = new Map();
    this.sustained = new Set();
    this.pedals = new Set();
  }

  start(zero) {
    this.capture = { zero, notes: [], pedal: [] };
    if (this.pedals.size) this.capture.pedal.push({ time: 0, value: 127 });
  }

  stop(now) {
    const { zero, notes, pedal } = this.capture;
    this.capture = null;
    const at = Math.max(0, Math.min(maxSeconds, (now - zero) / 1000));
    if (pedal.at(-1)?.value >= 64) pedal.push({ time: at, value: 0 });
    const captured = notes.map(({ pitch, velocity, start, end, soundEnd }) => {
      const keyEnd = Math.max(start + 0.012, Math.min(at, end ?? at));
      return {
        pitch,
        velocity,
        start,
        end: keyEnd,
        soundEnd: Math.max(keyEnd, Math.min(at, soundEnd ?? at)),
      };
    });
    return { notes: captured, pedal };
  }

  get elapsed() {
    if (!this.capture) return 0;
    return Math.max(0, performance.now() - this.capture.zero);
  }

  get count() {
    return this.capture?.notes.length || 0;
  }

  get full() {
    return this.count >= maxNotes || this.elapsed >= recordingLimitMs;
  }

  time(now) {
    return Math.max(0, Math.min(maxSeconds, (now - this.capture.zero) / 1000));
  }

  down(source, channel, pitch, velocity, now = performance.now()) {
    if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) return;
    const group = `${source}:${channel}`;
    const key = `${group}:${pitch}`;
    if (this.held.has(key)) this.up(source, channel, pitch, now);
    const captured = this.capture && now >= this.capture.zero && !this.full ? { pitch, velocity, start: this.time(now) } : null;
    if (captured) this.capture.notes.push(captured);
    this.held.set(key, { source, group, captured, recording: this.capture, stop: this.play(pitch, velocity) });
    this.onInput({ type: 'down', source, key, pitch, velocity });
  }

  up(source, channel, pitch, now = performance.now()) {
    const group = `${source}:${channel}`;
    const key = `${group}:${pitch}`;
    const note = this.held.get(key);
    if (note) {
      this.held.delete(key);
      if (note.captured && note.recording === this.capture) note.captured.end = this.time(now);
      if (this.pedals.has(group)) this.sustained.add(note);
      else this.release(note, now);
    }
    this.onInput({ type: 'up', source, key, pitch });
  }

  release(note, now) {
    this.sustained.delete(note);
    if (note.captured && note.recording === this.capture) note.captured.soundEnd = this.time(now);
    note.stop();
  }

  pedal(source, channel, value, now = performance.now()) {
    const group = `${source}:${channel}`;
    if (this.capture && this.capture.pedal.length < 12000) this.capture.pedal.push({ time: this.time(now), value });
    if (value >= 64) {
      this.pedals.add(group);
    } else {
      this.pedals.delete(group);
      for (const note of this.sustained) if (note.group === group) this.release(note, now);
    }
    this.onInput({ type: 'pedal', source, value });
  }

  clear(source) {
    const now = performance.now();
    for (const [key, note] of this.held) {
      if (note.source !== source) continue;
      this.held.delete(key);
      if (note.captured && note.recording === this.capture) note.captured.end = this.time(now);
      this.release(note, now);
      this.onInput({ type: 'up', source, key, pitch: Number(key.split(':').at(-1)), quiet: true });
    }
    for (const note of this.sustained) if (note.source === source) this.release(note, now);
    for (const group of this.pedals) if (group.startsWith(`${source}:`)) this.pedals.delete(group);
    if (this.capture?.pedal.at(-1)?.value >= 64 && !this.pedals.size) this.capture.pedal.push({ time: this.time(now), value: 0 });
  }
}

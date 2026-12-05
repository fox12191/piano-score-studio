export const tones = {
  piano: {
    release: 0.25,
    harmonics: [[1, 0.62, 2.3, -0.075], [2.002, 0.21, 1.2, 0.13], [3.007, 0.08, 0.62, 0.115],
      [4.019, 0.04, 0.38, 0.075], [5.035, 0, 0.3, 0.05], [7.03, 0.03, 0.10, 0.022]],
  },
  electric: {
    release: 0.44,
    harmonics: [[1, 0.66, 3.5], [2, 0.16, 1.8], [3.51, 0.08, 0.55], [7.02, 0.06, 0.14]],
  },
  organ: {
    release: 0.09,
    harmonics: [[1, 0.55], [2, 0.20], [3, 0.14], [4, 0.08], [6, 0.035]],
  },
};

function outputBus(context) {
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -15;
  compressor.ratio.value = 5;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.12;
  compressor.connect(context.destination);
  return compressor;
}

function voice(context, bus, pitch, velocity, tone, start) {
  const { harmonics, release } = tones[tone];
  const frequency = 440 * 2 ** ((pitch - 69) / 12);
  const velocityFactor = (velocity / 127) ** 1.4;
  // Bring the lower partials up on bass notes so small speakers can reproduce their pitch.
  const low = tone === 'piano' ? Math.max(0, Math.min(1, (60 - pitch) / 32)) : 0;
  const bass = low * low * (3 - 2 * low);
  const gate = context.createGain();
  const attack = tone === 'organ' ? 0.013 : 0.005;
  const peak = 0.26 * velocityFactor * (1 + 0.62 * bass);
  gate.gain.setValueAtTime(0, start);
  gate.gain.linearRampToValueAtTime(peak, start + attack);
  gate.connect(bus);
  const oscillators = [];
  harmonics.forEach(([ratio, gain, decay, bassGain = 0], index) => {
    const level = gain + bassGain * bass;
    if (!level || ratio * frequency >= context.sampleRate / 2) return;
    const oscillator = context.createOscillator();
    const partial = context.createGain();
    const brightness = index === 0 ? 1 : (0.52 + 0.48 * velocityFactor);
    partial.gain.setValueAtTime(level * brightness, start);
    if (decay) {
      const length = decay * Math.min(1.25, (330 / frequency) ** 0.15);
      partial.gain.exponentialRampToValueAtTime(0.0001, start + length * 2.8);
    }
    oscillator.frequency.value = frequency * ratio;
    oscillator.connect(partial).connect(gate);
    oscillator.start(start);
    oscillators.push(oscillator);
  });
  if (oscillators.length) oscillators[0].onended = () => gate.disconnect();
  return (when) => {
    gate.gain.cancelScheduledValues(when);
    if (when < start + attack) {
      gate.gain.linearRampToValueAtTime(peak * Math.max(0, (when - start) / attack), when);
    } else {
      gate.gain.setValueAtTime(peak, when);
    }
    gate.gain.linearRampToValueAtTime(0, when + release);
    for (const oscillator of oscillators) oscillator.stop(when + release + 0.008);
  };
}

export class AudioEngine {
  context = null;
  bus = null;

  async enable() {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' });
      this.bus = outputBus(this.context);
    }
    if (this.context.state !== 'running') await this.context.resume();
    return this.context;
  }

  play(pitch, velocity, tone) {
    this.enable().catch(() => {});
    if (!this.context) return () => {};
    const stop = voice(this.context, this.bus, pitch, velocity, tone, this.context.currentTime);
    return () => stop(this.context.currentTime);
  }

  click(when, accent) {
    const context = this.context;
    const tick = context.createOscillator();
    const volume = context.createGain();
    tick.frequency.value = accent ? 1150 : 810;
    volume.gain.setValueAtTime(0, when);
    volume.gain.linearRampToValueAtTime(accent ? 0.16 : 0.09, when + 0.002);
    volume.gain.exponentialRampToValueAtTime(0.0001, when + 0.052);
    tick.connect(volume).connect(this.bus);
    tick.start(when);
    tick.stop(when + 0.055);
    tick.onended = () => volume.disconnect();
    return tick;
  }
}

export class Metronome {
  constructor(audio) {
    this.audio = audio;
  }

  start(bpm, beats, onBeat) {
    this.stop();
    const context = this.audio.context;
    const interval = 60 / bpm;
    const zero = performance.now() + 90;
    let at = context.currentTime + 0.09;
    let beat = 0;
    this.timers = new Set();
    this.ticks = new Set();
    const schedule = () => {
      if (at < context.currentTime) {
        const missed = Math.ceil((context.currentTime - at) / interval);
        at += missed * interval;
        beat += missed;
      }
      while (at < context.currentTime + 0.14) {
        const beatInBar = beat % beats;
        const tick = this.audio.click(at, beatInBar === 0);
        this.ticks.add(tick);
        tick.addEventListener('ended', () => this.ticks.delete(tick), { once: true });
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          onBeat(beatInBar);
        }, Math.max(0, (at - context.currentTime) * 1000));
        this.timers.add(timer);
        at += interval;
        beat++;
      }
    };
    schedule();
    this.interval = setInterval(schedule, 35);
    return zero;
  }

  stop() {
    clearInterval(this.interval);
    for (const timer of this.timers || []) clearTimeout(timer);
    for (const tick of this.ticks || []) tick.stop();
    this.timers?.clear();
    this.ticks?.clear();
  }
}

export async function renderRecording(notes, tone = 'piano', length) {
  const rate = 44_100;
  const end = length ?? notes.reduce((last, note) => Math.max(last, note.soundEnd), 0) + tones[tone].release + 0.14;
  if (!(end > 0) || end > 360 || notes.length > 12000) throw new Error('请选择非空、六分钟以内的演奏范围，或分段试听和导出。');
  const context = new OfflineAudioContext(1, Math.ceil(end * rate), rate);
  const bus = outputBus(context);
  if (length) {
    bus.disconnect();
    const fade = context.createGain();
    fade.gain.setValueAtTime(1, Math.max(0, end - .012));
    fade.gain.linearRampToValueAtTime(0, end);
    bus.connect(fade).connect(context.destination);
  }
  for (const note of notes) {
    const release = voice(context, bus, note.pitch, note.velocity, note.tone || tone, note.start);
    release(Math.max(note.start + .001, note.soundEnd));
  }
  return context.startRendering();
}

function sampleToInt16(sample) {
  const clamped = Math.max(-1, Math.min(1, sample));
  return Math.round(clamped * (clamped < 0 ? 32768 : 32767));
}

export function pcm16(buffer) {
  return Int16Array.from(buffer.getChannelData(0), sampleToInt16);
}

export function encodeWave(buffer) {
  const samples = buffer.getChannelData(0);
  const headerLength = 44;
  const bytes = new ArrayBuffer(headerLength + samples.length * 2);
  const view = new DataView(bytes);
  const ascii = (at, word) => Array.from(word).forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  ascii(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(headerLength + i * 2, sampleToInt16(samples[i]), true);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

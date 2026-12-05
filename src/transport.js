import { renderRecording } from './audio.js';

export class Transport {
  constructor(audio, update, ended) {
    this.audio = audio;
    this.update = update;
    this.ended = ended;
    this.token = 0;
  }

  async play(program, { offset = 0, loop = false, buffer = null } = {}) {
    this.stop();
    const token = this.token;
    this.waiting = true;
    try {
      const context = await this.audio.enable();
      const pcm = buffer || await renderRecording(program.notes, 'piano', program.duration);
      if (token !== this.token) return;
      const source = context.createBufferSource();
      source.buffer = pcm;
      source.loop = loop;
      source.loopEnd = pcm.duration;
      source.connect(context.destination);
      this.source = source;
      const start = context.currentTime - Math.min(offset, Math.max(0, pcm.duration - .01));
      const time = () => {
        const delta = Math.max(0, context.currentTime - start);
        return loop ? delta % pcm.duration : Math.min(program.duration, delta);
      };
      source.onended = () => {
        source.disconnect();
        if (this.source !== source) return;
        this.source = null;
        cancelAnimationFrame(this.frame);
        this.update(program, program.duration);
        this.ended();
      };
      source.start(0, Math.min(offset, Math.max(0, pcm.duration - .01)));
      const tick = () => {
        if (this.source !== source) return;
        this.update(program, time());
        this.frame = requestAnimationFrame(tick);
      };
      this.frame = requestAnimationFrame(tick);
    } finally {
      if (token === this.token) this.waiting = false;
    }
  }

  stop() {
    this.token++;
    this.waiting = false;
    cancelAnimationFrame(this.frame);
    if (this.source) {
      const source = this.source;
      this.source = null;
      source.stop();
    }
  }
}

export function drawWaveform(canvas, buffer) {
  const width = canvas.width;
  const height = canvas.height;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, width, height);
  const samples = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(samples.length / width));
  const center = height / 2;
  context.strokeStyle = getComputedStyle(canvas).color;
  context.lineWidth = 1;
  context.beginPath();
  for (let x = 0; x < width; x++) {
    let minimum = 0;
    let maximum = 0;
    for (let i = x * step; i < (x + 1) * step && i < samples.length; i++) {
      minimum = Math.min(minimum, samples[i]);
      maximum = Math.max(maximum, samples[i]);
    }
    context.moveTo(x, center - 1 - maximum * (center - 3));
    context.lineTo(x, center + 1 - minimum * (center - 3));
  }
  context.stroke();
}

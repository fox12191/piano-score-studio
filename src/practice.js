export function practiceIndexAt({ groups, bars }, beat) {
  const index = groups.findIndex((group) => bars[group.bar].start + group.offset >= beat - .001);
  return index < 0 ? groups.length - 1 : index;
}

export class Practice {
  reset(groups = []) {
    this.groups = groups;
    this.index = 0;
    this.active = false;
    this.complete = false;
    this.mistakes = 0;
    this.wrongPitch = null;
    this.correct = new Map();
    this.wrong = new Map();
  }

  start(groups, index = 0) {
    this.reset(groups);
    this.active = groups.length > 0;
    if (this.active) this.index = index;
  }

  move(index) {
    this.index = index;
    this.complete = false;
    this.clearInput();
  }

  clearInput() {
    this.correct.clear();
    this.wrong.clear();
    this.wrongPitch = null;
  }

  get group() {
    return this.active ? this.groups[this.index] : null;
  }

  get remaining() {
    const held = new Set(this.correct.values());
    return [...this.group.pitches].filter((pitch) => !held.has(pitch)).sort((a, b) => a - b);
  }

  input(event) {
    if (!this.active || event.type === 'pedal') return false;
    const { type, key, pitch } = event;
    if (type === 'down') {
      if (this.group.pitches.has(pitch)) {
        this.correct.set(key, pitch);
        if (!this.wrong.size) this.wrongPitch = null;
      } else {
        this.wrong.set(key, pitch);
        this.wrongPitch = pitch;
        this.mistakes++;
      }
    } else {
      this.correct.delete(key);
      this.wrong.delete(key);
    }
    if (!this.wrong.size && !this.remaining.length) {
      this.correct.clear();
      this.wrongPitch = null;
      this.index++;
      if (this.index === this.groups.length) {
        this.active = false;
        this.complete = true;
      }
    }
    return true;
  }
}

import { noteName } from './score.js';

const shortcuts = [
  'KeyZ', 'Digit2', 'KeyX', 'Digit3', 'KeyC', 'KeyV', 'Digit5', 'KeyB', 'Digit6', 'KeyN', 'Digit7', 'KeyM',
  'KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ',
];
const blackKeys = new Set([1, 3, 6, 8, 10]);

export class ScreenKeys {
  constructor({ keys, down, up, range, performance, isBlocked }) {
    this.container = keys;
    this.octaveDown = down;
    this.octaveUp = up;
    this.range = range;
    this.performance = performance;
    this.base = 48;
    this.codes = new Map();
    this.pointers = new Map();
    this.pressed = new Map();
    this.bad = new Set();
    this.mobileLayout = document.documentElement.dataset.platform === 'mobile';
    window.addEventListener('resize', () => {
      const mobile = document.documentElement.dataset.platform === 'mobile';
      if (mobile === this.mobileLayout) return;
      this.releaseVirtualKeys();
      this.mobileLayout = mobile;
      this.draw();
    }, { passive: true });
    down.onclick = () => this.shift(-12);
    up.onclick = () => this.shift(12);
    window.addEventListener('keydown', (event) => {
      const key = shortcuts.indexOf(event.code);
      if (key === -1 || isBlocked() || event.ctrlKey || event.altKey || event.metaKey ||
          event.target.matches?.('input, select, textarea, [contenteditable]')) return;
      const pitch = this.base + key;
      if (pitch < 21 || pitch > 108) return;
      event.preventDefault();
      if (!event.repeat && !this.codes.has(event.code)) {
        this.codes.set(event.code, pitch);
        performance.down('keyboard', 0, pitch, 90);
      }
    });
    window.addEventListener('keyup', (event) => {
      if (!this.codes.has(event.code)) return;
      performance.up('keyboard', 0, this.codes.get(event.code));
      this.codes.delete(event.code);
    });
    window.addEventListener('blur', () => this.releaseVirtualKeys());
    this.draw();
  }

  releaseVirtualKeys() {
    this.performance.clear('keyboard');
    this.performance.clear('screen');
    this.codes.clear();
    this.pointers.clear();
  }

  shift(interval) {
    this.releaseVirtualKeys();
    this.base += interval;
    this.draw();
  }

  draw() {
    const fragment = document.createDocumentFragment();
    const mobile = document.documentElement.dataset.platform === 'mobile';
    let whiteBefore = 0;
    const sequence = mobile ? shortcuts.map((_, index) => index) : shortcuts.map((_, index) => shortcuts.length - 1 - index);
    sequence.forEach((index) => {
      const code = shortcuts[index];
      const pitch = this.base + index;
      const name = noteName(pitch);
      const shortcut = code.replace(/^(Key|Digit)/, '');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'key';
      button.dataset.pitch = pitch;
      button.setAttribute('aria-label', `${name}（${shortcut}）`);
      button.disabled = pitch < 21 || pitch > 108;
      button.classList.add(blackKeys.has(index % 12) ? 'black' : 'white');
      if (mobile) {
        button.style.setProperty('--white-before', whiteBefore);
        if (!blackKeys.has(index % 12)) whiteBefore++;
      }
      const label = document.createElement('strong');
      label.textContent = name;
      const cap = document.createElement('kbd');
      cap.textContent = shortcut;
      button.append(label, cap);
      button.onpointerdown = (event) => {
        if (event.button !== 0 || button.disabled) return;
        if (!mobile) event.preventDefault();
        button.setPointerCapture(event.pointerId);
        this.pointers.set(event.pointerId, pitch);
        this.performance.down('screen', 0, pitch, 90);
      };
      button.onpointerup = button.onpointercancel = button.onlostpointercapture = (event) => {
        if (!this.pointers.delete(event.pointerId)) return;
        this.performance.up('screen', 0, pitch);
      };
      button.onclick = (event) => {
        if (event.detail !== 0) return;
        this.performance.down('screen', 0, pitch, 90);
        setTimeout(() => this.performance.up('screen', 0, pitch), 140);
      };
      fragment.append(button);
    });
    this.container.dataset.orientation = mobile ? 'horizontal' : 'vertical';
    this.container.setAttribute('aria-label', mobile ? '横向触屏钢琴键盘' : '竖向钢琴卷帘琴键');
    this.container.replaceChildren(fragment);
    this.range.textContent = `${noteName(Math.max(21, this.base))}–${noteName(Math.min(108, this.base + 23))}`;
    this.octaveDown.disabled = this.base === 12;
    this.octaveUp.disabled = this.base === 96;
    this.color();
  }

  mark(event) {
    if (event.type === 'down') this.pressed.set(event.key, event.pitch);
    if (event.type === 'up') this.pressed.delete(event.key);
  }

  color(bad = this.bad) {
    this.bad = bad;
    const pressed = new Set(this.pressed.values());
    for (const button of this.container.children) {
      const pitch = Number(button.dataset.pitch);
      button.classList.toggle('pressed', pressed.has(pitch));
      button.classList.toggle('wrong', bad.has(pitch));
    }
  }
}

export class MidiInput {
  constructor(performance, select, setStatus) {
    this.performance = performance;
    this.select = select;
    this.setStatus = setStatus;
    this.pending = Promise.resolve();
    this.select.onchange = () => { void this.use(this.access.inputs.get(this.select.value)); };
  }

  async connect() {
    if (!navigator.requestMIDIAccess) throw new Error('程序无法使用 MIDI。请重新打开桌面工作台后重试。');
    if (!this.access) {
      this.access = await navigator.requestMIDIAccess({ sysex: false }).catch(() => {
        throw new Error('程序无法访问 MIDI。请检查 Windows 是否识别了电钢琴，再重新打开工作台。');
      });
      this.access.onstatechange = ({ port }) => { if (port.type === 'input') void this.refresh(); };
    }
    await this.refresh(true);
  }

  refresh(reopen = false) {
    const ports = [...this.access.inputs.values()].filter((port) => port.state === 'connected');
    this.select.replaceChildren(...ports.map((port) => new Option(port.name || 'MIDI 输入设备', port.id)));
    const chosen = ports.find((port) => port.id === this.connection?.port?.id) || ports[0];
    return this.use(chosen, reopen);
  }

  use(port, reopen = false) {
    if (port) this.select.value = port.id;
    if (!reopen && this.connection && this.connection.port === port) return this.pending;
    const connection = { port };
    this.connection = connection;
    this.pending = this.pending.then(async () => {
      if (this.connection !== connection) return;
      if (this.port) {
        this.port.onmidimessage = null;
        this.performance.clear('midi');
        await this.port.close().catch(() => {});
        this.port = null;
      }
      if (this.connection !== connection) return;
      let error;
      if (port?.state === 'connected') {
        try {
          await port.open();
          if (this.connection !== connection) {
            await port.close().catch(() => {});
            return;
          }
          this.port = port;
          port.onmidimessage = (event) => this.receive(event);
        } catch {
          error = '无法打开 MIDI 输入。请关闭占用设备的程序，然后重新检测。';
        }
      }
      if (this.connection === connection) this.setStatus(this.port, error);
    });
    return this.pending;
  }

  receive({ data, timeStamp }) {
    if (data.length < 3) return;
    const [status, number, amount] = data;
    const channel = status & 0x0f;
    const kind = status & 0xf0;
    if (kind === 0x90 && amount) this.performance.down('midi', channel, number, amount, timeStamp);
    if (kind === 0x80 || (kind === 0x90 && !amount)) this.performance.up('midi', channel, number, timeStamp);
    if (kind === 0xb0 && number === 64) this.performance.pedal('midi', channel, amount, timeStamp);
    if (kind === 0xb0 && (number === 120 || number === 123)) this.performance.clear('midi');
  }
}

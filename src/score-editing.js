import { addNote, changePitch, deleteNote, insertStaffMark, movePitch, parseScore, serializeScore, toggleArticulation } from './score.js';

const $ = (id) => document.getElementById(id);
const pitchLabels = ['1', '♯1', '2', '♯2', '3', '4', '♯4', '5', '♯5', '6', '♯6', '7'];
const blackKeys = { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 };
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const pitchCaption = (pitch) => '第 ' + (Math.floor(pitch / 12) - 1) + ' 八度 · ' + pitchLabels[pitch % 12];

export class ScoreEditing {
  constructor({ viewport, sheet, currentDocument, blocked, save, undo, audition }) {
    Object.assign(this, { viewport, sheet, currentDocument, blocked, save, undo, audition });
    this.menu = $('note-context');
    this.status = $('note-context-status');
    this.preview = $('note-drag-preview');
    this.effect = $('note-edit-effect');
    this.octave = $('context-octave');
    this.octave.replaceChildren(...Array.from({ length: 11 }, (_, index) => new Option(String(index - 1) + ' 组', index - 1)));
    this.piano = pitchLabels.map((label, index) => {
      const key = document.createElement('button');
      key.type = 'button';
      key.className = 'pitch-key ' + (blackKeys[index] ? 'black' : 'white');
      key.textContent = label;
      if (blackKeys[index]) key.style.setProperty('--boundary', blackKeys[index]);
      key.onclick = () => {
        const pitch = (Number(this.octave.value) + 1) * 12 + index;
        this.selectPitch(pitch);
        this.audition(pitch);
      };
      return key;
    });
    $('context-piano').replaceChildren(...this.piano);
    this.octave.onchange = () => this.selectPitch(Math.min(127, (Number(this.octave.value) + 1) * 12 + this.pitch % 12));
    $('close-note-context').onclick = () => this.dismiss();
    for (const action of ['add', 'change', 'delete']) $('context-' + action).onclick = () => void this.apply(this.target, action, this.pitch);
    for (const button of this.menu.querySelectorAll('[data-mark]')) {
      button.onclick = () => void this.apply(this.target, button.dataset.mark, button.dataset.choice, button.getAttribute('aria-label'));
    }
    $('add-staff-tempo').onclick = () => void this.apply(this.target, 'tempo', Number($('staff-mark-tempo').value), '速度标记');
    $('context-undo').onclick = async () => {
      const target = this.target;
      this.hideMenu();
      if (target && await this.undo()) this.feedback(target, '已返回上一步');
    };

    viewport.addEventListener('contextmenu', (event) => this.openMenu(event));
    viewport.addEventListener('pointerdown', (event) => this.beginDrag(event));
    viewport.addEventListener('click', (event) => {
      if (!this.consumeClick) return;
      this.consumeClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    viewport.addEventListener('scroll', () => this.dismiss());
    viewport.addEventListener('lostpointercapture', (event) => {
      if (event.pointerId === this.drag?.pointer) this.cancelDrag();
    });
    window.addEventListener('pointerdown', (event) => { if (!this.menu.contains(event.target)) this.hideMenu(); });
    window.addEventListener('pointermove', (event) => this.moveDrag(event));
    window.addEventListener('pointerup', (event) => this.endDrag(event));
    window.addEventListener('pointercancel', (event) => { if (event.pointerId === this.drag?.pointer) this.cancelDrag(); });
    window.addEventListener('resize', () => this.dismiss());
    window.addEventListener('blur', () => this.cancelDrag());
  }

  get interacting() {
    return Boolean(this.target || this.drag);
  }

  noteAt(event, doc) {
    const head = event.target.closest('[data-note-index]');
    if (!head) return null;
    const bar = Number(head.dataset.noteBar);
    const index = Number(head.dataset.noteIndex);
    const note = doc.parsed.bars[bar]?.symbols[index];
    return note ? { doc, bar, index, head, note } : null;
  }

  selectPitch(pitch) {
    this.pitch = pitch;
    const octave = Math.floor(pitch / 12) - 1;
    this.octave.value = octave;
    $('context-selected-pitch').textContent = '选中 ' + pitchLabels[pitch % 12];
    this.piano.forEach((button, index) => {
      button.disabled = (octave + 1) * 12 + index > 127;
      button.setAttribute('aria-pressed', index === pitch % 12);
      button.setAttribute('aria-label', '第 ' + octave + ' 八度 · ' + pitchLabels[index]);
    });
    this.status.hidden = true;
  }

  openMenu(event) {
    const doc = this.currentDocument();
    if (!doc?.parsed || this.blocked()) return;
    const target = this.noteAt(event, doc) || this.sheet.staffAt(event.clientX, event.clientY);
    if (!target) return;
    event.preventDefault();
    this.dismiss();
    const { note } = target;
    const staff = note?.staff ?? target.staff;
    const bar = doc.parsed.bars[target.bar];
    this.target = { ...target, doc, x: event.clientX, y: event.clientY };
    target.head?.classList.add('note-selected');
    clearTimeout(this.menuCloseTimer);
    this.menuAnimation?.cancel();
    $('note-context-title').textContent = note ? '编辑音符' : '插入乐谱符号';
    const where = '第 ' + bar.number + ' 小节 · ' + (staff === 1 ? '上方谱表' : '下方谱表');
    $('note-context-location').textContent = note
      ? (note.pitch === null ? '休止符' : pitchCaption(note.pitch)) + ' · ' + where
      : where + ' · 第 ' + Number((1 + target.offset * bar.meter.beatType / 4).toFixed(2)) + ' 拍';
    $('note-edit-controls').hidden = !note;
    $('staff-mark-controls').hidden = Boolean(note);
    $('context-undo').disabled = !doc.undo.length;
    this.status.hidden = true;
    if (note) {
      const rest = note.pitch === null;
      $('context-change').hidden = $('context-delete').hidden = rest;
      $('context-add').disabled = note.grace;
      $('note-articulations').hidden = rest || doc.view !== 'staff';
      $('note-context-hint').textContent = rest ? '选音后可替换休止符。' :
        (note.chain.length > 1 ? '改音或删除会作用于整条延音。' : '按下琴键可试听。添加的音符与当前音符同拍。');
      for (const button of $('note-articulations').querySelectorAll('[data-choice]')) {
        button.setAttribute('aria-pressed', Boolean(note.node.querySelector('notations ' + button.dataset.choice)));
      }
      this.selectPitch(note.pitch ?? 60);
    } else $('staff-mark-tempo').value = doc.bpm;

    this.menu.hidden = false;
    this.menu.inert = false;
    const { width, height } = this.menu.getBoundingClientRect();
    const left = event.clientX + width + 20 > window.innerWidth;
    const above = event.clientY + height + 20 > window.innerHeight;
    this.menu.style.left = Math.max(9, Math.min(window.innerWidth - width - 9, event.clientX + (left ? -width - 9 : 9))) + 'px';
    this.menu.style.top = Math.max(9, Math.min(window.innerHeight - height - 9, event.clientY + (above ? -height - 9 : 9))) + 'px';
    this.menu.style.transformOrigin = (left ? 'right ' : 'left ') + (above ? 'bottom' : 'top');
    if (!reducedMotion.matches) {
      this.menuAnimation = this.menu.animate([{ opacity: 0, transform: 'scale(.95)' }, { opacity: 1, transform: 'scale(1)' }],
        { duration: 160, easing: 'cubic-bezier(.2,.72,.32,1)' });
    }
    const focus = note ? this.piano[this.pitch % 12] : this.menu.querySelector('[data-choice="mf"]');
    focus.focus({ preventScroll: true });
  }

  hideMenu() {
    if (!this.target) return false;
    this.target.head?.classList.remove('note-selected');
    this.target = null;
    this.menu.inert = true;
    clearTimeout(this.menuCloseTimer);
    this.menuAnimation?.cancel();
    if (reducedMotion.matches) this.menu.hidden = true;
    else {
      const closing = this.menu.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.97)' }],
        { duration: 115, easing: 'ease-in', fill: 'forwards' });
      this.menuAnimation = closing;
      const finish = () => {
        if (this.menuAnimation === closing && !this.target) this.menu.hidden = true;
        closing.cancel();
      };
      this.menuCloseTimer = setTimeout(finish, 160);
      closing.finished.then(finish).catch(() => {});
    }
    return true;
  }

  dismiss() {
    const menu = this.hideMenu();
    return this.cancelDrag() || menu;
  }

  async apply(target, action, choice, label = '') {
    if (!target || target.doc !== this.currentDocument() || this.blocked()) return;
    const { doc, bar, index } = target;
    let message;
    try {
      const draft = parseScore(doc.xml, { allowEmpty: true });
      const note = draft.bars[bar].symbols[index];
      if (action === 'add') {
        addNote(draft, note, choice);
        message = '已添加 · ' + pitchCaption(choice);
      } else if (action === 'change') {
        const pitch = typeof choice === 'number' ? choice : choice.pitch;
        if (pitch === note.pitch) throw new Error('请选择不同的音高。');
        changePitch(note, choice, draft);
        message = '已改为 · ' + pitchCaption(pitch);
      } else if (action === 'delete') {
        deleteNote(note);
        message = '已删除音符';
      } else if (action === 'articulation') {
        message = (toggleArticulation(note, choice) ? '已添加' : '已移除') + label;
      } else {
        insertStaffMark(draft, target, action, choice);
        message = '已添加' + label;
      }
      this.hideMenu();
      if (await this.save(doc, serializeScore(draft.root), message) && doc === this.currentDocument()) {
        this.feedback(target, message);
        if (target.dragged && action === 'change') this.audition(choice.pitch);
      }
    } catch (error) {
      if (this.target === target) {
        this.status.textContent = error.message;
        this.status.hidden = false;
      } else this.feedback(target, error.message, true);
    }
  }

  feedback({ x, y }, message, error = false) {
    this.effectAnimation?.cancel();
    const effect = this.effect;
    effect.querySelector('span').textContent = message;
    effect.toggleAttribute('data-error', error);
    effect.style.left = Math.max(12, Math.min(window.innerWidth - 154, x)) + 'px';
    effect.style.top = Math.max(12, Math.min(window.innerHeight - 52, y)) + 'px';
    effect.hidden = false;
    clearTimeout(this.effectTimer);
    if (!reducedMotion.matches) {
      this.effectAnimation = effect.animate([
        { opacity: 0, scale: '.74' }, { opacity: 1, scale: '1', offset: .18 },
        { opacity: 1, scale: '1', offset: .7 }, { opacity: 0, scale: '1.09' },
      ], { duration: 860, easing: 'ease-out' });
    }
    this.effectTimer = setTimeout(() => { effect.hidden = true; }, reducedMotion.matches ? 1400 : 860);
  }

  beginDrag(event) {
    if (event.button !== 0 || !event.isPrimary || this.drag || this.blocked()) return;
    const doc = this.currentDocument();
    const target = doc?.parsed && this.noteAt(event, doc);
    if (!target || target.note.pitch === null) return;
    event.preventDefault();
    const rect = target.head.getBoundingClientRect();
    this.drag = {
      ...target, pointer: event.pointerId, startY: event.clientY, step: this.sheet.dragStep(target.head),
      x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2,
    };
  }

  moveDrag(event) {
    const drag = this.drag;
    if (!drag || drag.pointer !== event.pointerId) return;
    if (drag.doc !== this.currentDocument() || this.blocked() || !drag.head.isConnected) return this.cancelDrag();
    const distance = drag.startY - event.clientY;
    if (!drag.dragged && Math.abs(distance) < Math.min(5, drag.step * .75)) return;
    if (!drag.dragged) {
      drag.dragged = true;
      this.viewport.setPointerCapture(event.pointerId);
      this.viewport.classList.add('dragging-note');
      drag.head.classList.add('note-drag-source');
      this.preview.toggleAttribute('data-numbered', drag.doc.view === 'numbered');
    }
    const steps = Math.round(distance / drag.step);
    drag.pitch = movePitch(drag.note, steps);
    const location = Math.max(28, Math.min(window.innerHeight - 25, drag.y - steps * drag.step));
    drag.dropY = location;
    this.preview.style.left = drag.x + 'px';
    this.preview.style.top = location + 'px';
    $('drag-pitch-label').textContent = drag.pitch ? pitchCaption(drag.pitch.pitch) : '超出音域';
    this.preview.hidden = false;
  }

  cancelDrag() {
    const drag = this.drag;
    if (!drag) return false;
    this.drag = null;
    this.preview.hidden = true;
    drag.head.classList.remove('note-drag-source');
    this.viewport.classList.remove('dragging-note');
    if (this.viewport.hasPointerCapture(drag.pointer)) this.viewport.releasePointerCapture(drag.pointer);
    return true;
  }

  endDrag(event) {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointer) return;
    this.cancelDrag();
    if (!drag.dragged) return;
    this.consumeClick = true;
    setTimeout(() => { this.consumeClick = false; }, 0);
    if (drag.pitch && drag.pitch.pitch !== drag.note.pitch) {
      void this.apply({ ...drag, y: drag.dropY }, 'change', drag.pitch);
    }
  }
}

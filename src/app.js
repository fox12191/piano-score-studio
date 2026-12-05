import './style.css';
import './platform.js';
import { AudioEngine, Metronome } from './audio.js';
import { barStart, displayTime, ExportPanel } from './export-panel.js';
import { floatingTools } from './floating-tools.js';
import { maxProjectBytes, maxScoreBytes, projectExtension, scanFormats } from './formats.js';
import { MidiInput, ScreenKeys } from './input.js';
import { tonicName } from './jianpu.js';
import { LiveChords } from './live-chords.js';
import { installMusicImport } from './music-import.js';
import { Performance } from './performance.js';
import { practiceIndexAt } from './practice.js';
import { openDocument, projectBytes, projectData, snapshot, updateXml } from './project.js';
import { PianoRoll, trackColors } from './roll.js';
import { ScanPanel } from './scan-panel.js';
import { changePitch, deleteNote, demoScore, noteName, parseScore, performanceScore, readScoreFile, scoreHeader, serializeScore } from './score.js';
import { ScoreEditing } from './score-editing.js';
import { SheetView } from './sheet-view.js';
import { getDraft, saveDraft } from './storage.js';
import { barAt, getSource, makeProgram, maxTracks, newTrack, positionLabel, toneLabels } from './timeline.js';
import { Transport } from './transport.js';
import { installTutorial } from './tutorial.js';

const $ = (id) => document.getElementById(id);
const desktop = window.pianoDesktop;
const audio = new AudioEngine();
const metronome = new Metronome(audio);
const viewport = $('sheet-window');
const sheet = new SheetView($('sheet-surface'), viewport, $('practice-cursor'));
const tabs = [];
const panels = { tracks: '音轨', scan: '原件预览', edit: '谱面编辑', practice: '练习', chords: '实时和弦', input: 'MIDI 输入', tone: '音色' };
const liveChords = new LiveChords($('chord-panel'));
const toneButtons = [...document.querySelectorAll('[data-tone]')];
const editor = $('score-editor');
const barMenu = $('editor-bar');
const noteMenu = $('editor-note');
const pitchMenu = $('editor-pitch');
let active = null;
let panel = document.documentElement.dataset.platform === 'mobile' ? '' : 'tracks';
$('inspector').hidden = !panel;
let busy = true;
let recordingStarting = false;
let recording;
let recordingTimer;
let saveTimer;
let viewGroup;
let dragTab;
let theme = 'black';
let events = [];
let activityPosition;
let scoreFullscreen = false;
let switchingFullscreen = false;
let auditionStop;
let auditionTimer;
const restoreToolbar = floatingTools($('workspace'), $('activity'), $('activity-grip'), (position) => {
  activityPosition = position;
  persistSoon();
});

const selectedTrack = () => active?.tracks.find((track) => track.id === active.selected) || active?.tracks[0];
const playing = () => Boolean(transport.source || transport.waiting);
const locked = () => busy || recordingStarting || Boolean(player.capture);
const notice = (text) => { $('global-status').textContent = text; };
const demo = () => openDocument({ xml: demoScore(), source: '示例曲谱', title: '晨光练习曲' });

const scoreEditing = new ScoreEditing({
  viewport, sheet, currentDocument: () => active, blocked: locked, save: saveScoreEdit, undo,
  audition(pitch) {
    clearTimeout(auditionTimer);
    auditionStop?.();
    auditionStop = audio.play(pitch, 82, selectedTrack()?.tone || 'piano');
    auditionTimer = setTimeout(() => { auditionStop?.(); auditionStop = null; }, 310);
  },
});

const player = new Performance({
  play: (pitch, velocity) => audio.play(pitch, velocity, selectedTrack()?.tone || 'piano'),
  onInput(event) {
    if (!event.quiet) logInput(event);
    keys.mark(event);
    if (event.type !== 'pedal') liveChords.update(keys.pressed.values());
    if (active?.practice.input(event)) {
      if (active.practice.group) active.beat = active.parsed.bars[active.practice.group.bar].start + active.practice.group.offset;
      updatePractice();
      updatePosition();
      persistSoon();
    } else keys.color();
  },
});
const keys = new ScreenKeys({
  keys: $('keyboard'), down: $('octave-down'), up: $('octave-up'), range: $('octave-range'),
  performance: player, isBlocked: () => scoreEditing.interacting || Boolean(document.querySelector('dialog[open]')),
});
const roll = new PianoRoll(seek, () => keys.base);
const midi = new MidiInput(player, $('midi-devices'), (device, error) => {
  $('device-status').textContent = error || (device ? '已连接 · ' + (device.name || 'MIDI 输入设备') : '未找到设备。请检查数据线和钢琴电源。');
  $('device-dot').classList.toggle('connected', Boolean(device));
  $('device-field').hidden = !$('midi-devices').options.length;
  $('midi-signal').textContent = device ? '端口已打开，等待琴键或踏板数据。' : '';
});
const transport = new Transport(audio, (program, seconds) => {
  if (!active) return;
  active.beat = program.clock.beats(program.origin + seconds);
  updatePosition(true, seconds);
}, () => {
  refresh();
  persistSoon();
});
const exportPanel = new ExportPanel({
  document: () => active, result: notice, stop: stopPlayback,
  play: async (program, buffer) => {
    if (active.practice.active) active.practice.active = false;
    updatePractice();
    await transport.play(program, { buffer });
    refresh();
  },
});
const scans = new ScanPanel({
  document: () => active, task, message: tabNotice, retrySource: restoreScan,
  async merge(doc, xml, history) {
    if (doc.manualTempo) xml = scoreHeader(xml, doc.title, doc.manualTempo);
    updateXml(doc, xml, { history, review: true });
    if (!history) doc.dirty = false;
    doc.bpm = Math.max(40, Math.min(240, Math.round(getSource(doc, 'score').clock.at(0).bpm)));
    await drawScore(doc);
  },
});

function logInput({ source, type, pitch, velocity, value }) {
  if (source === 'midi') $('midi-signal').textContent = '已收到 MIDI 演奏信号。';
  const names = { midi: 'MIDI', keyboard: '键盘', screen: '屏幕琴键' };
  const action = type === 'down' ? '按键 ' + noteName(pitch) + ' · 力度 ' + velocity :
    type === 'up' ? '松键 ' + noteName(pitch) : '延音踏板' + (value >= 64 ? '踩下' : '松开') + ' · ' + value;
  events = [names[source] + ' · ' + action, ...events].slice(0, 10);
  $('input-events').replaceChildren(...events.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
}

function tabNotice(doc, text, error = false) {
  if (!doc) return notice(text);
  doc.notice = { text, error };
  if (doc !== active) return;
  const banner = $('score-notice');
  banner.textContent = text;
  banner.hidden = !text;
  banner.classList.toggle('error', error);
}

async function persist() {
  clearTimeout(saveTimer);
  const saved = tabs.filter((tab) => tab.xml).map(snapshot);
  try {
    await saveDraft('workbench-v3', {
      tabs: saved, active: active?.id, theme, dock: !$('dock').hidden, activityPosition,
      height: $('dock').style.getPropertyValue('--dock-height'),
    });
  } catch {
    notice('无法保存本地草稿。请通过「文件 → 保存工程」保留修改。');
  }
}

function persistSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void persist(), 220);
}

async function task(work) {
  if (locked()) return false;
  busy = true;
  refresh();
  try {
    await work();
    return true;
  } catch (error) {
    tabNotice(active, error.message || '操作失败。', true);
    return false;
  } finally {
    busy = false;
    refresh();
    persistSoon();
  }
}

function refresh() {
  const lock = locked();
  const ready = Boolean(active?.parsed);
  const notes = ready && active.parsed.entries.length > 0;
  for (const id of ['choose-score', 'choose-music', 'new-tab', 'empty-open', 'load-demo']) $(id).disabled = lock;
  for (const id of ['show-staff', 'show-numbered', 'sheet-layout', 'jump-bar', 'zoom-out', 'zoom-in', 'zoom-reset', 'open-export', 'export-format']) $(id).disabled = lock || !ready;
  $('score-fullscreen').disabled = switchingFullscreen || (!scoreFullscreen && (lock || !ready));
  $('open-editor').disabled = $('edit-from-panel').disabled = lock || !notes;
  $('toggle-practice').disabled = lock || !active?.parsed?.groups.length || active.review;
  $('practice-shortcut').disabled = $('toggle-practice').disabled;
  $('approve-scan').disabled = lock || !ready;
  $('scan-metadata').disabled = lock || !ready;
  $('toggle-record').disabled = busy || recordingStarting || !ready;
  $('play-audio').disabled = lock || !ready;
  $('stop-audio').disabled = !ready || Boolean(player.capture);
  ['tempo', 'meter', 'transport-source', 'count-in', 'metronome-enabled'].forEach((id) => { $(id).disabled = lock || !ready; });
  $('add-track').disabled = lock || !ready || active.tracks.length >= maxTracks;
  $('generate-score').disabled = lock || !active?.tracks.some((track) => track.notes.length);
  $('change-pitch').disabled = $('delete-note').disabled = lock || noteMenu.value === '';
  toneButtons.forEach((button) => { button.disabled = lock || !ready; });
  $('play-audio').querySelector('use').setAttribute('href', playing() ? '#i-pause' : '#i-play');
  $('play-audio').lastElementChild.textContent = transport.waiting ? '准备中' : transport.source ? '暂停' : '回放';
  const allowed = {
    new: !lock, open: !lock, music: !lock, recent: !lock, demo: !lock,
    save: !lock && ready, 'save-as': !lock && ready, export: !lock && ready,
    close: !lock && Boolean(active), undo: !lock && active?.undo.length,
    redo: !lock && active?.redo.length, edit: !lock && notes, metadata: !lock && ready, transcribe: !$('generate-score').disabled,
    staff: !lock && ready, numbered: !lock && ready, 'zoom-in': !lock && ready,
    'zoom-out': !lock && ready, 'zoom-reset': !lock && ready, fullscreen: !$('score-fullscreen').disabled, dock: true, inspector: true, chords: true,
  };
  for (const button of document.querySelectorAll('[data-action]')) button.disabled = !allowed[button.dataset.action];
  for (const button of document.querySelectorAll('.tab button')) button.disabled = lock;
  for (const input of $('track-list').querySelectorAll('button, select')) input.disabled = lock || input.dataset.boundary === 'true';
  $('scan-retry').disabled ||= lock;
  if (!lock && panel === 'scan') scans.refresh(false);
}

function icon(id) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('class', 'icon');
  const use = document.createElementNS(node.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + id);
  node.append(use);
  return node;
}

function button(label, run, title = '') {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  if (title) {
    node.title = title;
    node.setAttribute('aria-label', title);
  }
  node.onclick = run;
  return node;
}

function drawTabs() {
  const target = $('tabs');
  target.replaceChildren();
  for (const doc of tabs) {
    const tab = document.createElement('div');
    tab.className = 'tab' + (doc === active ? ' active' : '');
    tab.draggable = true;
    tab.dataset.id = doc.id;
    const name = button('', () => void task(() => activate(doc)));
    name.className = 'tab-title';
    name.setAttribute('role', 'tab');
    name.setAttribute('aria-selected', doc === active);
    name.title = doc.path || doc.title;
    const title = document.createElement('span');
    title.textContent = doc.title;
    name.append(icon('file'), title);
    if (doc.dirty || doc.notice?.error) {
      const mark = document.createElement('span');
      mark.className = 'tab-dot' + (doc.notice?.error ? ' failed' : '');
      mark.textContent = '●';
      mark.title = doc.notice?.error ? '需要处理' : '未保存';
      name.append(mark);
    }
    const close = button('', () => void task(() => closeDocument(doc)), '关闭 ' + doc.title);
    close.className = 'icon-button tab-close';
    close.append(icon('close'));
    tab.append(name, close);
    tab.ondragstart = (event) => {
      if (locked()) return event.preventDefault();
      dragTab = doc;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-piano-tab', doc.id);
    };
    tab.ondragover = (event) => {
      if (!dragTab || dragTab === doc) return;
      event.preventDefault();
      tab.classList.add('target');
    };
    tab.ondragleave = () => tab.classList.remove('target');
    tab.ondragend = () => { dragTab = null; tab.classList.remove('target'); };
    tab.ondrop = (event) => {
      if (!dragTab || dragTab === doc) return;
      event.preventDefault();
      const from = tabs.indexOf(dragTab);
      const to = tabs.indexOf(doc);
      tabs.splice(from, 1);
      tabs.splice(to, 0, dragTab);
      dragTab = null;
      drawTabs();
      refresh();
      persistSoon();
    };
    target.append(tab);
  }
}

function switchPanel(name, force = false) {
  panel = name === panel && !force ? '' : name;
  $('inspector').hidden = !panel;
  $('inspector-title').textContent = panels[panel] || '';
  for (const section of document.querySelectorAll('[data-panel]')) section.hidden = section.dataset.panel !== panel;
  for (const item of document.querySelectorAll('[data-tool]')) item.setAttribute('aria-pressed', item.dataset.tool === panel);
  if (panel === 'scan') scans.refresh();
  if (panel === 'chords') liveChords.update(keys.pressed.values());
}

function drawTracks() {
  const list = $('track-list');
  list.replaceChildren();
  if (!active) return;
  active.tracks.forEach((track, index) => {
    const card = document.createElement('div');
    card.className = 'track' + (track.id === active.selected ? ' selected' : '');
    card.style.setProperty('--track-color', trackColors[index % trackColors.length]);
    const top = document.createElement('div');
    top.className = 'track-top';
    const select = button('', () => trackChange(() => { active.selected = track.id; }, false));
    select.className = 'track-select';
    select.setAttribute('aria-pressed', track.id === active.selected);
    const dot = document.createElement('span');
    dot.className = 'status-dot';
    const title = document.createElement('span');
    title.textContent = track.name;
    select.append(dot, title);
    const count = document.createElement('span');
    count.className = 'track-count';
    count.textContent = track.notes.length + ' 音';
    top.append(select, count);
    const controls = document.createElement('div');
    controls.className = 'track-controls';
    const tone = document.createElement('select');
    tone.setAttribute('aria-label', track.name + ' 音色');
    tone.replaceChildren(...Object.entries(toneLabels).map(([key, title]) => new Option(title, key)));
    tone.value = track.tone;
    tone.onchange = () => trackChange(() => { track.tone = tone.value; });
    const mute = button('M', () => trackChange(() => { track.muted = !track.muted; }), track.name + ' 静音');
    mute.setAttribute('aria-pressed', track.muted);
    const solo = button('S', () => trackChange(() => { track.solo = !track.solo; }), track.name + ' 独奏');
    solo.setAttribute('aria-pressed', track.solo);
    const rename = button('✎', () => renameTrack(track), track.name + ' 重命名');
    const up = button('↑', () => moveTrack(index, -1), track.name + ' 上移');
    const down = button('↓', () => moveTrack(index, 1), track.name + ' 下移');
    up.dataset.boundary = String(index === 0);
    down.dataset.boundary = String(index === active.tracks.length - 1);
    controls.append(tone, mute, solo, rename, up, down);
    card.append(top, controls);
    list.append(card);
  });
  const track = selectedTrack();
  $('tone-track').textContent = '当前音轨 · ' + track.name;
  for (const item of toneButtons) item.setAttribute('aria-pressed', item.dataset.tone === track.tone);
}

function renameTrack(track) {
  if (locked()) return;
  const edit = document.createElement('input');
  edit.value = track.name;
  edit.maxLength = 80;
  edit.setAttribute('aria-label', '音轨名称');
  const label = [...$('track-list').querySelectorAll('.track-select')][active.tracks.indexOf(track)];
  label.replaceWith(edit);
  edit.focus();
  edit.select();
  edit.onkeydown = (event) => {
    if (event.key === 'Escape') {
      edit.onblur = null;
      drawTracks();
      refresh();
    }
    if (event.key === 'Enter') edit.blur();
  };
  edit.onblur = () => trackChange(() => { track.name = edit.value.trim() || track.name; });
}

function moveTrack(from, direction) {
  const to = from + direction;
  if (to < 0 || to >= active.tracks.length) return;
  trackChange(() => active.tracks.splice(to, 0, active.tracks.splice(from, 1)[0]));
}

function trackChange(change, dirty = true) {
  if (locked() || !active?.parsed) return;
  stopPlayback();
  change();
  if (dirty) active.dirty = true;
  drawTabs();
  drawTracks();
  roll.draw(active);
  refresh();
  persistSoon();
}

function updatePractice(follow = true) {
  const practice = active?.practice;
  const group = practice?.group;
  const wrong = Boolean(practice?.wrongPitch !== null && practice?.wrongPitch !== undefined);
  const complete = Boolean(practice?.complete);
  const show = Boolean(group || complete);
  const heading = $('practice-heading');
  const feedback = $('practice-feedback');
  const action = $('toggle-practice');
  $('practice-indicator').classList.toggle('wrong', wrong);
  $('practice-indicator').classList.toggle('complete', complete);
  $('practice-progress').hidden = !show;
  if (show) $('practice-progress').textContent = practice.index + ' / ' + practice.groups.length;
  action.querySelector('use').setAttribute('href', group ? '#i-stop' : '#i-play');
  action.lastElementChild.textContent = group ? '结束练习' : complete ? '再练一遍' : '开始练习';
  if (group) {
    heading.textContent = '第 ' + group.measureNumber + ' 小节 · ' + (group.pitches.size > 1 ? '和弦' : '单音');
    const expected = practice.remaining.map(noteName).join(' + ');
    feedback.textContent = wrong ? '错音 ' + noteName(practice.wrongPitch) + (practice.wrong.size ? '，请先松开。' : '，仍停在这里。') +
      (expected ? ' 待弹 ' + expected + '。' : '') : '待弹 ' + expected + (group.pitches.size > 1 ? ' · 请同时按住这一组音' : '') + '。';
    sheet.highlight(group, wrong, follow);
  } else if (complete) {
    heading.textContent = '练习完成';
    feedback.textContent = '已到曲末，错按 ' + practice.mistakes + ' 次。';
    sheet.highlight(null);
  } else {
    heading.textContent = '弹对才前进';
    const bar = active?.beat > 0 && barAt(active.parsed, active.beat);
    feedback.textContent = active?.review ? '校对原件后即可开始练习。' :
      !active?.parsed?.groups.length ? '选中有音符的乐谱后开始练习。' :
      bar ? '已定位第 ' + bar.number + ' 小节，可从这里开始练习。' : '左键点谱面选择起点，然后开始练习。';
    viewGroup = undefined;
    sheet.highlight(null);
  }
  keys.color(new Set(practice?.wrong.values()));
}

function updatePosition(follow = false, seconds) {
  if (!active?.parsed) return;
  const doc = active;
  const beat = doc.beat;
  const bar = barAt(doc.parsed, beat);
  const time = seconds ?? getSource(doc, doc.transport).clock.seconds(beat);
  $('transport-position').textContent = positionLabel(doc.parsed, beat, doc.beats) + ' · ' + displayTime(time);
  if (document.activeElement !== $('jump-bar') && bar) $('jump-bar').value = bar.index + 1;
  roll.position(beat, follow);
  if (doc.practice.active || !bar) return;
  const group = doc.parsed.groups.findLast((item) => item.bar === bar.index && item.offset <= beat - bar.start + .001);
  if (group !== viewGroup) {
    viewGroup = group;
    sheet.highlight(group, false, follow);
    if (follow && !group) sheet.reveal(bar.index);
  }
}

async function drawScore(doc, reveal = false) {
  if (doc !== active) return;
  scoreEditing.dismiss();
  $('score-title').textContent = doc?.title || '琴谱工作台';
  $('score-source').textContent = doc?.source || '工作台';
  $('score-stats').textContent = doc?.parsed ? doc.parsed.barCount + ' 小节 · ' + (doc.parsed.staffCount === 2 ? '双谱表' : '单谱表') : '';
  $('sheet-surface').hidden = !doc?.parsed;
  $('score-empty').hidden = Boolean(doc?.parsed);
  $('empty-title').textContent = doc ? '正在打开或等待处理' : '打开或新建乐谱';
  $('empty-description').textContent = doc?.filename || '也可以将 MusicXML、PDF 或谱图拖到这里。';
  $('scan-review').hidden = !doc?.review || !doc.parsed;
  $('scan-review-text').textContent = doc?.scan?.pages.some((item) => item.status !== 'ok') ?
    '有页面尚待识别。可以先校对已显示的部分。' : doc?.review && !doc.parsed?.bars.some((bar) => bar.tempos.length) ?
      '请校对音符。原件速度未读取，可在「曲名与速度」输入。' : '请打开原件预览，对照校对识别结果。';
  $('numbered-warnings').hidden = true;
  if (doc?.notice) tabNotice(doc, doc.notice.text, doc.notice.error);
  else {
    $('score-notice').hidden = true;
    $('score-notice').textContent = '';
  }
  if (doc?.parsed) {
    const numbered = doc.view === 'numbered';
    $('show-staff').setAttribute('aria-pressed', !numbered);
    $('show-numbered').setAttribute('aria-pressed', numbered);
    $('sheet-layout').value = doc.layout;
    $('jump-bar').max = doc.parsed.barCount;
    $('zoom-reset').textContent = Math.round(doc.zoom * 100) + '%';
    try {
      if (numbered) {
        sheet.showNumbered(doc);
        const warnings = doc.parsed.bars.filter((bar) => bar.warnings.size).map((bar) => bar.number);
        if (warnings.length) {
          $('numbered-warnings').textContent = '简谱中的 * 表示这些小节有连音组、装饰音或其他记号。请对照五线谱。第 ' +
            warnings.slice(0, 20).join('、') + (warnings.length > 20 ? '…' : '') + ' 小节';
          $('numbered-warnings').hidden = false;
        }
      } else await sheet.render(doc);
    } catch (error) {
      sheet.clear();
      $('sheet-surface').hidden = true;
      $('score-empty').hidden = false;
      $('empty-title').textContent = '谱面未能排版';
      doc.diagnostics = error.stack;
      tabNotice(doc, (doc.filename || doc.title) + ' · 谱面渲染：' + error.message, true);
      if (doc.filename) switchPanel('scan', true);
    }
    if (reveal) {
      const location = barAt(doc.parsed, doc.beat);
      if (location?.index) sheet.reveal(location.index);
      else $('sheet-window').scrollTop = 0;
    } else $('sheet-window').scrollTop = doc.scrollTop || 0;
  } else sheet.clear();
  viewGroup = undefined;
  $('tempo').value = doc?.bpm || 84;
  $('meter').value = doc?.beats || 4;
  $('transport-source').value = doc?.transport || 'score';
  const recorded = doc?.tracks.reduce((sum, track) => sum + track.notes.length, 0) || 0;
  $('record-description').textContent = recorded ? '已保存 ' + recorded + ' 个原始音符' : '就绪';
  drawTabs();
  drawTracks();
  roll.draw(doc);
  updatePractice(false);
  updatePosition();
  if (panel === 'scan') scans.refresh();
  refresh();
}

async function activate(doc) {
  if (active && active !== doc) {
    active.scrollTop = $('sheet-window').scrollTop;
    active.practice.clearInput();
  }
  stopPlayback();
  active = doc;
  if (doc?.scan || doc?.original || doc?.notice?.error) switchPanel('scan', true);
  else if (panel === 'scan') switchPanel('tracks', true);
  await drawScore(doc);
  $('tabs').querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function addDocument(doc) {
  if (tabs.length >= 20) throw new Error('已打开 20 个标签。请先关闭一些乐谱。');
  tabs.push(doc);
  await activate(doc);
}

async function closeDocument(doc) {
  if (doc.dirty) {
    const choice = await desktop.confirmClose(doc.title);
    if (choice.error) throw new Error(choice.error);
    if (choice.action === 'cancel') return;
    if (choice.action === 'save' && !await saveDocument(doc)) return;
  }
  doc.scan?.dispose?.();
  const at = tabs.indexOf(doc);
  tabs.splice(at, 1);
  if (doc === active) await activate(tabs[Math.min(at, tabs.length - 1)] || null);
  else drawTabs();
  await persist();
}

async function saveDocument(doc, as = false) {
  if (!doc?.parsed) return false;
  const saved = await desktop.saveFile('project', doc.title, projectBytes(doc), as ? null : doc.projectPath);
  if (saved.error) throw new Error(saved.error);
  if (!saved.path) return false;
  doc.projectPath = saved.path;
  doc.dirty = false;
  drawTabs();
  notice('已保存 ' + saved.filename);
  await persist();
  return true;
}

const extension = (name) => name.split('.').at(-1).toLowerCase();
const fileTitle = (name) => name.replace(/\.[^.]+$/, '');

async function importFiles(result) {
  if (result.error) throw new Error(result.error);
  for (const item of result.files || []) {
    const { filename, path, bytes } = item;
    const exists = path && tabs.find((doc) => doc.path === path || doc.projectPath === path);
    if (exists) {
      await activate(exists);
      if (exists.notice?.error && exists.original?.path) await restoreScan(exists);
      continue;
    }
    const ext = extension(filename);
    const isScan = scanFormats.includes(ext);
    const doc = openDocument({ title: fileTitle(filename), filename, path, source: ext.toUpperCase() + (isScan ? ' 识别' : '') });
    if (isScan) doc.original = { filename, path };
    await addDocument(doc);
    let stage = '读取文件';
    try {
      if (item.error) throw Object.assign(new Error(item.error), { stage: item.stage });
      const file = bytes instanceof File ? bytes : new File([bytes], filename);
      if (!file.size || file.size > (ext === projectExtension ? maxProjectBytes : maxScoreBytes)) {
        throw new Error('文件为空或超过大小限制。');
      }
      if (isScan) {
        switchPanel('scan', true);
        tabNotice(doc, filename + ' · 正在准备原件预览…');
        stage = '预处理图像';
        await scans.load(doc, file);
        await scans.recognize(doc, doc.scan.pages);
      } else if (ext === projectExtension) {
        stage = '读取琴谱工程';
        const data = await projectData(file);
        const restored = openDocument({ ...data, id: doc.id, projectPath: path, filename: data.filename || filename });
        tabs[tabs.indexOf(doc)] = restored;
        await activate(restored);
      } else {
        stage = 'MusicXML 解析';
        const { xml } = await readScoreFile(file);
        const parsed = parseScore(xml);
        doc.title = parsed.title === '未命名乐谱' ? fileTitle(filename) : parsed.title;
        updateXml(doc, xml, { history: false });
        doc.dirty = false;
        doc.bpm = Math.max(40, Math.min(240, Math.round(getSource(doc, 'score').clock.at(0).bpm)));
        const meter = doc.parsed.bars[0].meter.beats;
        if ([2, 3, 4].includes(meter)) doc.beats = meter;
        await drawScore(doc);
      }
    } catch (error) {
      doc.diagnostics = error.detail || error.stack;
      tabNotice(doc, filename + ' · ' + (error.stage || stage) + '：' + error.message, true);
      switchPanel('scan', true);
    }
    drawTabs();
  }
  await persist();
}

async function restoreScan(doc) {
  if (doc.scan) return;
  const path = doc.original?.path || doc.path;
  if (!path) return;
  const result = await desktop.openRecent(path);
  const source = result.files?.[0];
  if (!source?.bytes) {
    tabNotice(doc, (doc.filename || doc.title) + ' · 读取文件：' + (result.error || source?.error || '找不到原件，请重新打开。'), true);
    scans.refresh();
    return;
  }
  const file = new File([source.bytes], source.filename);
  if (scanFormats.includes(extension(source.filename))) {
    await scans.load(doc, file, doc.original?.pages);
    if (!doc.parsed) await scans.recognize(doc, doc.scan.pages);
  } else if (extension(source.filename) === projectExtension) {
    const data = await projectData(file);
    const restored = openDocument({ ...data, id: doc.id, projectPath: path, filename: data.filename || source.filename });
    tabs[tabs.indexOf(doc)] = restored;
    await activate(restored);
  } else {
    const { xml } = await readScoreFile(file);
    updateXml(doc, xml, { history: false });
    if (doc.parsed.title !== '未命名乐谱') doc.title = doc.parsed.title;
    doc.dirty = false;
    tabNotice(doc, '');
    await drawScore(doc);
  }
}

function chooseFiles() {
  return task(async () => importFiles(await desktop.openScore()));
}

const showMusicImport = installMusicImport({
  openMusic: () => desktop.openMusic(),
  analyseSong: desktop.analyseSong, cancelSong: desktop.cancelSong, onSongProgress: desktop.onSongProgress,
  async accept(drafts) {
    if (tabs.length > 18) throw new Error('请留出两个乐谱标签位置后再生成。');
    if (!await task(async () => {
      const scores = drafts.map((draft) => openDocument({ ...draft, dirty: true }));
      tabs.push(...scores);
      await activate(scores[0]);
      notice('音乐转谱完成，已打开入门和进阶五线谱。');
    })) throw new Error('乐谱无法打开。请查看工作台提示。');
  },
});

function chooseMusic() {
  if (locked()) return;
  if (tabs.length > 18) return notice('请先关闭一些乐谱，留出两个标签位置。');
  showMusicImport();
}

async function showRecent() {
  const result = await desktop.recent();
  if (result.error) return notice(result.error);
  const list = $('recent-list');
  list.replaceChildren();
  for (const path of result.files) {
    let label = path.split(/[\\/]/).at(-1);
    try { label = decodeURIComponent(label); } catch {}
    const item = button(label, () => {
      $('recent-dialog').close();
      void task(async () => importFiles(await desktop.openRecent(path)));
    });
    item.title = path;
    list.append(item);
  }
  if (!result.files.length) list.textContent = '暂无最近打开的文件。';
  $('recent-dialog').showModal();
}

function seek(beat, fromScore = false) {
  if (locked() || !active?.parsed) return;
  stopPlayback();
  active.beat = Math.max(0, beat);
  const practice = active.practice;
  if (practice.active || fromScore) {
    const index = practiceIndexAt(active.parsed, active.beat);
    if (index >= 0) {
      practice.move(index);
      const target = practice.groups[index];
      active.beat = barStart(active, target.bar) + target.offset;
    }
  } else if (practice.complete) practice.complete = false;
  const bar = barAt(active.parsed, active.beat);
  if (bar && !practice.active && !fromScore) sheet.reveal(bar.index);
  updatePractice(fromScore || practice.active);
  updatePosition();
  persistSoon();
}

function stopPlayback() {
  transport.stop();
  refresh();
}

async function playDocument() {
  if (locked() || !active?.parsed) return;
  if (playing()) {
    stopPlayback();
    persistSoon();
    return;
  }
  try {
    const doc = active;
    const source = doc.transport;
    const loop = $('loop-enabled').checked;
    const a = Number($('loop-from').value);
    const b = Number($('loop-to').value);
    if (loop && (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a)) throw new Error('请填写有效的循环小节。');
    const program = makeProgram(doc, source, loop ? { from: barStart(doc, a - 1), to: barStart(doc, b) } : {});
    if (!program.notes.length || !program.duration) throw new Error('当前范围没有可播放的音符。');
    doc.practice.active = false;
    updatePractice();
    const position = doc.beat >= program.to || doc.beat < program.from ? program.from : doc.beat;
    doc.beat = position;
    const pending = transport.play(program, { offset: program.clock.seconds(position) - program.origin, loop });
    refresh();
    await pending;
  } catch (error) {
    notice(error.message);
  } finally {
    refresh();
  }
}

function showRecording() {
  if (!recording) return;
  const until = (recording.zero - performance.now()) / 1000;
  $('record-description').textContent = until > 0 ? '预备 · ' + until.toFixed(1) + ' 秒' :
    displayTime(player.elapsed / 1000) + ' · 正在录制 ' + player.count + ' 个音';
  if (until <= 0) {
    recording.doc.beat = recording.beat + player.elapsed / 1000 * recording.doc.bpm / 60;
    updatePosition();
  }
  if (player.full) void finishRecording();
}

async function startRecording() {
  if (locked() || !active?.parsed) return;
  const bpm = Number($('tempo').value);
  if (!Number.isInteger(bpm) || bpm < 40 || bpm > 240) return notice('录制速度应在 40–240 BPM 之间。');
  recordingStarting = true;
  refresh();
  try {
    await audio.enable();
    stopPlayback();
    const beats = Number($('meter').value);
    if (active.source === '示例曲谱' && active.tracks.every((track) => !track.notes.length) && tabs.length < 20) {
      const title = '我的演奏';
      const tone = selectedTrack().tone;
      const doc = openDocument({ xml: performanceScore([], { bpm, beats, title }), title, bpm, beats, autoScore: true, dirty: true });
      doc.tracks[0].tone = tone;
      await addDocument(doc);
    }
    const doc = active;
    doc.practice.active = false;
    updatePractice();
    doc.bpm = bpm;
    doc.beats = beats;
    const preCount = $('count-in').checked ? doc.beats * 60000 / bpm : 0;
    const tick = $('metronome-enabled').checked;
    let zero = performance.now() + 80;
    if (tick || preCount) {
      zero = metronome.start(bpm, doc.beats, () => {
        if (!tick && recording && performance.now() + 15 >= recording.zero) metronome.stop();
      });
    }
    zero += preCount;
    recording = { doc, track: selectedTrack(), beat: doc.beat, zero };
    player.start(zero);
    $('toggle-record').classList.add('recording');
    $('toggle-record').lastElementChild.textContent = '停止录制';
    recordingTimer = setInterval(showRecording, 100);
    showRecording();
  } catch (error) {
    notice('无法开始录制。' + error.message);
  } finally {
    recordingStarting = false;
    refresh();
  }
}

async function finishRecording() {
  if (!recording || !player.capture) return;
  const { doc, track, beat } = recording;
  clearInterval(recordingTimer);
  metronome.stop();
  const take = player.stop(performance.now());
  recording = null;
  $('toggle-record').classList.remove('recording');
  $('toggle-record').lastElementChild.textContent = '开始录制';
  doc.beat = beat;
  if (!take.notes.length) {
    $('record-description').textContent = '没有录到音符。';
    updatePosition();
    refresh();
    return;
  }
  const offset = beat * 60 / doc.bpm;
  track.notes.push(...take.notes.map((note) => ({ ...note, start: note.start + offset, end: note.end + offset, soundEnd: note.soundEnd + offset })));
  track.pedal.push(...take.pedal.map(({ time, value }) => ({ time: time + offset, value })));
  track.notes.sort((a, b) => a.start - b.start);
  track.pedal.sort((a, b) => a.time - b.time);
  doc.lastRecorded = track.id;
  doc.transport = 'mix';
  doc.dirty = true;
  await task(async () => {
    if (doc.autoScore && !doc.parsed.entries.length) {
      transcribe(doc, track.notes);
      doc.autoScore = false;
    }
    await drawScore(doc);
    await persist();
  });
}

function transcribe(doc, notes) {
  const key = doc.parsed.bars[0].key;
  updateXml(doc, performanceScore(notes, { bpm: doc.bpm, beats: doc.beats, title: doc.title, ...key }),
    { review: false, source: '录制谱稿' });
}

function generateScore() {
  return task(async () => {
    const doc = active;
    const notes = doc.tracks.filter((track) => !track.muted).flatMap((track) => track.notes);
    if (!notes.length) throw new Error('请先录制一条未静音的音轨。');
    transcribe(doc, notes);
    await drawScore(doc, true);
  });
}

function setView(view) {
  if (!active?.parsed || active.view === view) return;
  return task(async () => {
    active.view = view;
    await drawScore(active, true);
  });
}

function zoomBy(delta) {
  if (!active?.parsed) return;
  return task(async () => {
    active.zoom = delta ? Math.min(1.8, Math.max(.6, Math.round((active.zoom + delta) * 10) / 10)) : 1;
    await drawScore(active, true);
  });
}

function openEditor() {
  if (!active?.parsed?.entries.length || locked()) return;
  const bar = active.practice.group?.bar ?? barAt(active.parsed, active.beat)?.index ?? 0;
  fillEditor(bar);
  $('editor-status').textContent = '';
  editor.showModal();
}

function fillEditor(bar, keep) {
  const bars = new Map(active.parsed.entries.map((entry) => [entry.bar, entry.measureNumber]));
  barMenu.replaceChildren(...Array.from(bars, ([index, number]) => new Option('第 ' + number + ' 小节', index)));
  if (bars.has(Number(bar))) barMenu.value = bar;
  fillNotes(keep);
}

function fillNotes(keep) {
  const doc = active;
  const options = doc.parsed.entries.flatMap((entry, index) => entry.bar !== Number(barMenu.value) ? [] : [
    new Option(noteName(entry.pitch) + ' · ' + (entry.staff === 1 ? '高音' : '低音') + ' · 第 ' + Number((entry.offset + 1).toFixed(3)) + ' 拍', index),
  ]);
  noteMenu.replaceChildren(...options);
  if (options.some((option) => option.value === keep)) noteMenu.value = keep;
  pickNote();
}

function pickNote() {
  const entry = noteMenu.value === '' ? null : active?.parsed.entries[Number(noteMenu.value)];
  pitchMenu.disabled = !entry;
  if (entry) pitchMenu.value = entry.pitch;
  refresh();
}

function editNote(remove) {
  if (noteMenu.value === '') return;
  const index = noteMenu.value;
  const bar = barMenu.value;
  const pitch = Number(pitchMenu.value);
  void task(async () => {
    const draft = parseScore(active.xml, { allowEmpty: true });
    const entry = draft.entries[Number(index)];
    if (remove) deleteNote(entry);
    else changePitch(entry, pitch, draft);
    updateXml(active, serializeScore(draft.root));
    await drawScore(active, true);
    fillEditor(bar, remove ? undefined : index);
    $('editor-status').textContent = remove ? '已删除音符。' : '已修改为 ' + noteName(pitch) + '。';
  });
}

function saveScoreEdit(doc, xml, message) {
  if (doc !== active) return false;
  return task(async () => {
    stopPlayback();
    doc.scrollTop = viewport.scrollTop;
    updateXml(doc, xml);
    await drawScore(doc);
    notice(message);
  });
}

function undo(redo = false) {
  return task(async () => {
    const doc = active;
    const before = (redo ? doc?.redo : doc?.undo)?.pop();
    if (!before) return;
    (redo ? doc.undo : doc.redo).push({ xml: doc.xml, review: doc.review, source: doc.source, title: doc.title, manualTempo: doc.manualTempo, bpm: doc.bpm });
    updateXml(doc, before.xml, { ...before, history: false });
    doc.title = before.title;
    doc.manualTempo = before.manualTempo;
    doc.bpm = before.bpm;
    await drawScore(doc, true);
  });
}

function openMetadata() {
  if (!active?.parsed || locked()) return;
  $('metadata-title').value = active.title;
  $('metadata-bpm').value = Math.round(getSource(active, 'score').clock.at(0).bpm);
  $('metadata-hint').textContent = active.review ? '请按原件填写曲名和谱面标注的速度。' : '开头速度用于谱面显示和回放。';
  $('metadata-dialog').showModal();
}

$('metadata-form').onsubmit = (event) => {
  event.preventDefault();
  const title = $('metadata-title').value.trim() || active.title;
  const bpm = Number($('metadata-bpm').value);
  $('metadata-dialog').close();
  void task(async () => {
    updateXml(active, scoreHeader(active.xml, title, bpm));
    active.title = title;
    active.manualTempo = bpm;
    active.bpm = Math.max(40, Math.min(240, bpm));
    await drawScore(active, true);
  });
};

function toggleDock() {
  $('dock').hidden = !$('dock').hidden;
  $('dock-resizer').hidden = $('dock').hidden;
  persistSoon();
}

function showFullscreen(enabled) {
  const changed = scoreFullscreen !== enabled;
  scoreFullscreen = enabled;
  const button = $('score-fullscreen');
  const label = enabled ? '退出全屏' : '谱面全屏';
  document.documentElement.toggleAttribute('data-score-fullscreen', enabled);
  button.setAttribute('aria-label', label);
  button.title = enabled ? '退出全屏（F11 或 Esc）' : '谱面全屏（F11）';
  button.querySelector('use').setAttribute('href', enabled ? '#i-exit-fullscreen' : '#i-fullscreen');
  $('fullscreen-label').hidden = !enabled;
  if (changed) sheet.reflow(true);
}

async function toggleFullscreen() {
  if ($('score-fullscreen').disabled) return;
  scoreEditing.dismiss();
  switchingFullscreen = true;
  refresh();
  try {
    const result = await desktop.fullscreen(!scoreFullscreen);
    if (result.error) throw new Error(result.error);
    showFullscreen(result.fullscreen);
  } catch (error) {
    notice(error.message);
  } finally {
    switchingFullscreen = false;
    refresh();
  }
}

async function setTheme(value) {
  theme = ['black', 'white', 'acrylic'].includes(value) ? value : 'black';
  const result = await desktop.theme(theme);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.scheme = (result.dark ?? theme !== 'white') ? 'dark' : 'light';
  root.dataset.material = result.acrylic ? 'acrylic' : 'solid';
  $('theme-select').value = theme;
  $('theme-status').textContent = theme === 'acrylic' ?
    (result.acrylic ? '亚克力跟随 Windows 外观。' : '当前系统使用跟随 Windows 的纯色外观。') : '主题会在下次启动时保留。';
  persistSoon();
}

const actions = {
  new: () => $('new-dialog').showModal(), open: chooseFiles, music: chooseMusic, recent: showRecent,
  demo: () => task(() => addDocument(demo())),
  save: () => task(() => saveDocument(active)), 'save-as': () => task(() => saveDocument(active, true)),
  export: () => exportPanel.show(), close: () => task(() => closeDocument(active)), undo: () => undo(), redo: () => undo(true),
  edit: openEditor, metadata: openMetadata, transcribe: generateScore, staff: () => setView('staff'), numbered: () => setView('numbered'),
  'zoom-in': () => zoomBy(.1), 'zoom-out': () => zoomBy(-.1), 'zoom-reset': () => zoomBy(0),
  dock: toggleDock, inspector: () => switchPanel(panel || 'tracks'), fullscreen: toggleFullscreen, chords: () => switchPanel('chords', true),
};
const dispatch = (name) => {
  if (document.querySelector('[data-action="' + name + '"]')?.disabled) return;
  void actions[name]?.();
};

function closeMenus() {
  for (const menu of document.querySelectorAll('.menu-toggle')) {
    menu.setAttribute('aria-expanded', 'false');
    menu.nextElementSibling.hidden = true;
  }
}
for (const toggle of document.querySelectorAll('.menu-toggle')) {
  toggle.onclick = () => {
    const open = toggle.getAttribute('aria-expanded') === 'true';
    closeMenus();
    toggle.setAttribute('aria-expanded', String(!open));
    toggle.nextElementSibling.hidden = open;
  };
}
for (const item of document.querySelectorAll('[data-action]')) item.onclick = () => {
  closeMenus();
  dispatch(item.dataset.action);
};
window.addEventListener('pointerdown', (event) => {
  if (!event.target.closest('.menu')) closeMenus();
});
window.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]')) return;
  if (event.key === 'Escape') {
    const menuOpen = Boolean(document.querySelector('.menu-toggle[aria-expanded="true"]'));
    closeMenus();
    if (scoreEditing.dismiss()) {
      viewport.focus({ preventScroll: true });
      return;
    }
    if (scoreFullscreen && !menuOpen) void toggleFullscreen();
    return;
  }
  if (event.key === 'F11' && !event.altKey && !event.ctrlKey) {
    event.preventDefault();
    if (!event.repeat) void toggleFullscreen();
    return;
  }
  if (!event.ctrlKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === 'tab' && tabs.length > 1 && !locked()) {
    event.preventDefault();
    const offset = event.shiftKey ? -1 : 1;
    void task(() => activate(tabs[(tabs.indexOf(active) + offset + tabs.length) % tabs.length]));
    return;
  }
  const shortcuts = { n: 'new', o: 'open', s: event.shiftKey ? 'save-as' : 'save', w: 'close', z: event.shiftKey ? 'redo' : 'undo', y: 'redo' };
  if (shortcuts[key] && !(event.target.matches?.('input,textarea') && ['y', 'z'].includes(key))) {
    event.preventDefault();
    dispatch(shortcuts[key]);
  }
});

for (const node of document.querySelectorAll('.close-dialog')) node.onclick = () => node.closest('dialog').close();
for (const tool of document.querySelectorAll('[data-tool]')) tool.onclick = () => switchPanel(tool.dataset.tool);
$('close-inspector').onclick = () => switchPanel(panel);
$('open-settings').onclick = () => $('settings-dialog').showModal();
installTutorial();
$('theme-select').onchange = () => void setTheme($('theme-select').value);
desktop.onSystemTheme(() => { if (theme === 'acrylic') void setTheme(theme); });
desktop.onFullscreen((enabled) => { showFullscreen(enabled); refresh(); });
$('choose-score').onclick = $('empty-open').onclick = () => dispatch('open');
$('choose-music').onclick = () => dispatch('music');
$('new-tab').onclick = () => dispatch('new');
$('load-demo').onclick = () => dispatch('demo');
$('open-export').onclick = () => dispatch('export');
$('open-editor').onclick = openEditor;
$('score-fullscreen').onclick = () => void toggleFullscreen();
$('edit-from-panel').onclick = openEditor;
$('scan-metadata').onclick = openMetadata;
$('show-staff').onclick = () => void setView('staff');
$('show-numbered').onclick = () => void setView('numbered');
$('sheet-layout').onchange = (event) => void task(async () => {
  active.layout = event.target.value;
  await drawScore(active, true);
});
$('zoom-in').onclick = () => void zoomBy(.1);
$('zoom-out').onclick = () => void zoomBy(-.1);
$('zoom-reset').onclick = () => void zoomBy(0);
$('jump-bar').onchange = () => seek(barStart(active, Math.max(0, Math.min(active.parsed.barCount - 1, Number($('jump-bar').value) - 1))));
$('approve-scan').onclick = () => {
  active.review = false;
  active.dirty = true;
  $('scan-review').hidden = true;
  updatePractice();
  drawTabs();
  refresh();
  persistSoon();
};
$('toggle-practice').onclick = () => {
  const doc = active;
  const practice = doc.practice;
  if (practice.active) practice.active = false;
  else {
    stopPlayback();
    audio.enable().catch(() => {});
    const position = practice.complete ? 0 : doc.beat;
    practice.start(doc.parsed.groups, practiceIndexAt(doc.parsed, position));
    if (practice.group) doc.beat = doc.parsed.bars[practice.group.bar].start + practice.group.offset;
  }
  updatePractice();
  updatePosition();
  persistSoon();
};
$('practice-shortcut').onclick = () => $('toggle-practice').click();
$('connect-midi').onclick = async () => {
  $('connect-midi').disabled = true;
  audio.enable().catch(() => {});
  try {
    await midi.connect();
    $('connect-midi').textContent = '重新检测 MIDI';
  } catch (error) {
    $('device-status').textContent = error.message;
  } finally {
    $('connect-midi').disabled = false;
  }
};
$('play-audio').onclick = () => void playDocument();
$('stop-audio').onclick = () => seek(0);
$('toggle-record').onclick = () => void (recording ? finishRecording() : startRecording());
$('transport-source').onchange = () => {
  stopPlayback();
  active.transport = $('transport-source').value;
  roll.draw(active);
  updatePosition();
  persistSoon();
};
$('tempo').onchange = () => {
  if ($('tempo').checkValidity() && Number($('tempo').value) >= 40) {
    trackChange(() => { active.bpm = Number($('tempo').value); });
  }
};
$('meter').onchange = () => trackChange(() => { active.beats = Number($('meter').value); });
$('loop-enabled').onchange = () => {
  $('loop-fields').hidden = !$('loop-enabled').checked;
  stopPlayback();
};
$('hide-dock').onclick = toggleDock;
$('add-track').onclick = () => trackChange(() => {
  const track = newTrack(active.tracks.length);
  active.tracks.push(track);
  active.selected = track.id;
});
$('generate-score').onclick = () => void generateScore();
for (const item of toneButtons) item.onclick = () => trackChange(() => { selectedTrack().tone = item.dataset.tone; });
for (const id of ['octave-down', 'octave-up']) $(id).addEventListener('click', () => roll.draw(active));
barMenu.onchange = () => fillNotes();
noteMenu.onchange = pickNote;
pitchMenu.replaceChildren(...Array.from({ length: 128 }, (_, pitch) => new Option(noteName(pitch), pitch)));
$('delete-note').onclick = () => editNote(true);
$('change-pitch').onclick = () => editNote(false);

const keyOptions = [];
for (let fifths = -7; fifths <= 7; fifths++) {
  const major = tonicName({ fifths });
  keyOptions.push(new Option(major + ' 大调', fifths + ':major'));
  keyOptions.push(new Option(major + ' 调号 · 关系小调', fifths + ':minor'));
}
$('new-key').replaceChildren(...keyOptions);
$('new-key').value = '0:major';
$('new-form').onsubmit = (event) => {
  event.preventDefault();
  const title = $('new-title').value.trim() || '未命名乐谱';
  const bpm = Number($('new-tempo').value);
  const beats = Number($('new-meter').value);
  const [key, mode] = $('new-key').value.split(':');
  $('new-dialog').close();
  const xml = performanceScore([], { bpm, beats, title, fifths: Number(key), mode });
  void task(() => addDocument(openDocument({ xml, title, bpm, beats, dirty: true, autoScore: true })));
};

const resizer = $('dock-resizer');
resizer.onpointerdown = (event) => {
  resizer.setPointerCapture(event.pointerId);
  const y = event.clientY;
  const height = $('dock').getBoundingClientRect().height;
  resizer.onpointermove = (move) => {
    const value = Math.max(145, Math.min(window.innerHeight * .56, height + y - move.clientY));
    $('dock').style.setProperty('--dock-height', value + 'px');
  };
};
resizer.onlostpointercapture = () => { resizer.onpointermove = null; persistSoon(); };
resizer.onkeydown = (event) => {
  if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  const height = $('dock').getBoundingClientRect().height + (event.key === 'ArrowUp' ? 25 : -25);
  $('dock').style.setProperty('--dock-height', Math.max(145, Math.min(window.innerHeight * .56, height)) + 'px');
  persistSoon();
};

viewport.ondragover = (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  if (!locked()) viewport.classList.add('dragover');
};
viewport.ondragleave = (event) => { if (!viewport.contains(event.relatedTarget)) viewport.classList.remove('dragover'); };
viewport.ondrop = (event) => {
  event.preventDefault();
  viewport.classList.remove('dragover');
  const files = [...event.dataTransfer.files].map((file) => ({ filename: file.name, bytes: file }));
  void task(() => importFiles({ files }));
};
viewport.onclick = (event) => {
  if (!active?.parsed) return;
  const note = scoreEditing.noteAt(event, active);
  if (note) return seek(barStart(active, note.bar) + note.note.offset, true);
  const numbered = event.target.closest('[data-bar]');
  if (numbered) {
    const offset = Number(event.target.closest('[data-offset]')?.dataset.offset || 0);
    return seek(barStart(active, Number(numbered.dataset.bar)) + offset, true);
  }
  const staff = sheet.staffAt(event.clientX, event.clientY);
  if (staff) seek(barStart(active, staff.bar), true);
};

async function init() {
  refresh();
  void desktop.status().then(({ omrReady, version }) => {
    const android = document.documentElement.dataset.appPlatform === 'android';
    $('recognition-status').textContent = android ? '手机本机模式 · 支持 MusicXML、MXL 与录音转谱' : omrReady ? '印刷谱识别组件已就绪' : '印刷谱识别组件未就绪';
    if (version) $('app-version').textContent = (android ? 'Android 手机版 · ' : 'Windows 桌面版 · ') + version;
  });
  const saved = await getDraft('workbench-v3').catch(() => null);
  try {
    if (saved?.tabs) {
      for (const data of saved.tabs) {
        try { tabs.push(openDocument(data)); } catch (error) { console.warn('无法恢复一份乐谱', error); }
      }
    } else {
      const [score, performance] = await Promise.all([getDraft('score'), getDraft('performance')]);
      if (score?.xml) tabs.push(openDocument(score));
      if (performance?.notes?.length) {
        const doc = tabs[0] || openDocument({
          title: '我的演奏', source: '录制谱稿', xml: performanceScore(performance.notes, { bpm: 84, beats: 4, title: '我的演奏' }),
        });
        if (!tabs.length) tabs.push(doc);
        doc.tracks[0].notes = performance.notes;
        doc.lastRecorded = doc.tracks[0].id;
        doc.transport = 'mix';
      }
    }
    if (!tabs.length) tabs.push(demo());
    if (saved?.dock === false) {
      $('dock').hidden = true;
      $('dock-resizer').hidden = true;
    }
    if (/^\d+(\.\d+)?px$/.test(saved?.height || '')) $('dock').style.setProperty('--dock-height', saved.height);
    activityPosition = saved?.activityPosition;
    restoreToolbar(activityPosition);
    await setTheme(saved?.theme);
    await activate(tabs.find((doc) => doc.id === saved?.active) || tabs[0]);
    await persist();
  } catch (error) {
    notice('本地草稿未能恢复。' + error.message);
    if (!active) {
      const sample = demo();
      tabs.push(sample);
      await activate(sample);
    }
  } finally {
    busy = false;
    refresh();
  }
}

void init();

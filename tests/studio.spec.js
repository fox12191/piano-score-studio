import { expect } from '@playwright/test';
import midiPackage from '@tonejs/midi';
import JSZip from 'jszip';
import sharp from 'sharp';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chooseFile, emulateMidi, loadFile, midi, openStudio, saveWith, test } from './helpers.js';
import { songArrangements } from '../src/song-arrangement.js';

const { Midi } = midiPackage;
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function waitReady(page) {
  await expect(page.locator('#choose-score')).toBeEnabled();
}

async function exportFile(desktop, page, testInfo, format, setOptions = async () => {}) {
  await page.locator('#export-format').selectOption(format);
  await button(page, '导出').click();
  await setOptions();
  const file = await saveWith(desktop, button(page, '保存导出文件'), testInfo);
  await button(page, '关闭导出').click();
  return file;
}

test('opens the independent desktop window and enumerates Windows MIDI devices', async ({ desktop, page }) => {
  await openStudio(page);
  expect(page.url()).toBe('pianostudio://app/');
  const window = await desktop.browserWindow(page);
  expect(await window.evaluate((window) => window.getTitle())).toBe('琴谱工作台');
  await button(page, 'MIDI 输入').click();
  await button(page, '连接 MIDI 设备').click();
  await expect(page.locator('#device-status')).toHaveText(/已连接 · |未找到设备/, { timeout: 12000 });
});

test('switches notation with practice position intact and matches a two-hand chord', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openStudio(page);
  await button(page, '开始练习').click();
  await page.keyboard.press('s');
  await expect(page.locator('#practice-feedback')).toContainText('错音 D4');
  await expect(page.locator('#practice-progress')).toHaveText('0 / 12');
  await page.keyboard.press('a');
  await expect(page.locator('#practice-progress')).toHaveText('1 / 12');
  await button(page, '简谱').click();
  await expect(page.locator('.numbered-sheet svg')).toBeVisible();
  await expect(page.locator('.numbered-sheet svg')).toContainText('1=C');
  await expect(page.locator('#practice-progress')).toHaveText('1 / 12');
  await expect(page.locator('#practice-cursor')).toBeVisible();
  await page.keyboard.press('s');
  await expect(page.locator('#practice-feedback')).toContainText('C3 + E4');
  await page.keyboard.down('z');
  await expect(page.locator('#practice-progress')).toHaveText('2 / 12');
  await page.keyboard.down('d');
  await expect(page.locator('#practice-progress')).toHaveText('3 / 12');
  await page.keyboard.up('d');
  await page.keyboard.up('z');
  await button(page, '五线谱').click();
  await expect(page.locator('#practice-progress')).toHaveText('3 / 12');
  await expect(page.locator('#practice-cursor')).toBeVisible();
  expect(errors).toEqual([]);
});

test('starts and moves practice by clicking notes in both score views', async ({ page }) => {
  await openStudio(page);
  await page.locator('[data-note-bar="1"][data-note-index="0"]').click();
  await expect(page.locator('#practice-feedback')).toContainText('已定位第 2 小节');
  await expect(page.locator('#practice-cursor')).toBeVisible();
  await button(page, '开始练习').click();
  await expect(page.locator('#practice-progress')).toHaveText('4 / 12');
  await page.keyboard.press('s');
  await expect(page.locator('#practice-feedback')).toContainText('错音 D4');
  await page.locator('[data-note-bar="3"][data-note-index="0"]').click();
  await expect(page.locator('#practice-progress')).toHaveText('11 / 12');
  await expect(page.locator('#practice-feedback')).toHaveText(/待弹 C3 \+ C4 \+ E4/);
  await page.keyboard.down('z');
  await page.keyboard.down('a');
  await page.keyboard.press('d');
  await page.keyboard.up('a');
  await page.keyboard.up('z');
  await expect(page.locator('#practice-heading')).toHaveText('练习完成');
  await page.locator('[data-note-bar="0"][data-note-index="3"]').click();
  await button(page, '开始练习').click();
  await expect(page.locator('#practice-progress')).toHaveText('3 / 12');
  await button(page, '简谱').click();
  await page.locator('.numbered-sheet [data-bar="2"] [data-offset="2"] rect').click();
  await expect(page.locator('#practice-progress')).toHaveText('9 / 12');
  await button(page, '五线谱').click();
  await waitReady(page);
  const staffPoint = await page.locator('#sheet-surface svg').first().evaluate((svg) => {
    const horizontal = /^M([\d.]+) ([\d.]+)L([\d.]+) \2$/;
    const line = Array.from(svg.querySelectorAll('path'), (node) => node.getAttribute('d')?.match(horizontal))
      .find((part) => part && Number(part[3]) - Number(part[1]) > 100);
    const point = new DOMPoint((Number(line[1]) + Number(line[3])) / 2, Number(line[2]) + 7).matrixTransform(svg.getScreenCTM());
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(staffPoint.x, staffPoint.y);
  await expect(page.locator('#practice-progress')).toHaveText('0 / 12');
});

test('draws held keyboard and MIDI notes in two live staves and clears them on release', async ({ page }) => {
  await emulateMidi(page);
  await openStudio(page);
  await button(page, 'MIDI 输入').click();
  await button(page, '连接 MIDI 设备').click();
  await expect(page.locator('#midi-signal')).toContainText('等待琴键');
  await button(page, '实时和弦').click();
  await expect(page.locator('#chord-right-staff svg')).toBeVisible();
  await expect(page.locator('#chord-left-staff svg')).toBeVisible();
  await page.keyboard.down('z');
  await page.keyboard.down('a');
  await page.keyboard.down('d');
  await page.keyboard.down('g');
  await expect(page.locator('#chord-left-notes')).toHaveText('C3');
  await expect(page.locator('#chord-right-notes')).toHaveText('C4 · E4 · G4');
  await expect(page.locator('#live-chord-name')).toHaveText('C');
  await expect(page.locator('#chord-right-staff .vf-notehead')).toHaveCount(3);
  for (const key of ['z', 'a', 'd', 'g']) await page.keyboard.up(key);
  await midi(page, [0x91, 61, 90]);
  await midi(page, [0x90, 37, 95]);
  await expect(page.locator('#midi-signal')).toHaveText('已收到 MIDI 演奏信号。');
  await expect(page.locator('#chord-right-notes')).toHaveText('C♯4');
  await expect(page.locator('#chord-left-notes')).toHaveText('C♯2');
  await expect(page.locator('#chord-right-staff .vf-notehead')).toHaveCount(1);
  await midi(page, [0x91, 61, 0]);
  await expect(page.locator('#chord-right-notes')).toHaveText('—');
  await page.evaluate(() => window.setMidiConnected(false));
  await expect(page.locator('#live-chord-name')).toHaveText('等待弹奏');
  await expect(page.locator('#chord-left-staff .vf-notehead')).toHaveCount(0);
});

test('transcribes real audio locally into two playable and exportable difficulties', async ({ desktop, page }, testInfo) => {
  test.setTimeout(120_000);
  await openStudio(page);
  const { bytes: wave } = await exportFile(desktop, page, testInfo, 'wave');
  await chooseFile(desktop, testInfo, '钢琴 试听.wav', wave);
  await button(page, '文件').click();
  await expect(button(page, 'AI 音乐转谱…')).toBeHidden();
  await button(page, '查看').click();
  await button(page, 'AI 音乐转谱…').click();
  await page.locator('#music-mode').selectOption('instrument');
  await button(page, '选择音频…').click();
  await expect(page.locator('#music-transcribe')).toBeEnabled();
  await expect(page.locator('#music-filename')).toHaveText('钢琴 试听.wav');
  await page.locator('#music-tempo').fill('84');
  await button(page, '生成两种难度').click();
  await expect(page.locator('#music-dialog')).not.toBeVisible({ timeout: 95_000 });
  await expect(page.getByRole('heading', { name: '钢琴 试听 · 入门' })).toBeVisible();
  await expect(page.locator('#sheet-surface svg').first()).toBeVisible();
  const beginner = await exportFile(desktop, page, testInfo, 'score');
  await page.getByRole('tab', { name: /钢琴 试听 · 进阶/ }).click();
  await expect(page.getByRole('heading', { name: '钢琴 试听 · 进阶' })).toBeVisible();
  await expect(button(page, '开始练习')).toBeEnabled();
  const advanced = await exportFile(desktop, page, testInfo, 'score');
  const countNotes = (file) => [...file.bytes.toString('utf8').matchAll(/<pitch>/g)].length;
  expect(countNotes(beginner)).toBeGreaterThan(5);
  expect(countNotes(advanced)).toBeGreaterThan(countNotes(beginner));
  expect(advanced.bytes.toString('utf8')).toContain('<chord');
  expect(advanced.bytes.toString('utf8')).toContain('<per-minute>84</per-minute>');
  const pitches = [...beginner.bytes.toString('utf8').matchAll(/<step>([A-G])<\/step><octave>(\d)<\/octave>/g)]
    .map((match) => match[1] + match[2]);
  expect(pitches.slice(0, 4)).toEqual(['C4', 'D4', 'E4', 'G4']);
  await loadFile(desktop, page, testInfo, '重新导入的 AI 乐谱.musicxml', advanced.bytes);
  await expect(page.locator('#score-source')).toHaveText('MUSICXML');
  await expect(button(page, '开始练习')).toBeEnabled();
});

test('renders song harmony above both score views and exports vocal-led piano parts', async ({ desktop, page }, testInfo) => {
  await openStudio(page);
  const analysis = {
    bpm: 120, meter: 4, fifths: 0, mode: 'major', duration: 8, grid: Array.from({ length: 18 }, (_, i) => i / 2),
    melody: [
      { pitch: 60, start: 0, end: .5, confidence: .9 },
      { pitch: 64, start: 1.5, end: 2.5, confidence: .9 },
      { pitch: 65, start: 3.5, end: 4.5, confidence: .9 },
      { pitch: 67, start: 5.5, end: 6.5, confidence: .9 },
      { pitch: 72, start: 7, end: 8, confidence: .9 },
    ],
    chords: [
      { from: 0, to: 4, root: 0, kind: 'major' }, { from: 4, to: 8, root: 5, kind: 'major' },
      { from: 8, to: 12, root: 7, kind: 'dominant' }, { from: 12, to: 16, root: 0, kind: 'major' },
    ],
  };
  const drafts = songArrangements(analysis, { title: '主旋律与和弦', fills: true });
  await loadFile(desktop, page, testInfo, '主旋律与和弦.musicxml', new TextEncoder().encode(drafts[1].xml));
  await expect(page.locator('#sheet-surface svg').first()).toBeVisible();
  const staffText = await page.locator('.sheet-page svg text').allTextContents();
  expect(staffText.join(' ')).toMatch(/G\s*7/);
  await button(page, '简谱').click();
  await expect(page.locator('[data-harmony="C"]')).toHaveCount(2);
  await expect(page.locator('[data-harmony="F"]')).toBeVisible();
  await expect(page.locator('[data-harmony="G7"]')).toBeVisible();
  const score = await exportFile(desktop, page, testInfo, 'score');
  expect([...score.bytes.toString('utf8').matchAll(/<harmony /g)]).toHaveLength(4);
  const midiFile = await exportFile(desktop, page, testInfo, 'midi');
  const notes = new Midi(midiFile.bytes).tracks.flatMap((track) => track.notes);
  const melody = notes.filter((note) => note.midi >= 60);
  for (const expected of analysis.melody) {
    const exists = melody.some((note) => note.midi === expected.pitch && Math.abs(note.time - expected.start) < .01);
    expect(exists).toBe(true);
  }
  for (const note of melody) {
    const original = analysis.melody.find((event) => note.midi === event.pitch && Math.abs(note.time - event.start) < .01);
    if (!original) expect(analysis.melody.some((event) => note.time < event.end && note.time + note.duration > event.start)).toBe(false);
  }
  for (const note of notes.filter((note) => note.midi < 60)) {
    const chord = analysis.chords.find((event) => event.from / 2 <= note.time && event.to / 2 > note.time);
    const intervals = chord.kind === 'dominant' ? [0, 4, 7, 10] : [0, 4, 7];
    expect(intervals).toContain((note.midi - chord.root + 120) % 12);
  }
});

test('moves the left floating toolbar, restores its position, and returns it home', async ({ page }) => {
  await openStudio(page);
  const grip = button(page, '移动工具栏');
  const bar = page.locator('#activity');
  const start = await bar.boundingBox();
  expect((await page.locator('.editor-column').boundingBox()).x).toBe((await page.locator('#workspace').boundingBox()).x);
  expect(start.x + start.width).toBeLessThan((await page.locator('#sheet-surface').boundingBox()).x);
  const handle = await grip.boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 110, handle.y + handle.height / 2 + 70, { steps: 7 });
  await page.mouse.up();
  expect((await bar.boundingBox()).x).toBeCloseTo(start.x + 110);
  await button(page, '谱面编辑').click();
  await expect(page.locator('#inspector-title')).toHaveText('谱面编辑');
  await page.waitForTimeout(350);
  await page.reload();
  await openStudio(page);
  expect((await bar.boundingBox()).x).toBeCloseTo(start.x + 110);
  expect((await bar.boundingBox()).y).toBeCloseTo(start.y + 70);
  await grip.press('Home');
  expect((await bar.boundingBox()).x).toBeCloseTo(start.x);
  expect((await bar.boundingBox()).y).toBeCloseTo(start.y);
});

test('edits a specific note in both notations and exports the edited chord', async ({ desktop, page }, testInfo) => {
  await openStudio(page);
  const title = page.locator('.sheet-page svg').getByText('晨光练习曲', { exact: true });
  await expect(title).toBeVisible();
  await page.locator('#sheet-layout').selectOption('compact');
  await waitReady(page);
  await expect(title).toHaveCount(0);
  await page.locator('#sheet-layout').selectOption('classic');
  await waitReady(page);
  await expect(title).toBeVisible();
  const firstBar = (index) => page.locator(`#sheet-surface [data-note-bar="0"][data-note-index="${index}"]`);
  const openNote = async (index, label) => {
    await firstBar(index).click({ button: 'right' });
    await expect(page.locator('#note-context-location')).toContainText(label);
  };
  await openNote(0, '第 4 八度 · 1');
  await expect(page.locator('#context-piano button')).toHaveCount(12);
  await button(page, '添加音符').click();
  await expect(page.locator('#note-context-status')).toContainText('已有相同音高');
  await page.getByLabel('选择八度', { exact: true }).selectOption('3');
  await expect(button(page, '第 3 八度 · 1')).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('选择八度', { exact: true }).selectOption('4');
  await button(page, '第 4 八度 · 5').click();
  await button(page, '添加音符').click();
  await waitReady(page);
  await openNote(1, '第 4 八度 · 5');
  await page.keyboard.press('Escape');
  await expect(page.locator('#note-context')).toBeHidden();

  await button(page, '简谱').click();
  await waitReady(page);
  await expect(firstBar(1)).toHaveText('5');
  await openNote(0, '第 4 八度 · 1');
  await button(page, '删除音符').click();
  await waitReady(page);
  await expect(firstBar(0)).toHaveText('5');
  await openNote(0, '第 4 八度 · 5');
  await button(page, '返回上一步').click();
  await waitReady(page);
  await expect(firstBar(0)).toHaveText('1');
  await page.keyboard.press('Control+y');
  await waitReady(page);
  await expect(firstBar(0)).toHaveText('5');
  const { bytes } = await exportFile(desktop, page, testInfo, 'score');
  const xml = bytes.toString('utf8');
  const firstMeasure = xml.match(/<measure\b[^>]*>(.*?)<\/measure>/s)[1];
  expect(firstMeasure).toMatch(/<pitch><step>G<\/step><octave>4<\/octave><\/pitch><duration>4<\/duration>/);
  expect(firstMeasure).not.toContain('<pitch><step>C</step><octave>4</octave></pitch>');
  await loadFile(desktop, page, testInfo, '改好的和弦.musicxml', bytes);
  await waitReady(page);
  await openNote(0, '第 4 八度 · 5');
  await page.keyboard.press('Escape');
  await openNote(4, '休止符');
  await page.getByLabel('选择八度', { exact: true }).selectOption('3');
  await button(page, '第 3 八度 · 2').click();
  await button(page, '添加音符').click();
  await waitReady(page);
  await openNote(4, '第 3 八度 · 2');
});

test('opens native score fullscreen, restores the workspace, and plays the settings tutorial', async ({ desktop, page }) => {
  await openStudio(page);
  await waitReady(page);
  const viewport = page.locator('#sheet-window');
  const before = await viewport.boundingBox();
  const staff = page.locator('#sheet-surface svg').first();
  const beforeStaff = await staff.boundingBox();
  const win = await desktop.browserWindow(page);
  await page.keyboard.press('F11');
  await expect(button(page, '退出全屏')).toBeVisible();
  expect(await win.evaluate((window) => window.isFullScreen())).toBe(true);
  await expect(page.locator('#dock')).toBeHidden();
  await expect(page.locator('#inspector')).toBeHidden();
  await expect.poll(async () => (await viewport.boundingBox()).height).toBeGreaterThan(before.height + 160);
  await expect.poll(async () => (await staff.boundingBox()).width).toBeGreaterThan(beforeStaff.width + 120);
  await page.keyboard.press('Escape');
  await expect(button(page, '谱面全屏')).toBeVisible();
  expect(await win.evaluate((window) => window.isFullScreen())).toBe(false);
  await expect(page.locator('#dock')).toBeVisible();
  await expect(page.locator('#inspector')).toBeVisible();

  await button(page, '设置').click();
  await page.locator('#open-tutorial').click();
  const tutorial = page.locator('#tutorial-dialog');
  const stage = page.locator('#tutorial-stage');
  await expect(tutorial).toBeVisible();
  await expect(stage).toHaveAttribute('data-scene', 'focus');
  await button(page, '下一步').click();
  await expect(stage).toHaveAttribute('data-scene', 'keys');
  await button(page, '重播动画').click();
  await button(page, '暂停').click();
  await expect(stage).toHaveAttribute('data-paused', 'true');
  await button(page, '继续播放').click();
  await button(page, '下一步').click();
  await expect(stage).toHaveAttribute('data-scene', 'drag');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button(page, '重播动画')).toBeDisabled();
  await button(page, '下一步').click();
  await expect(stage).toHaveAttribute('data-scene', 'marks');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  const showFrame = (time) => stage.evaluate((node, time) => {
    for (const animation of node.getAnimations({ subtree: true })) {
      animation.pause();
      animation.currentTime = time;
    }
  }, time);

  await button(page, '下一步').click();
  await expect(stage).toHaveAttribute('data-scene', 'music');
  await expect(tutorial.locator('#tutorial-count')).toHaveText('05 / 07');
  await expect(tutorial.locator('#tutorial-description')).toContainText('查看 → AI 音乐转谱');
  await expect(stage.locator('[data-art="music"]')).toBeVisible();
  await button(page, '重播动画').click();
  await button(page, '暂停').click();
  await expect(stage.locator('.demo-music-progress')).toHaveCSS('animation-play-state', 'paused');
  await showFrame(900);
  await expect(stage.locator('.demo-music-menu')).toHaveCSS('opacity', '1');
  await showFrame(4500);
  await expect(stage.locator('.demo-music-results')).toHaveCSS('opacity', '1');

  await button(page, '下一步').click();
  await expect(stage).toHaveAttribute('data-scene', 'chords');
  await expect(tutorial.locator('#tutorial-count')).toHaveText('06 / 07');
  await expect(stage.locator('[data-art="chords"]')).toBeVisible();
  await showFrame(2000);
  await expect(stage.locator('text.demo-chord-held')).toHaveCSS('opacity', '1');
  await showFrame(4300);
  await expect(stage.locator('text.demo-chord-held')).toHaveCSS('opacity', '0');

  await button(page, '下一步').click();
  await expect(stage).toHaveAttribute('data-scene', 'practice');
  await expect(tutorial.locator('#tutorial-count')).toHaveText('07 / 07');
  await expect(stage.locator('[data-art="practice"]')).toBeVisible();
  await showFrame(1500);
  await expect(stage.locator('.demo-practice-pick')).toHaveCSS('opacity', '1');
  await showFrame(4500);
  await expect(stage.locator('.demo-practice-marker')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 57, 0)');
  await button(page, '完成教程').click();
  await expect(tutorial).toBeHidden();
  await expect(page.locator('#settings-dialog')).toBeVisible();
});

test('drags notes with a pitch preview, cancels a drag, and inserts actual staff symbols', async ({ desktop, page }, testInfo) => {
  test.setTimeout(120_000);
  await openStudio(page);
  await waitReady(page);
  const note = page.locator('[data-note-bar="0"][data-note-index="0"]');
  const drag = async (steps, numbered = false) => {
    await note.hover();
    const { x, y, step } = await note.evaluate((head, numbered) => {
      const rect = head.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, step: numbered ? 13 : head.ownerSVGElement.getScreenCTM().d * 5 };
    }, numbered);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - steps * step, { steps: 5 });
    await expect(page.locator('#note-drag-preview')).toBeVisible();
  };
  await drag(2);
  await expect(page.locator('#drag-pitch-label')).toHaveText('第 4 八度 · 3');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('#note-drag-preview')).toBeHidden();
  await note.click({ button: 'right' });
  await expect(page.locator('#note-context-location')).toContainText('第 4 八度 · 1');
  await page.keyboard.press('Escape');
  await drag(2);
  await page.mouse.up();
  await waitReady(page);
  await button(page, '简谱').click();
  await waitReady(page);
  await expect(note).toHaveText('3');
  await drag(-2, true);
  await page.mouse.up();
  await waitReady(page);
  await expect(note).toHaveText('1');
  await button(page, '五线谱').click();
  await waitReady(page);
  await note.click({ button: 'right' });
  await button(page, '断奏').click();
  await waitReady(page);

  const rightClickStaff = async (proportion) => {
    const { x, y } = await page.locator('#sheet-surface svg').first().evaluate((svg, ratio) => {
      const horizontal = /^M([\d.]+) ([\d.]+)L([\d.]+) \2$/;
      const line = Array.from(svg.querySelectorAll('path'), (path) => path.getAttribute('d')?.match(horizontal))
        .find((part) => part && Number(part[3]) - Number(part[1]) > 100);
      const point = new DOMPoint(Number(line[1]) + (Number(line[3]) - Number(line[1])) * ratio, Number(line[2]) + 7)
        .matrixTransform(svg.getScreenCTM());
      return { x: point.x, y: point.y };
    }, proportion);
    await page.mouse.click(x, y, { button: 'right' });
    await expect(page.locator('#note-context-title')).toHaveText('插入乐谱符号');
    await expect(page.locator('#note-context-location')).toContainText('上方谱表');
  };
  await rightClickStaff(.45);
  await button(page, '很强 ff').click();
  await waitReady(page);
  await expect(page.locator('.sheet-page svg text').filter({ hasText: /^ff$/ })).toBeVisible();
  await rightClickStaff(.56);
  await page.getByLabel('速度标记 BPM').fill('96');
  await button(page, '插入速度').click();
  await waitReady(page);
  await expect(page.locator('.sheet-page svg text').filter({ hasText: /^♩\s*=\s*96$/ })).toBeVisible();
  await rightClickStaff(.28);
  await button(page, '踏板踩下').click();
  await waitReady(page);
  await rightClickStaff(.85);
  await button(page, '踏板松开').click();
  await waitReady(page);
  const { bytes } = await exportFile(desktop, page, testInfo, 'score');
  const xml = bytes.toString('utf8');
  expect(xml).toContain('<articulations><staccato/></articulations>');
  expect(xml).toContain('<dynamics><ff/></dynamics>');
  expect(xml).toContain('<sound tempo="96"/>');
  expect(xml).toContain('<pedal type="start"');
  expect(xml).toContain('<pedal type="stop"');
  expect(xml).toContain('<step>C</step><octave>4</octave></pitch><duration>4</duration>');
});

test('exports piano bass with stronger audible harmonics and PCM headroom', async ({ desktop, page }, testInfo) => {
  await openStudio(page);
  const fixture = await readFile(new URL('./fixtures/bass-level.musicxml', import.meta.url));
  await loadFile(desktop, page, testInfo, '低音测试.musicxml', fixture);
  await waitReady(page);
  const { bytes } = await exportFile(desktop, page, testInfo, 'wave');
  const rate = bytes.readUInt32LE(24);
  const sample = (at) => bytes.readInt16LE(44 + at * 2) / 32768;
  function measure(octave) {
    const start = Math.round((.5 * (octave - 2) + .26) * rate);
    const count = Math.round(.16 * rate);
    const frequency = 2.002 * 440 * 2 ** (((octave + 1) * 12 - 69) / 12);
    let square = 0;
    let cosine = 0;
    let sine = 0;
    for (let i = 0; i < count; i++) {
      const value = sample(start + i);
      const phase = 2 * Math.PI * i * frequency / rate;
      square += value * value;
      cosine += value * Math.cos(phase);
      sine += value * Math.sin(phase);
    }
    return { rms: Math.sqrt(square / count), harmonic: 2 * Math.hypot(cosine, sine) / count };
  }
  const bass = measure(2);
  const middle = measure(4);
  expect(bass.rms).toBeGreaterThan(middle.rms * 1.12);
  expect(bass.harmonic).toBeGreaterThan(middle.harmonic * 1.65);
  let peak = 0;
  for (let i = 0; i < (bytes.length - 44) / 2; i++) peak = Math.max(peak, Math.abs(sample(i)));
  expect(peak).toBeLessThan(.9);
});

test('opens three structured formats in independent tabs and confirms closing edits', async ({ desktop, page }, testInfo) => {
  await openStudio(page);
  const { bytes } = await exportFile(desktop, page, testInfo, 'score');
  const xml = bytes.toString('utf8');
  const archive = new JSZip();
  archive.file('META-INF/container.xml', '<?xml version="1.0"?><container><rootfiles><rootfile full-path="notation/study.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>');
  archive.file('notation/study.musicxml', xml.replace('Morning Study', '第三首'));
  const directory = testInfo.outputPath('中文 路径');
  await mkdir(directory, { recursive: true });
  const inputs = [
    ['第一首.musicxml', xml.replace('Morning Study', '第一首')],
    ['第二首.xml', xml.replace('Morning Study', '第二首')],
    ['第三首.mxl', await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })],
  ];
  const paths = [];
  for (const [name, bytes] of inputs) {
    const file = path.join(directory, name);
    await writeFile(file, bytes);
    paths.push(file);
  }
  await desktop.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
  }, paths);
  await button(page, '导入五线谱').click();
  await waitReady(page);
  await expect(page.getByRole('tab')).toHaveCount(4);
  await expect(page.locator('#score-source')).toHaveText('MXL');
  for (const [name, format] of [['第一首', 'MUSICXML'], ['第二首', 'XML'], ['第三首', 'MXL']]) {
    await page.getByRole('tab', { name, exact: true }).click();
    await waitReady(page);
    await expect(page.locator('#score-source')).toHaveText(format);
    await expect(page.locator('#score-stats')).toHaveText('4 小节 · 双谱表');
  }
  await button(page, '校对乐谱').click();
  await page.locator('#editor-pitch').selectOption('61');
  await button(page, '应用音高').click();
  await expect(page.locator('#editor-status')).toContainText('C♯4');
  await button(page, '关闭校对').click();
  await page.keyboard.press('Control+z');
  await waitReady(page);
  await button(page, '开始练习').click();
  await expect(page.locator('#practice-feedback')).toContainText('C4');
  await button(page, '结束练习').click();
  await page.keyboard.press('Control+y');
  await waitReady(page);
  await button(page, '开始练习').click();
  await expect(page.locator('#practice-feedback')).toContainText('C♯4');
  await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 2 }); });
  await button(page, '关闭 第三首').click();
  await waitReady(page);
  await expect(page.getByRole('tab', { name: /第三首/ })).toBeVisible();
  await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
  await button(page, '关闭 第三首').click();
  await waitReady(page);
  await expect(page.getByRole('tab', { name: /第三首/ })).toHaveCount(0);
  await loadFile(desktop, page, testInfo, '坏文件.xml', '<configuration/>');
  await waitReady(page);
  await expect(page.locator('#score-notice')).toContainText('坏文件.xml · MusicXML 解析');
  await expect(page.getByRole('tab', { name: '第一首', exact: true })).toBeVisible();
});

test('records two tracks, previews events, saves a project and exports eight real formats', async ({ desktop, page }, testInfo) => {
  test.setTimeout(180000);
  await emulateMidi(page);
  await openStudio(page);
  await button(page, 'MIDI 输入').click();
  await button(page, '连接 MIDI 设备').click();
  await expect(page.locator('#device-status')).toContainText('Test USB MIDI');
  await page.keyboard.press('Control+n');
  await expect(page.locator('#new-dialog')).toBeVisible();
  await page.locator('#new-title').fill('双轨 练习');
  await page.locator('#new-tempo').fill('120');
  await button(page, '创建乐谱').click();
  await waitReady(page);
  await expect(page.locator('#score-title')).toHaveText('双轨 练习');
  await button(page, '音轨').click();
  for (const [track, pitch, velocity] of [[1, 60, 67], [2, 67, 102]]) {
    if (track === 2) await button(page, '新建音轨').click();
    await button(page, '开始录制').click();
    await expect(page.locator('#record-description')).toContainText('正在录制');
    await midi(page, [0x90, pitch, velocity]);
    await midi(page, [0xb0, 64, 127]);
    await page.waitForTimeout(120);
    await midi(page, [0x80, pitch, 0]);
    await page.waitForTimeout(320);
    await midi(page, [0xb0, 64, 0]);
    await button(page, '停止录制').click();
    await waitReady(page);
    await expect(page.locator('#record-description')).toContainText(track + ' 个原始音符');
  }
  await expect(page.locator('#roll-notes rect[data-track]')).toHaveCount(2);
  await button(page, '钢琴 2 静音').click();
  await expect(page.locator('#roll-notes rect[data-track]')).toHaveCount(1);
  await button(page, '钢琴 2 静音').click();
  await button(page, '钢琴 2 独奏').click();
  await expect(page.locator('#roll-notes rect[data-pitch="67"]')).toHaveCount(1);
  await expect(page.locator('#roll-notes rect[data-pitch="60"]')).toHaveCount(0);
  await button(page, '钢琴 2 独奏').click();
  await page.locator('select[aria-label="钢琴 2 音色"]').selectOption('electric');
  await button(page, '生成谱稿').click();
  await waitReady(page);
  await button(page, '事件').click();
  await expect(page.locator('#event-rows')).toContainText('踏板');
  await expect(page.locator('#event-rows')).toContainText('67');

  const timing = async () => {
    await page.locator('#export-source').selectOption('mix');
    await page.locator('#export-range').selectOption('bars');
    await page.locator('#export-from').fill('1');
    await page.locator('#export-to').fill('1');
    await page.locator('#export-rate').selectOption('custom');
    await page.locator('#export-bpm').fill('90');
    await expect(page.locator('#export-summary')).toContainText('90 BPM');
  };
  const wave = await exportFile(desktop, page, testInfo, 'wave', async () => {
    await timing();
    await button(page, '试听所选范围').click();
    await expect(page.locator('#export-status')).toContainText('试听 · 90 BPM');
    expect(await page.locator('#export-waveform').evaluate((canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value) => value > 0))).toBe(true);
  });
  expect(wave.bytes.toString('ascii', 0, 12)).toMatch(/^RIFF....WAVE$/s);
  const seconds = (wave.bytes.length - 44) / (2 * wave.bytes.readUInt32LE(24));
  expect(seconds).toBeGreaterThan(.5);
  const peak = Array.from({ length: Math.floor((wave.bytes.length - 44) / 2) }, (_, i) => Math.abs(wave.bytes.readInt16LE(44 + i * 2))).reduce((a, b) => Math.max(a, b), 0);
  expect(peak).toBeGreaterThan(500);
  for (const kind of ['mp3', 'flac']) {
    const output = await exportFile(desktop, page, testInfo, kind, timing);
    expect(output.filename.endsWith('.' + kind)).toBe(true);
    if (kind === 'flac') expect(output.bytes.toString('ascii', 0, 4)).toBe('fLaC');
    const decoded = await page.evaluate(async (bytes) => {
      const context = new OfflineAudioContext(1, 1, 44100);
      const audio = await context.decodeAudioData(Uint8Array.from(bytes).buffer);
      let peak = 0;
      for (const value of audio.getChannelData(0)) peak = Math.max(peak, Math.abs(value));
      return { duration: audio.duration, channels: audio.numberOfChannels, peak };
    }, Array.from(output.bytes));
    expect(decoded.channels).toBe(1);
    expect(decoded.peak).toBeGreaterThan(.015);
    expect(Math.abs(decoded.duration - seconds)).toBeLessThan(kind === 'flac' ? .0001 : .14);
  }
  const midiFile = new Midi((await exportFile(desktop, page, testInfo, 'midi', timing)).bytes);
  expect(midiFile.header.tempos[0].bpm).toBeCloseTo(90, 1);
  expect(midiFile.tracks.map((track) => track.notes[0].midi)).toEqual([60, 67]);
  expect(midiFile.tracks[0].controlChanges[64].length).toBeGreaterThanOrEqual(2);
  expect(midiFile.duration).toBeLessThanOrEqual(seconds + .02);

  const staffPdf = await exportFile(desktop, page, testInfo, 'pdf');
  expect(staffPdf.bytes.toString('ascii', 0, 5)).toBe('%PDF-');
  expect(staffPdf.bytes.toString('latin1')).toMatch(/\/Type\s*\/Page\b/);
  await button(page, '简谱').click();
  const numberedPdf = await exportFile(desktop, page, testInfo, 'pdf');
  expect(numberedPdf.filename).toContain('简谱');
  expect(numberedPdf.bytes.toString('ascii', 0, 5)).toBe('%PDF-');
  const png = await exportFile(desktop, page, testInfo, 'png');
  expect((await sharp(png.bytes).metadata()).format).toBe('png');
  const xml = await exportFile(desktop, page, testInfo, 'score');
  expect(xml.bytes.toString()).toContain('<score-partwise');
  const mxl = await exportFile(desktop, page, testInfo, 'mxl');
  expect(await (await JSZip.loadAsync(mxl.bytes)).file('score.musicxml').async('text')).toContain('<score-partwise');
  await button(page, '文件').click();
  const saved = await saveWith(desktop, page.getByRole('button', { name: /^保存工程/ }), testInfo);
  const stored = JSON.parse(saved.bytes.toString());
  expect(stored.data.tracks.map((track) => track.notes.length)).toEqual([1, 1]);
  expect(stored.data.tracks[0].notes[0].soundEnd - stored.data.tracks[0].notes[0].end).toBeGreaterThan(.25);
  await loadFile(desktop, page, testInfo, '重新打开.mxl', mxl.bytes);
  await waitReady(page);
  await expect(page.locator('#score-source')).toHaveText('MXL');
  await loadFile(desktop, page, testInfo, '保存的工程.piano', saved.bytes);
  await waitReady(page);
  await expect(page.locator('#record-description')).toContainText('2 个原始音符');
});

test('remembers the selected theme and renders with the narrower window layout', async ({ page }) => {
  await openStudio(page);
  await button(page, '设置').click();
  await expect(page.locator('#theme-select option')).toHaveCount(3);
  for (const theme of ['white', 'acrylic', 'black', 'white']) {
    await page.locator('#theme-select').selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    if (theme === 'acrylic') await expect(page.locator('#workspace')).toHaveCSS('background-color', /^rgb\(/);
  }
  await button(page, '完成').click();
  await page.waitForTimeout(320);
  await page.reload();
  await openStudio(page);
  await expect(page.locator('html')).toHaveAttribute('data-scheme', 'light');
  await page.setViewportSize({ width: 810, height: 690 });
  await expect(button(page, '导出')).toBeVisible();
  await expect(button(page, '开始录制')).toBeVisible();
  await expect(page.locator('[data-tool="tracks"]')).toBeVisible();
});

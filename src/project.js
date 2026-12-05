import { Practice } from './practice.js';
import { parseScore, serializeScore } from './score.js';
import { clockFor, normalizeTracks } from './timeline.js';

const finite = (value, fallback, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;

export function openDocument(data = {}) {
  const parsed = typeof data.xml === 'string' && data.xml ? parseScore(data.xml, { allowEmpty: true }) : null;
  const title = (data.title || (parsed?.title !== '未命名乐谱' ? parsed?.title : '') || data.fallback || data.filename || '未命名乐谱').slice(0, 160);
  const tracks = normalizeTracks(data.tracks);
  const practice = new Practice();
  practice.reset(parsed?.groups || []);
  const progress = data.practice;
  if (parsed && progress && Number.isInteger(progress.index) && progress.index >= 0 && progress.index <= parsed.groups.length) {
    practice.index = progress.index;
    practice.complete = progress.index === parsed.groups.length && progress.index > 0 && Boolean(progress.complete);
    practice.active = Boolean(progress.active) && progress.index < parsed.groups.length && !data.review;
    practice.mistakes = finite(progress.mistakes, 0, 0, 100000);
  }
  const defaultTempo = clockFor(parsed).at(0).bpm;
  const id = typeof data.id === 'string' ? data.id : crypto.randomUUID();
  return {
    id, title, parsed, practice, tracks, xml: parsed ? serializeScore(parsed.root) : '',
    source: typeof data.source === 'string' ? data.source : '新建乐谱',
    filename: data.filename, path: data.path, projectPath: data.projectPath,
    selected: tracks.some((track) => track.id === data.selected) ? data.selected : tracks[0].id,
    lastRecorded: data.lastRecorded, bpm: finite(data.bpm, Math.max(40, Math.min(240, Math.round(defaultTempo))), 40, 240),
    beats: [2, 3, 4].includes(data.beats) ? data.beats : [2, 3, 4].includes(parsed?.bars[0]?.meter.beats) ? parsed.bars[0].meter.beats : 4,
    view: data.view === 'numbered' ? 'numbered' : 'staff', layout: data.layout === 'compact' ? 'compact' : 'classic',
    zoom: finite(data.zoom, 1, .6, 1.8),
    beat: finite(data.beat, 0, 0, 14400), transport: ['mix', 'track', 'score'].includes(data.transport) ? data.transport : tracks.some((track) => track.notes.length) ? 'mix' : 'score',
    review: Boolean(data.review), dirty: Boolean(data.dirty), autoScore: Boolean(data.autoScore),
    scanPage: finite(data.scanPage, 0, 0, 99), original: data.original,
    manualTempo: finite(data.manualTempo, null, 30, 300),
    undo: [], redo: [],
  };
}

export function snapshot(doc) {
  const { id, xml, title, source, filename, path, projectPath, tracks, selected, lastRecorded,
    bpm, beats, view, layout, zoom, beat, transport, review, dirty, autoScore, scanPage, manualTempo, practice } = doc;
  const original = doc.scan ? {
    filename: doc.filename, path: doc.path,
    pages: doc.scan.pages.map(({ index, rotation, deskew, manual, status, xml, error, stage }) => ({ index, rotation, deskew, manual, status, xml, error, stage })),
  } : doc.original;
  return {
    id, xml, title, source, filename, path, projectPath, tracks, selected, lastRecorded,
    bpm, beats, view, layout, zoom, beat, transport, review, dirty, autoScore, scanPage, original, manualTempo,
    practice: { index: practice.index, active: practice.active, complete: practice.complete, mistakes: practice.mistakes },
  };
}

export function projectBytes(doc) {
  const data = snapshot(doc);
  delete data.projectPath;
  delete data.id;
  data.dirty = false;
  return new TextEncoder().encode(JSON.stringify({ format: 'piano-score-studio', version: 1, data })).buffer;
}

export async function projectData(file) {
  let project;
  try {
    project = JSON.parse(await file.text());
  } catch {
    throw new Error('琴谱工程文件无法读取。');
  }
  if (project?.format !== 'piano-score-studio' || project.version !== 1 || typeof project.data?.xml !== 'string') {
    throw new Error('这个文件不是受支持的琴谱工程。');
  }
  return { ...project.data, id: undefined, projectPath: undefined, dirty: false };
}

export function updateXml(doc, xml, { history = true, review = doc.review, source = doc.source } = {}) {
  const parsed = parseScore(xml, { allowEmpty: true });
  if (history && doc.xml) {
    doc.undo.push({ xml: doc.xml, review: doc.review, source: doc.source, title: doc.title, manualTempo: doc.manualTempo, bpm: doc.bpm });
    if (doc.undo.length > 25) doc.undo.shift();
    doc.redo.length = 0;
  }
  doc.parsed = parsed;
  doc.xml = serializeScore(parsed.root);
  doc.review = review;
  doc.source = source;
  doc.dirty = true;
  const previous = doc.practice;
  const currentGroup = previous.group;
  const wasActive = previous.active;
  const mistakes = previous.mistakes;
  previous.reset(parsed.groups);
  if (wasActive && !review && parsed.groups.length) {
    const next = parsed.groups.findIndex((group) =>
      group.bar > currentGroup.bar || (group.bar === currentGroup.bar && group.offset >= currentGroup.offset));
    previous.index = next < 0 ? parsed.groups.length - 1 : next;
    previous.mistakes = mistakes;
    previous.active = true;
  }
}

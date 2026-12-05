import JSZip from 'jszip';
import { maxScoreBytes, scanFormats, scoreFormats } from './formats.js';
const chromatic = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const semitones = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const letterNames = Object.keys(semitones);
const dynamicLevels = { pp: 44, p: 56, mp: 68, mf: 82, f: 98, ff: 114 };
const chordSuffixes = {
  major: '', minor: 'm', dominant: '7', 'major-seventh': 'maj7', 'minor-seventh': 'm7',
  diminished: 'dim', augmented: 'aug', 'suspended-second': 'sus2', 'suspended-fourth': 'sus4',
  'half-diminished': 'm7♭5', 'diminished-seventh': 'dim7', 'major-sixth': '6', 'minor-sixth': 'm6',
  'dominant-ninth': '9', 'major-ninth': 'maj9', 'minor-ninth': 'm9', power: '5',
};
const divisions = 4;
const durations = [[16, 'whole'], [12, 'half', true], [8, 'half'], [6, 'quarter', true], [4, 'quarter'], [3, 'eighth', true], [2, 'eighth'], [1, '16th']];
const quarterLengths = { whole: 4, half: 2, quarter: 1, eighth: .5, '16th': .25, '32nd': .125, '64th': .0625, breve: 8 };

export const noteName = (pitch) => `${chromatic[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
export function keyAlteration(step, fifths) {
  return fifths > 0 ? Number('FCGDAEB'.indexOf(step) < fifths) : -Number('BEADGCF'.indexOf(step) < -fifths);
}
const elements = (parent, name) => Array.from(parent.children).filter((child) => child.localName === name);
const element = (parent, name) => elements(parent, name)[0];
const value = (parent, name) => element(parent, name)?.textContent.trim();

function xmlDocument(text) {
  if (text.length > maxScoreBytes || /<!ENTITY\s/i.test(text)) throw new Error('文件过大，或含有不支持的 XML 实体。');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('XML 无法读取。请从制谱软件重新导出 MusicXML。');
  return doc;
}

function decodeXml(bytes) {
  const [first, second] = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 2));
  const encoding = first === 0xff && second === 0xfe ? 'utf-16le' :
    first === 0xfe && second === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding).decode(bytes);
}

async function unpackMusicXml(buffer) {
  const archive = await JSZip.loadAsync(buffer).catch(() => {
    throw new Error('MXL 压缩包无法读取。请重新导出 MXL 或改用 MusicXML。');
  });
  const readEntry = async (entry) => {
    if (!entry || entry.dir || entry._data.uncompressedSize > maxScoreBytes) {
      throw new Error('MXL 中的乐谱不存在或超过大小限制。');
    }
    return decodeXml(await entry.async('arraybuffer'));
  };
  const manifest = archive.file('META-INF/container.xml');
  if (!manifest) throw new Error('MXL 缺少乐谱目录。请重新导出标准 MXL 文件。');
  const roots = Array.from(xmlDocument(await readEntry(manifest)).getElementsByTagNameNS('*', 'rootfile'));
  const primary = roots.find((root) => root.getAttribute('media-type') === 'application/vnd.recordare.musicxml+xml') || roots[0];
  if (!primary) throw new Error('MXL 中没有可读取的 MusicXML 乐谱。');
  return readEntry(archive.file(primary.getAttribute('full-path')));
}

export async function decodeScoreData(bytes, compressed) {
  const data = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return compressed ? unpackMusicXml(data) : decodeXml(data);
}

export async function readScoreFile(file) {
  if (!file.size || file.size > maxScoreBytes) throw new Error('请选择非空、20 MB 以内的乐谱文件。');
  const extension = file.name.split('.').pop().toLowerCase();
  if (scoreFormats.includes(extension)) {
    const bytes = await file.arrayBuffer();
    return { xml: await decodeScoreData(bytes, extension === 'mxl') };
  }
  if (!scanFormats.includes(extension)) throw new Error('请选择 MusicXML、MXL、PDF、PNG、JPG 或 TIFF 乐谱。');
  throw new Error('请通过原件识别打开印刷谱。');
}

export async function compressScore(xml) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.recordare.musicxml', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>');
  zip.file('score.musicxml', xml);
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}

function toPartwise(doc) {
  const root = doc.documentElement;
  if (root.localName === 'score-partwise') return root;
  if (root.localName !== 'score-timewise') throw new Error('这个 XML 文件不是 MusicXML 五线谱。');
  const result = doc.createElement('score-partwise');
  for (const attribute of root.attributes) result.setAttribute(attribute.name, attribute.value);
  const sections = elements(root, 'measure');
  for (const child of root.children) {
    if (child.localName !== 'measure') result.append(child.cloneNode(true));
  }
  const list = element(root, 'part-list');
  for (const entry of list ? elements(list, 'score-part') : []) {
    const id = entry.getAttribute('id');
    const part = doc.createElement('part');
    part.setAttribute('id', id);
    for (const section of sections) {
      const contents = elements(section, 'part').find((child) => child.getAttribute('id') === id);
      const measure = section.cloneNode(false);
      if (contents) measure.append(...Array.from(contents.children, (child) => child.cloneNode(true)));
      part.append(measure);
    }
    result.append(part);
  }
  return result;
}

function getPitch(pitchNode) {
  const step = value(pitchNode, 'step');
  const octave = Number(value(pitchNode, 'octave'));
  const alter = Number(value(pitchNode, 'alter') ?? 0);
  const pitch = (octave + 1) * 12 + semitones[step] + alter;
  if (!Number.isInteger(octave) || !Number.isInteger(pitch) || pitch < 0 || pitch > 127) {
    throw new Error('谱中有无效音高或微分音。请在制谱软件中修正后重新导出。');
  }
  return { pitch, step, alter, octave };
}

function readDirection(node, position, units, bar, partIndex, staffBase) {
  const sound = element(node, 'sound');
  const types = elements(node, 'direction-type');
  const metronome = types.map((item) => element(item, 'metronome')).find(Boolean);
  const marked = metronome ? Number(value(metronome, 'per-minute')) *
    (quarterLengths[value(metronome, 'beat-unit')] || 1) * (element(metronome, 'beat-unit-dot') ? 1.5 : 1) : 0;
  const bpm = Number(sound?.getAttribute('tempo')) || marked;
  const offset = Math.max(0, position + Number(value(node, 'offset') || 0) / units);
  if (!Number.isFinite(offset)) return;
  const staff = staffBase + (Number(value(node, 'staff')) || 1);
  bar.directions.push({ node, partIndex, offset, staff });
  if (partIndex === 0 && Number.isFinite(bpm) && bpm >= 15 && bpm <= 400) bar.tempos.push({ offset, bpm });
  for (const type of types) {
    const pedal = element(type, 'pedal')?.getAttribute('type');
    if (['start', 'change', 'stop'].includes(pedal)) bar.pedals.push({ offset, pedal });
    const dynamics = element(type, 'dynamics');
    const name = dynamics?.firstElementChild?.localName;
    if (Object.hasOwn(dynamicLevels, name)) bar.dynamics.push({ offset, staff, velocity: dynamicLevels[name] });
  }
}

function harmonyLabel(node) {
  const name = (container, prefix) => {
    if (!container) return '';
    const step = value(container, prefix + '-step');
    const alter = Number(value(container, prefix + '-alter') || 0);
    if (!letterNames.includes(step) || !Number.isInteger(alter) || Math.abs(alter) > 2) return '';
    return step + (alter < 0 ? '♭'.repeat(-alter) : '♯'.repeat(alter));
  };
  const kind = element(node, 'kind');
  const root = name(element(node, 'root'), 'root');
  if (!root || !kind || node.getAttribute('print-object') === 'no') return '';
  const type = kind.textContent.trim();
  if (type === 'none') return 'N.C.';
  const bass = name(element(node, 'bass'), 'bass');
  return root + (kind.getAttribute('text') ?? chordSuffixes[type] ?? '') + (bass ? '/' + bass : '');
}

export function parseScore(xml, { allowEmpty = false } = {}) {
  const root = toPartwise(xmlDocument(xml));
  const parts = elements(root, 'part');
  if (!parts.length || parts.length > 2) throw new Error('请导入一到两个五线谱表的钢琴谱。');
  const entries = [];
  const bars = [];
  const onsets = new Map();
  let staffCount = 0;
  let barCount = 0;
  let hasRepeats = false;
  let hasGrace = false;
  parts.forEach((part, partIndex) => {
    let staffMax = 1;
    let units = 1;
    let key = { fifths: 0, mode: 'major' };
    let meter = { beats: 4, beatType: 4 };
    const ties = new Map();
    const measures = elements(part, 'measure');
    barCount = Math.max(barCount, measures.length);
    if (barCount > 400) throw new Error('第一版支持最多 400 小节。请分段导入。');
    measures.forEach((measure, bar) => {
      let position = 0;
      let priorOnset = 0;
      const measureNumber = measure.getAttribute('number') || String(bar + 1);
      const measureModel = bars[bar] ||= {
        index: bar, number: measureNumber, symbols: [], tempos: [], pedals: [], dynamics: [], directions: [], locations: [], harmonies: [],
        length: 0, key, meter, warnings: new Set(),
      };
      const location = { measure, staffBase: staffCount, units, before: null };
      measureModel.locations[partIndex] = location;
      let observed = 0;
      for (const node of measure.children) {
        const kind = node.localName;
        if (kind === 'attributes') {
          const declared = Number(value(node, 'divisions') ?? units);
          if (!Number.isFinite(declared) || declared <= 0) throw new Error('谱中的时值单位无效。');
          units = declared;
          if (!location.before) location.units = units;
          const declaredStaves = Number(value(node, 'staves') ?? 1);
          if (![1, 2].includes(declaredStaves)) throw new Error('请导入一到两个五线谱表的钢琴谱。');
          staffMax = Math.max(staffMax, declaredStaves);
          const hasOtherLines = elements(node, 'staff-details').some((staff) => Number(value(staff, 'staff-lines') ?? 5) !== 5);
          const hasOtherClef = elements(node, 'clef').some((clef) => ['TAB', 'percussion', 'jianpu'].includes(value(clef, 'sign')));
          if (hasOtherLines || hasOtherClef) throw new Error('这份文件含有简谱、六线谱或其他谱表。请选择钢琴五线谱。');
          const nextKey = element(node, 'key');
          if (nextKey) {
            const fifths = Number(value(nextKey, 'fifths') || 0);
            key = { fifths: Math.max(-7, Math.min(7, fifths || 0)), mode: value(nextKey, 'mode') || 'major' };
            if (position || element(nextKey, 'key-step')) measureModel.warnings.add('小节内转调或特殊调号');
          }
          const nextMeter = element(node, 'time');
          if (nextMeter) {
            const beats = (value(nextMeter, 'beats') || '').split('+').reduce((sum, term) => sum + Number(term), 0);
            const beatType = Number(value(nextMeter, 'beat-type'));
            if (beats > 0 && beats <= 32 && beatType > 0 && beatType <= 64) meter = { beats, beatType };
            if (elements(nextMeter, 'beats').length > 1) measureModel.warnings.add('混合拍号');
          }
          if (partIndex === 0 && !position) {
            measureModel.key = key;
            measureModel.meter = meter;
          }
        }
        if (kind === 'barline' && element(node, 'repeat')) hasRepeats = true;
        if (kind === 'direction') {
          const sound = element(node, 'sound');
          if (sound && ['dacapo', 'dalsegno', 'tocoda', 'fine'].some((attribute) => sound.hasAttribute(attribute))) hasRepeats = true;
          readDirection(node, position, units, measureModel, partIndex, staffCount);
        }
        if (kind === 'harmony' && partIndex === 0 && Number(value(node, 'staff') || 1) === 1) {
          const label = harmonyLabel(node);
          const offset = position + Number(value(node, 'offset') || 0) / units;
          if (label && Number.isFinite(offset) && offset >= 0) measureModel.harmonies.push({ offset, label });
        }
        if (!location.before && ['note', 'backup', 'forward'].includes(kind)) location.before = node;
        if (kind === 'backup' || kind === 'forward') {
          const length = Number(value(node, 'duration')) / units;
          if (!Number.isFinite(length) || length <= 0) throw new Error('谱中有无法读取的时值偏移。');
          position += (kind === 'backup' ? -1 : 1) * length;
          position = Math.max(0, position);
        }
        if (kind !== 'note') continue;
        if (element(node, 'unpitched')) throw new Error('这份谱含有无固定音高的打击乐，请导入钢琴五线谱。');
        const grace = Boolean(element(node, 'grace'));
        hasGrace ||= grace;
        const chord = Boolean(element(node, 'chord'));
        const offset = chord ? priorOnset : position;
        const length = grace ? 0 : Number(value(node, 'duration')) / units;
        if (!grace && (!Number.isFinite(length) || length <= 0)) throw new Error('谱中有无法读取的音符时值。');
        if (!chord && !grace) {
          priorOnset = offset;
          position += length;
        }
        observed = Math.max(observed, offset + length, position);
        const staff = Number(value(node, 'staff') ?? 1);
        if (![1, 2].includes(staff)) throw new Error('谱中有无法读取的谱表编号。');
        staffMax = Math.max(staff, staffMax);
        const pitchNode = element(node, 'pitch');
        const pitchInfo = pitchNode ? getPitch(pitchNode) : { pitch: null };
        const { pitch } = pitchInfo;
        const tieTypes = [...elements(node, 'tie'), ...elements(node, 'notations').flatMap((item) => elements(item, 'tied'))]
          .map((tie) => tie.getAttribute('type'));
        const continued = tieTypes.includes('stop') || tieTypes.includes('continue');
        const sustains = tieTypes.includes('start') || tieTypes.includes('continue');
        const voice = value(node, 'voice') || '1';
        const printed = node.getAttribute('print-object') !== 'no';
        const tuplet = element(node, 'time-modification');
        if (grace) measureModel.warnings.add('装饰音');
        if (tuplet) measureModel.warnings.add('连音组');
        if (node.querySelector('ornaments, glissando, slide, arpeggiate, bend')) measureModel.warnings.add('演奏记号');
        const entry = {
          node, ...pitchInfo, bar, measureNumber, staff: staffCount + staff, partIndex, offset, chord, voice,
          length, grace, type: value(node, 'type'), dots: elements(node, 'dot').length,
          wholeRest: element(node, 'rest')?.getAttribute('measure') === 'yes',
          continued, sustains, key, tuplet: tuplet ? value(tuplet, 'actual-notes') : null,
        };
        if (printed && (pitchNode || element(node, 'rest'))) {
          entry.symbolIndex = measureModel.symbols.length;
          measureModel.symbols.push(entry);
        }
        if (!pitchNode) continue;
        const tieKey = `${staff}:${voice}:${pitch}`;
        const previous = continued && ties.get(tieKey);
        entry.chain = previous || [];
        entry.chain.push(entry);
        entries.push(entry);
        if (sustains) ties.set(tieKey, entry.chain);
        else if (continued) ties.delete(tieKey);
        if (!grace && !previous && printed) {
          const key = `${bar}:${Math.round(offset * 1_000_000)}`;
          if (!onsets.has(key)) onsets.set(key, { bar, offset, measureNumber, pitches: new Set() });
          onsets.get(key).pitches.add(pitch);
        }
      }
      const nominal = meter.beats * 4 / meter.beatType;
      const pickup = measure.getAttribute('implicit') === 'yes' || (bar === 0 && observed > 0 && observed < nominal);
      measureModel.length = Math.max(measureModel.length, pickup && observed > 0 ? observed : Math.max(nominal, observed));
    });
    staffCount += staffMax;
  });
  if (![1, 2].includes(staffCount)) throw new Error('请选择包含一个或两个五线谱表的钢琴谱。');
  const groups = [...onsets.values()].sort((a, b) => a.bar - b.bar || a.offset - b.offset);
  if (!allowEmpty && !groups.length) throw new Error('没有读到可以练习的音符。请检查原谱或重新识别。');
  const work = element(root, 'work');
  const title = value(root, 'movement-title') || (work && value(work, 'work-title')) || '未命名乐谱';
  let beat = 0;
  for (const bar of bars) {
    bar.start = beat;
    beat += bar.length;
  }
  return { root, title, barCount, staffCount, groups, entries, hasRepeats, hasGrace, bars, totalBeats: beat };
}

function pitchParts(pitch, preferFlats = false) {
  const name = chromatic[pitch % 12];
  const octave = Math.floor(pitch / 12) - 1;
  if (preferFlats && name.length > 1) return { step: letterNames[letterNames.indexOf(name[0]) + 1], alter: -1, octave };
  return { step: name[0], alter: Number(name.length > 1), octave };
}

function keyPitchParts(pitch, fifths) {
  for (const step of letterNames) {
    const alter = keyAlteration(step, fifths);
    const written = semitones[step] + alter;
    if ((written + 12) % 12 === pitch % 12) {
      return { step, alter, octave: Math.floor((pitch - written) / 12) - 1 };
    }
  }
  return pitchParts(pitch, fifths < 0);
}

function writePitch(node, pitch) {
  const { step, alter, octave } = typeof pitch === 'number' ? pitchParts(pitch) : pitch;
  element(node, 'step').textContent = step;
  const oldAlter = element(node, 'alter');
  if (alter) {
    const accidental = oldAlter || node.ownerDocument.createElementNS(node.namespaceURI, 'alter');
    accidental.textContent = String(alter);
    if (!oldAlter) element(node, 'octave').before(accidental);
  } else {
    oldAlter?.remove();
  }
  element(node, 'octave').textContent = String(octave);
}

export function movePitch(entry, steps) {
  if (!steps) return entry;
  const at = entry.octave * 7 + letterNames.indexOf(entry.step) + steps;
  const octave = Math.floor(at / 7);
  const step = letterNames[at - octave * 7];
  const alter = keyAlteration(step, entry.key.fifths);
  const pitch = (octave + 1) * 12 + semitones[step] + alter;
  return pitch >= 0 && pitch <= 127 ? { pitch, step, alter, octave } : null;
}

function pitchAt(score, anchor, pitch, except = []) {
  return score.entries.some((note) => note.bar === anchor.bar && note.staff === anchor.staff && note.voice === anchor.voice &&
    Math.abs(note.offset - anchor.offset) < 1e-6 && note.pitch === pitch && note.grace === anchor.grace && !except.includes(note));
}

export function changePitch(entry, target, score) {
  const pitch = typeof target === 'number' ? target : target.pitch;
  if (pitch === entry.pitch && (typeof target === 'number' || target.step === entry.step)) return;
  if (score && entry.chain.some((item) => pitchAt(score, item, pitch, entry.chain))) throw new Error('此拍位已有相同音高。');
  const spelling = typeof target === 'number' ? pitchParts(target, entry.key.fifths < 0) : target;
  for (const item of entry.chain) {
    writePitch(element(item.node, 'pitch'), spelling);
    element(item.node, 'accidental')?.remove();
  }
}

const rhythmFields = new Set(['duration', 'voice', 'type', 'dot', 'time-modification', 'staff']);
const isChordMember = (node) => node?.localName === 'note' && element(node, 'chord');

export function addNote(score, anchor, pitch) {
  if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) throw new Error('请选择有效的音高。');
  if (anchor.grace) throw new Error('装饰音暂不支持直接添加音符。');
  const { node, wholeRest, length } = anchor;
  const create = (name) => node.ownerDocument.createElementNS(node.namespaceURI, name);
  const pitchNode = create('pitch');
  pitchNode.append(create('step'), create('octave'));
  writePitch(pitchNode, pitchParts(pitch, anchor.key.fifths < 0));

  if (anchor.pitch === null) {
    if (wholeRest) {
      const type = Object.keys(quarterLengths).find((key) => {
        const beats = quarterLengths[key];
        return length === beats || length === beats * 1.5;
      });
      if (!type) throw new Error('这个整小节休止无法换成单个音符，请先选择其他拍位。');
      const typeNode = element(node, 'type') || create('type');
      if (!typeNode.parentNode) (element(node, 'voice') || element(node, 'duration')).after(typeNode);
      typeNode.textContent = type;
      for (const dot of elements(node, 'dot')) dot.remove();
      if (length !== quarterLengths[type]) typeNode.after(create('dot'));
    }
    element(node, 'rest').replaceWith(pitchNode);
    return;
  }

  if (pitchAt(score, anchor, pitch)) {
    throw new Error('此拍位已有相同音高。');
  }
  let last = node;
  while (isChordMember(last.nextElementSibling)) last = last.nextElementSibling;
  const note = create('note');
  note.append(create('chord'), pitchNode, ...Array.from(node.children)
    .filter((child) => rhythmFields.has(child.localName))
    .map((child) => child.cloneNode(true)));
  last.after(note);
}

export function deleteNote(entry) {
  for (const { node, chord } of entry.chain) {
    if (!node.parentNode) continue;
    const next = node.nextElementSibling;
    if (chord) {
      node.remove();
    } else if (isChordMember(next)) {
      const measure = node.parentNode;
      let primary = next;
      let last = next;
      while (isChordMember(last.nextElementSibling)) {
        last = last.nextElementSibling;
        if (Number(value(last, 'duration')) > Number(value(primary, 'duration'))) primary = last;
      }
      const after = last.nextElementSibling;
      const difference = Number(value(node, 'duration')) - Number(value(primary, 'duration'));
      element(primary, 'chord').remove();
      node.replaceWith(primary);
      if (difference > 0) {
        // A shorter chord member must not pull later notes earlier.
        const forward = node.ownerDocument.createElementNS(node.namespaceURI, 'forward');
        const remaining = element(node, 'duration').cloneNode(false);
        remaining.textContent = String(difference);
        forward.append(remaining);
        measure.insertBefore(forward, after);
      }
    } else if (element(node, 'grace')) {
      node.remove();
    } else {
      const rest = node.ownerDocument.createElementNS(node.namespaceURI, 'rest');
      const time = Array.from(node.children).filter((child) => rhythmFields.has(child.localName));
      node.replaceChildren(rest, ...time);
    }
  }
}

export function serializeScore(root) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(root);
}

function notationElement(parent, name, text) {
  const node = parent.ownerDocument.createElementNS(parent.namespaceURI, name);
  if (text !== undefined) node.textContent = text;
  return node;
}

function tempoMark(mark, bpm, asWords = false) {
  const speed = String(Math.round(bpm * 100) / 100);
  if (asWords) {
    const words = notationElement(mark, 'words', '♩ = ' + speed);
    words.setAttribute('font-weight', 'bold');
    mark.append(words);
  } else {
    const metro = notationElement(mark, 'metronome');
    metro.append(notationElement(metro, 'beat-unit', 'quarter'), notationElement(metro, 'per-minute', speed));
    mark.append(metro);
  }
  const sound = notationElement(mark, 'sound');
  sound.setAttribute('tempo', speed);
  return sound;
}

function insertTempo(measure, bpm) {
  const direction = notationElement(measure, 'direction');
  direction.setAttribute('placement', 'above');
  const mark = notationElement(direction, 'direction-type');
  direction.append(mark, tempoMark(mark, bpm));
  const firstNote = measure.querySelector('note, forward');
  if (firstNote) firstNote.before(direction);
  else measure.append(direction);
}

function removeDirectionMark(direction, kind) {
  const sound = element(direction, 'sound');
  const hasTempo = sound?.hasAttribute('tempo');
  for (const type of elements(direction, 'direction-type')) {
    const words = kind === 'tempo' && hasTempo && /^♩\s*=\s*\d+$/.test(value(type, 'words') || '');
    const mark = kind === 'tempo' ? element(type, 'metronome') || (words && element(type, 'words')) : element(type, kind);
    if (!mark) continue;
    mark.remove();
    if (!type.children.length) type.remove();
  }
  if (kind === 'tempo' || kind === 'dynamics') sound?.removeAttribute(kind);
  if (sound && !sound.attributes.length && !sound.children.length) sound.remove();
  if (element(direction, 'direction-type')) return;
  if (!element(direction, 'sound')) direction.remove();
  else {
    const type = notationElement(direction, 'direction-type');
    const hidden = notationElement(type, 'other-direction');
    hidden.setAttribute('print-object', 'no');
    type.append(hidden);
    direction.prepend(type);
  }
}

export function insertStaffMark(score, target, kind, choice) {
  const { offset, bar: index } = target;
  const bar = score.bars[index];
  const staff = kind === 'tempo' ? 1 : target.staff;
  const partIndex = kind === 'tempo' ? 0 : bar.locations.findLastIndex((item) => item && staff > item.staffBase);
  const location = bar.locations[partIndex];
  if (!location) throw new Error('无法在这个谱表插入符号。');
  const { measure, units, staffBase, before } = location;
  const direction = notationElement(measure, 'direction');
  direction.setAttribute('placement', kind === 'tempo' ? 'above' : 'below');
  const mark = notationElement(direction, 'direction-type');
  let sound;
  if (kind === 'tempo') {
    if (!Number.isInteger(choice) || choice < 30 || choice > 300) throw new Error('速度请填 30–300 BPM。');
    // OSMD's engraved metronome mark is reserved for the opening of the score.
    sound = tempoMark(mark, choice, index > 0 || offset > 0);
  } else if (kind === 'dynamics' && Object.hasOwn(dynamicLevels, choice)) {
    const dynamics = notationElement(mark, 'dynamics');
    dynamics.append(notationElement(dynamics, choice));
    mark.append(dynamics);
    sound = notationElement(direction, 'sound');
    sound.setAttribute('dynamics', Math.round(100 * dynamicLevels[choice] / 90));
  } else if (kind === 'pedal' && ['start', 'stop'].includes(choice)) {
    const pedal = notationElement(mark, 'pedal');
    pedal.setAttribute('type', choice);
    pedal.setAttribute('line', 'no');
    pedal.setAttribute('sign', 'yes');
    mark.append(pedal);
  } else {
    throw new Error('请选择支持的乐谱符号。');
  }
  for (const previous of bar.directions) {
    if (previous.partIndex !== partIndex || Math.abs(previous.offset - offset) > 1e-5 ||
      (kind !== 'tempo' && previous.staff !== staff)) continue;
    removeDirectionMark(previous.node, kind);
  }
  direction.append(mark);
  if (offset > 0) {
    const placement = notationElement(direction, 'offset', Number((offset * units).toFixed(6)));
    placement.setAttribute('sound', 'yes');
    direction.append(placement);
  }
  direction.append(notationElement(direction, 'staff', staff - staffBase));
  if (sound) direction.append(sound);
  measure.insertBefore(direction, before || elements(measure, 'barline').find((node) => node.getAttribute('location') !== 'left') || null);
}

export function toggleArticulation(note, kind) {
  if (!['staccato', 'accent', 'tenuto', 'fermata'].includes(kind)) throw new Error('请选择支持的音符符号。');
  const node = note.node;
  const notations = element(node, 'notations') || notationElement(node, 'notations');
  const container = kind === 'fermata' ? notations : element(notations, 'articulations') || notationElement(notations, 'articulations');
  const existing = element(container, kind);
  if (existing) {
    existing.remove();
    if (container !== notations && !container.children.length) container.remove();
    if (!notations.children.length) notations.remove();
    return false;
  }
  container.append(notationElement(container, kind, kind === 'fermata' ? 'normal' : undefined));
  if (container !== notations && !container.parentNode) notations.append(container);
  if (!notations.parentNode) node.insertBefore(notations, Array.from(node.children).find((child) => ['lyric', 'play', 'listen'].includes(child.localName)) || null);
  return true;
}

function setScoreTitle(root, title) {
  const doc = root.ownerDocument;
  let work = element(root, 'work');
  if (!work) {
    work = doc.createElement('work');
    root.prepend(work);
  }
  let heading = element(work, 'work-title');
  if (!heading) {
    heading = doc.createElement('work-title');
    work.append(heading);
  }
  heading.textContent = title;
  const movement = element(root, 'movement-title');
  if (movement) movement.textContent = title;
}

export function scoreWithTitle(xml, parsed, title) {
  if (parsed.title === title) return xml;
  const root = parsed.root.cloneNode(true);
  setScoreTitle(root, title);
  return serializeScore(root);
}

export function scoreHeader(xml, title, bpm) {
  const { root } = parseScore(xml, { allowEmpty: true });
  setScoreTitle(root, title);
  const first = element(element(root, 'part'), 'measure');
  for (const node of [...first.children]) {
    if (['note', 'forward', 'backup'].includes(node.localName)) break;
    if (node.localName !== 'direction' || Number(value(node, 'offset') || 0) !== 0) continue;
    removeDirectionMark(node, 'tempo');
  }
  insertTempo(first, bpm);
  return serializeScore(root);
}

export function sliceScore(xml, from, to, bpm, replaceTempo = false) {
  const { root } = parseScore(xml, { allowEmpty: true });
  const doc = root.ownerDocument;
  const attributesOrder = ['divisions', 'key', 'time', 'staves', 'part-symbol', 'instruments', 'clef', 'staff-details', 'transpose', 'directive', 'measure-style'];
  elements(root, 'part').forEach((part, partIndex) => {
    const measures = elements(part, 'measure');
    const first = measures[from];
    if (!first) return;
    if (from > 0) {
      const previous = new Map();
      const key = (node) => node.localName + ':' + (node.getAttribute('number') || '1');
      for (const measure of measures.slice(0, from)) {
        for (const item of elements(measure, 'attributes')) {
          for (const child of item.children) previous.set(key(child), child);
        }
      }
      const opening = [...first.children].find((node) => !['print', 'barline', 'direction'].includes(node.localName));
      const firstAttributes = opening?.localName === 'attributes' ? opening : null;
      for (const child of firstAttributes?.children || []) previous.set(key(child), child);
      if (previous.size) {
        const attributes = doc.createElement('attributes');
        const items = [...previous.values()].sort((a, b) => attributesOrder.indexOf(a.localName) - attributesOrder.indexOf(b.localName));
        for (const item of items) attributes.append(item.cloneNode(true));
        if (firstAttributes) firstAttributes.replaceWith(attributes);
        else first.prepend(attributes);
      }
    }
    for (const print of elements(first, 'print')) {
      print.removeAttribute('new-page');
      print.removeAttribute('new-system');
    }
    measures.forEach((measure, index) => { if (index < from || index >= to) measure.remove(); });
    if (replaceTempo) {
      for (const direction of part.querySelectorAll('direction')) removeDirectionMark(direction, 'tempo');
      for (const sound of part.querySelectorAll('measure > sound[tempo]')) sound.removeAttribute('tempo');
    }
    if (partIndex === 0 && (from > 0 || replaceTempo) && bpm) insertTempo(first, bpm);
  });
  return serializeScore(root);
}

function splitDuration(start, length) {
  const offset = start % divisions;
  const available = offset ? Math.min(length, divisions - offset) : length;
  return durations.find(([duration]) => duration <= available);
}

function scoreNote({ pitch, voice, start, end, duration, type, dot, chord, wholeRest, fifths }) {
  const attributes = `<duration>${duration}</duration><voice>${voice}</voice><type>${type}</type>${dot ? '<dot/>' : ''}<staff>${voice}</staff>`;
  if (!pitch) return `<note><rest${wholeRest ? ' measure="yes"' : ''}/>${attributes}</note>`;
  const { step, alter, octave } = keyPitchParts(pitch.pitch, fifths);
  const stops = pitch.start < start;
  const continues = pitch.end > end;
  const ties = [stops && 'stop', continues && 'start'].filter(Boolean);
  return `<note>${chord ? '<chord/>' : ''}<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`
    + ties.map((tie) => `<tie type="${tie}"/>`).join('')
    + attributes + (ties.length ? `<notations>${ties.map((tie) => `<tied type="${tie}"/>`).join('')}</notations>` : '')
    + '</note>';
}

function writeHarmony({ root, kind, bass }, fifths) {
  const named = (pitch, tag) => {
    const { step, alter } = keyPitchParts(pitch, fifths);
    return `<${tag}><${tag}-step>${step}</${tag}-step>${alter ? `<${tag}-alter>${alter}</${tag}-alter>` : ''}</${tag}>`;
  };
  return '<harmony placement="above">' + named(root, 'root') + '<kind>' + kind + '</kind>' +
    (Number.isInteger(bass) && bass !== root ? named(bass, 'bass') : '') + '<staff>1</staff></harmony>';
}

function writeStaff(notes, voice, start, length, fifths, harmonies = []) {
  if (!notes.length && !harmonies.length) return scoreNote({ voice, duration: length, type: 'whole', wholeRest: true });
  const end = start + length;
  const cuts = new Set([start, end]);
  for (const note of notes) {
    cuts.add(Math.max(start, note.start));
    cuts.add(Math.min(end, note.end));
  }
  const labels = new Map(harmonies.map((harmony) => [harmony.tick, harmony]));
  for (const tick of labels.keys()) cuts.add(tick);
  const points = [...cuts].sort((a, b) => a - b);
  const lines = [];
  for (let index = 0; index < points.length - 1; index++) {
    let at = points[index];
    const until = points[index + 1];
    if (labels.has(at)) lines.push(writeHarmony(labels.get(at), fifths));
    const active = notes.filter((note) => note.start <= at && note.end >= until).sort((a, b) => a.pitch - b.pitch);
    while (at < until) {
      const [duration, type, dot] = splitDuration(at - start, until - at);
      const fragment = { voice, start: at, end: at + duration, duration, type, dot, fifths };
      if (active.length) {
        active.forEach((pitch, i) => lines.push(scoreNote({ ...fragment, pitch, chord: i > 0 })));
      } else {
        lines.push(scoreNote(fragment));
      }
      at += duration;
    }
  }
  return lines.join('\n');
}

const escapeXml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function performanceScore(notes, { bpm, beats, title, gridOffset = 0, fifths = 0, mode = 'major', harmonies = [], leftDynamic }) {
  const ticksPerSecond = divisions * bpm / 60;
  const barLength = divisions * beats;
  const tracks = [new Map(), new Map()];
  const timed = notes.map((note) => {
    const start = Math.max(0, Math.round((note.start - gridOffset) * ticksPerSecond));
    return { pitch: note.pitch, staff: note.staff, start, end: Math.max(start + 1, Math.round((note.end - gridOffset) * ticksPerSecond)) };
  }).sort((a, b) => a.start - b.start);
  let last = 1;
  for (const note of timed) {
    const staff = note.staff ?? (note.pitch >= 60 ? 1 : 2);
    const track = tracks[staff - 1];
    if (!track.has(note.pitch)) track.set(note.pitch, []);
    const same = track.get(note.pitch);
    const prior = same.at(-1);
    if (prior?.start === note.start) prior.end = Math.max(prior.end, note.end);
    else {
      if (prior && prior.end > note.start) prior.end = note.start;
      same.push(note);
    }
    last = Math.max(last, note.end);
  }
  const bars = Array.from({ length: Math.ceil(last / barLength) }, () => [[], []]);
  tracks.forEach((track, staff) => {
    for (const same of track.values()) {
      for (const note of same) {
        for (let bar = Math.floor(note.start / barLength); bar <= Math.floor((note.end - 1) / barLength); bar++) {
          bars[bar][staff].push(note);
        }
      }
    }
  });
  const labels = new Map();
  for (const harmony of harmonies) {
    const tick = Math.round(harmony.beat * divisions);
    const bar = Math.floor(tick / barLength);
    if (tick < 0 || bar >= bars.length || !Object.hasOwn(chordSuffixes, harmony.kind)) continue;
    if (!labels.has(bar)) labels.set(bar, []);
    labels.get(bar).push({ ...harmony, tick });
  }
  const dynamics = Object.hasOwn(dynamicLevels, leftDynamic) ?
    `<direction placement="below"><direction-type><dynamics><${leftDynamic}/></dynamics></direction-type><staff>2</staff></direction>` : '';
  const opening = `<attributes><divisions>${divisions}</divisions><key><fifths>${fifths}</fifths><mode>${mode}</mode></key><time><beats>${beats}</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${bpm}"/></direction>${dynamics}`;
  const body = bars.map(([treble, bass], index) =>
    `<measure number="${index + 1}">\n${index === 0 ? opening : ''}
${writeStaff(treble, 1, index * barLength, barLength, fifths, labels.get(index))}
<backup><duration>${barLength}</duration></backup>
${writeStaff(bass, 2, index * barLength, barLength, fifths)}
</measure>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
<work><work-title>${escapeXml(title)}</work-title></work>
<part-list><score-part id="P1"><part-name>Piano</part-name><part-abbreviation>Pno.</part-abbreviation></score-part></part-list>
<part id="P1">
${body}
</part>
</score-partwise>`;
}

export function demoScore() {
  const quarterNotes = [
    [0, 60], [1, 62], [2, 64], [3, 67],
    [4, 64, 2], [4, 67, 2], [6, 65], [7, 64],
    [8, 62], [9, 64], [10, 65], [11, 62],
    [12, 60, 4], [12, 64, 4],
    [2, 48, 2], [4, 48, 2], [6, 53, 2],
    [8, 55, 2], [10, 43, 2], [12, 48, 4],
  ];
  const bpm = 84;
  const beat = 60 / bpm;
  return performanceScore(quarterNotes.map(([start, pitch, length = 1]) =>
    ({ pitch, start: start * beat, end: (start + length) * beat })), { bpm, beats: 4, title: 'Morning Study' });
}

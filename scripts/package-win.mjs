import { packager } from '@electron/packager';
import { access, copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = await realpath(fileURLToPath(new URL('..', import.meta.url)));
const work = path.join(root, '.tools');
const engine = path.join(work, 'Audiveris', 'Audiveris');
const songs = path.join(work, 'SongAnalysis', 'bundle', 'SongAnalysis');
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error('Expected a numeric app version.');
const output = path.join(root, 'release', 'v' + manifest.version);

await access(path.join(engine, 'Audiveris.exe')).catch(() => {
  throw new Error('Run npm run setup:omr to prepare the Audiveris Windows runtime before packaging.');
});
await Promise.all([
  access(path.join(songs, 'runtime', 'python.exe')),
  ...['vocals', 'drums', 'bass', 'other'].map((stem) => access(path.join(songs, 'models', stem + '.onnx'))),
]).catch(() => { throw new Error('Run npm run setup:song before packaging song analysis.'); });
await mkdir(output, { recursive: true });
if (await realpath(output) !== output) throw new Error('The release directory must be inside the project.');

const icon = path.join(work, 'piano-studio.ico');
const svg = await readFile(path.join(root, 'desktop', 'icon.svg'));
const sizes = [16, 32, 48, 64, 128, 256];
const images = await Promise.all(sizes.map((size) => sharp(svg).resize(size, size).png().toBuffer()));
const directory = Buffer.alloc(6 + 16 * sizes.length);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;
images.forEach((image, index) => {
  const entry = 6 + 16 * index;
  directory[entry] = directory[entry + 1] = sizes[index] % 256;
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(image.length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += image.length;
});
await writeFile(icon, Buffer.concat([directory, ...images]));

const notices = path.join(work, 'THIRD-PARTY-NOTICES.txt');
const licenseFiles = [
  ['OpenSheetMusicDisplay 2.2.1 | https://github.com/opensheetmusicdisplay/opensheetmusicdisplay', 'node_modules/opensheetmusicdisplay/LICENSE'],
  ['JSZip 3.10.1 | https://github.com/Stuk/jszip', 'node_modules/jszip/LICENSE.markdown'],
  ['PDF.js 6.5.438 | https://github.com/mozilla/pdf.js', 'node_modules/pdfjs-dist/LICENSE'],
  ['UTIF.js 3.1.0 | https://github.com/photopea/UTIF.js', 'node_modules/utif/LICENSE'],
  ['Tone.js MIDI 2.0.28 | https://github.com/Tonejs/Midi', 'node_modules/@tonejs/midi/LICENSE.md'],
  ['Spotify Basic Pitch TS 1.0.1 and its pretrained model | https://github.com/spotify/basic-pitch-ts\nTensorFlow.js 3.21.0 | https://github.com/tensorflow/tfjs | Copyright Google LLC\nApache License, Version 2.0', 'node_modules/@spotify/basic-pitch/LICENSE'],
  ['VexFlow 1.2.93 | https://github.com/0xfe/vexflow', 'node_modules/vexflow/LICENSE'],
  ['Spleeter 4stems | Deezer MIT models, ONNX conversion Apache-2.0\nhttps://github.com/deezer/spleeter\nhttps://huggingface.co/Best-Practice/spleeter-4stems-onnx/tree/486643021f18a4d057d282fff1d11b89a30e9887\nThe inference pipeline is adapted for tiled local analysis.', '.tools/SongAnalysis/bundle/SongAnalysis/models/NOTICE.txt'],
  ['Spleeter ONNX conversion license', '.tools/SongAnalysis/bundle/SongAnalysis/models/LICENSE.txt'],
  ['SwiftF0 0.1.2 | MIT | https://github.com/lars76/swift-f0', '.tools/SongAnalysis/bundle/SongAnalysis/runtime/Lib/site-packages/swift_f0-0.1.2.dist-info/licenses/LICENSE'],
  ['librosa 0.11.0 | ISC | https://github.com/librosa/librosa', '.tools/SongAnalysis/bundle/SongAnalysis/runtime/Lib/site-packages/librosa-0.11.0.dist-info/LICENSE.md'],
  ['ONNX Runtime 1.23.2 | MIT | https://github.com/microsoft/onnxruntime', '.tools/SongAnalysis/bundle/SongAnalysis/runtime/Lib/site-packages/onnxruntime/LICENSE'],
  ['Python 3.13.14 portable runtime. Dependency license notices are also preserved in SongAnalysis/runtime/Lib/site-packages.', '.tools/SongAnalysis/bundle/SongAnalysis/runtime/LICENSE.txt'],
  ['LAME.js (@breezystack/lamejs) 1.2.7 | LGPL-3.0\nSource: https://github.com/shijinyu/lamejs\nLAME: https://lame.sourceforge.io/\nThe unmodified encoder is separately replaceable in resources/AudioCodecs/node_modules.', 'node_modules/@breezystack/lamejs/LICENSE'],
  ['libflac.js 5.6.0 | https://github.com/mmig/libflac.js', 'node_modules/libflacjs/LICENSE'],
  ['Audiveris 5.11.0 | Unmodified Windows Console release\nSource: https://github.com/Audiveris/audiveris/tree/5.11.0\nRelease: https://github.com/Audiveris/audiveris/releases/tag/5.11.0', 'desktop/Audiveris-LICENSE.txt'],
];
const licenses = await Promise.all(licenseFiles.map(async ([title, file]) => `${title}\n\n${await readFile(path.join(root, file), 'utf8')}`));
await writeFile(notices, licenses.join('\n\n----------------------------------------\n\n'));

const codecs = path.join(work, 'AudioCodecs');
await Promise.all([
  'desktop/audio-encoder.mjs',
  'node_modules/@breezystack/lamejs/package.json',
  'node_modules/@breezystack/lamejs/LICENSE',
  'node_modules/@breezystack/lamejs/dist/lamejs.js',
  'node_modules/libflacjs/package.json',
  'node_modules/libflacjs/LICENSE',
  'node_modules/libflacjs/index.js',
  'node_modules/libflacjs/dist/libflac.js',
  'node_modules/libflacjs/lib/encoder.js',
  'node_modules/libflacjs/lib/utils/data-utils.js',
  'node_modules/libflacjs/lib/utils/flac-utils.js',
].map(async (file) => {
  const target = path.join(codecs, file.replace(/^desktop\//, ''));
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(path.join(root, file), target);
}));

const applicationFiles = /^\/(?:package\.json$|src(?:\/formats\.js)?$|dist(?:\/|$)|desktop(?:\/(?:main\.mjs|preload\.cjs|recognition\.mjs|files\.mjs|song-analysis\.mjs))?$)/;
const builds = await packager({
  dir: root,
  out: output,
  name: 'PianoScoreStudio',
  executableName: 'PianoScoreStudio',
  platform: 'win32',
  arch: 'x64',
  electronVersion: manifest.devDependencies.electron,
  appVersion: manifest.version,
  overwrite: true,
  asar: true,
  prune: false,
  ignore: (file) => Boolean(file && !applicationFiles.test(file)),
  icon,
  win32metadata: { CompanyName: 'Piano Score Studio', FileDescription: '琴谱工作台', ProductName: '琴谱工作台' },
  extraResource: [engine, codecs, songs, path.join(root, 'desktop', 'song-analysis.py'), notices],
});
for (const build of builds) console.log(path.join(build, 'PianoScoreStudio.exe'));

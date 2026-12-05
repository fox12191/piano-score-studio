import { parentPort, workerData } from 'node:worker_threads';

async function mp3(samples, rate) {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const encoder = new Mp3Encoder(1, rate, 192);
  const chunks = [];
  for (let start = 0; start < samples.length; start += 1152) {
    const block = encoder.encodeBuffer(samples.subarray(start, start + 1152));
    if (block.length) chunks.push(block);
  }
  chunks.push(encoder.flush());
  return new Blob(chunks).arrayBuffer();
}

async function flac(samples, rate) {
  const [{ default: createFlac }, { Encoder }, { exportFlacFile }] = await Promise.all([
    import('libflacjs'), import('libflacjs/lib/encoder.js'), import('libflacjs/lib/utils/flac-utils.js'),
  ]);
  const codec = createFlac('release');
  if (!codec.isReady()) await new Promise((resolve) => codec.on('ready', resolve));
  const encoder = new Encoder(codec, {
    sampleRate: rate, channels: 1, bitsPerSample: 16, compression: 5, totalSamples: samples.length,
  });
  try {
    for (let start = 0; start < samples.length; start += 4096) {
      const block = Int32Array.from(samples.subarray(start, start + 4096));
      if (!encoder.encode(block, block.length)) throw new Error('无法编码 FLAC 样本。');
    }
    if (!encoder.encode() || !encoder.metadata) throw new Error('无法完成 FLAC 编码。');
    return await exportFlacFile(encoder.rawData, encoder.metadata, false).arrayBuffer();
  } finally {
    encoder.destroy();
  }
}

const { kind, samples, rate } = workerData;
try {
  const bytes = await (kind === 'mp3' ? mp3 : flac)(samples, rate);
  parentPort.postMessage({ bytes }, [bytes]);
} catch (error) {
  console.error('Audio encoder:', error);
  parentPort.postMessage({ error: '无法生成 ' + kind.toUpperCase() + '。请重试或导出 WAV。' });
}

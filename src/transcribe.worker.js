import { BasicPitch, noteFramesToTime, outputToNotesPoly } from '@spotify/basic-pitch';
import { setBackend } from '@tensorflow/tfjs';

self.onmessage = async ({ data: samples }) => {
  try {
    await setBackend('cpu');
    const modelUrl = new URL('/assets/basic-pitch/model.json', self.location.href);
    const model = new BasicPitch(modelUrl.href);
    await model.model;
    const frames = [];
    const onsets = [];
    await model.evaluateModel(samples, (batchFrames, batchOnsets) => {
      frames.push(...batchFrames);
      onsets.push(...batchOnsets);
    }, (progress) => self.postMessage({ progress }));
    const notes = noteFramesToTime(outputToNotesPoly(frames, onsets));
    self.postMessage({ notes });
  } catch (error) {
    console.error('Basic Pitch inference failed', error);
    self.postMessage({ error: '本地音符识别失败。请确认使用完整的程序目录，或缩短音频片段后重试。' });
  }
};

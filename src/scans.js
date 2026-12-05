import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { decodeScoreData, parseScore, serializeScore } from './score.js';

const maxPages = 100;
const maxPixels = 35_000_000;
const normalizeRotation = (value) => ((value % 360) + 360) % 360;

export function importError(stage, message, detail = '') {
  return Object.assign(new Error(message), { stage, detail });
}

function canvas(width, height) {
  const output = document.createElement('canvas');
  output.width = Math.max(1, Math.round(width));
  output.height = Math.max(1, Math.round(height));
  return output;
}

function makePages(count) {
  if (!count || count > maxPages) throw new Error('请将原件拆成每份 1–100 页。');
  return Array.from({ length: count }, (_, index) => ({ index, rotation: null, status: 'waiting', xml: '' }));
}

export async function openScan(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  const bytes = await file.arrayBuffer();
  const pdf = extension === 'pdf';
  const tiff = extension === 'tiff' || extension === 'tif';
  try {
    if (pdf) {
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;
      const assets = new URL('/assets/', window.location.href).href;
      const task = pdfjs.getDocument({
        data: bytes, cMapUrl: assets + 'pdf-cmaps/', cMapPacked: true,
        standardFontDataUrl: assets + 'pdf-fonts/', useWasm: false, useWorkerFetch: false,
        isEvalSupported: false, enableXfa: false,
      });
      try {
        const doc = await task.promise;
        return {
          file, pages: makePages(doc.numPages), dispose: () => task.destroy().catch(() => {}),
          async raster(index, edge) {
            const page = await doc.getPage(index + 1);
            const original = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: edge / Math.max(original.width, original.height) });
            const out = canvas(viewport.width, viewport.height);
            await page.render({ canvasContext: out.getContext('2d'), viewport, background: '#fff' }).promise;
            page.cleanup();
            return out;
          },
        };
      } catch (error) {
        await task.destroy().catch(() => {});
        if (error.name === 'PasswordException') throw new Error('这个 PDF 需要密码，请先保存一份解锁副本。');
        throw error;
      }
    }
    if (tiff) {
      const { default: UTIF } = await import('utif');
      const ifds = UTIF.decode(bytes);
      const images = ifds.filter((item) => item.t256 && item.t257 && !(item.t254?.[0] & 1));
      return {
        file, pages: makePages(images.length),
        async raster(index, edge) {
          const image = images[index];
          const [width, height] = [image.t256[0], image.t257[0]];
          if (width * height > maxPixels) throw new Error('TIFF 像素过多，请缩小图片后再打开。');
          UTIF.decodeImage(bytes, image, ifds);
          const decoded = UTIF.toRGBA8(image);
          const raw = canvas(width, height);
          raw.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(decoded), width, height), 0, 0);
          image.data = null;
          return resizeImage(raw, edge);
        },
      };
    }
    const jpeg = extension === 'jpg' || extension === 'jpeg';
    const prefix = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8));
    if ((jpeg && (prefix[0] !== 255 || prefix[1] !== 216)) ||
        (!jpeg && (prefix[0] !== 137 || prefix[1] !== 80 || prefix[2] !== 78 || prefix[3] !== 71))) {
      throw new Error('文件内容与扩展名不符，或图片已经损坏。');
    }
    const bitmap = await createImageBitmap(file);
    if (bitmap.width * bitmap.height > maxPixels) {
      bitmap.close();
      throw new Error('图片像素过多，请缩小后再打开。');
    }
    return { file, pages: makePages(1), raster: async (_index, edge) => resizeImage(bitmap, edge), dispose: () => bitmap.close() };
  } catch (error) {
    throw importError(pdf ? 'PDF 转图' : '读取图片', '无法打开原件。' + error.message, error.stack);
  }
}

function resizeImage(image, edge) {
  const scale = edge / Math.max(image.width, image.height);
  const out = canvas(image.width * scale, image.height * scale);
  const context = out.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, out.width, out.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, out.width, out.height);
  return out;
}

function rotated(image, degrees, pad = 0) {
  const radians = degrees * Math.PI / 180;
  const sine = Math.abs(Math.sin(radians));
  const cosine = Math.abs(Math.cos(radians));
  const out = canvas(image.width * cosine + image.height * sine + 2 * pad, image.width * sine + image.height * cosine + 2 * pad);
  const context = out.getContext('2d', { willReadFrequently: Boolean(pad) });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, out.width, out.height);
  context.translate(out.width / 2, out.height / 2);
  context.rotate(radians);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, -image.width / 2, -image.height / 2);
  context.resetTransform();
  return out;
}

function grayPixels(image) {
  const { width, height } = image;
  const bytes = image.getContext('2d').getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = (bytes[j] * 77 + bytes[j + 1] * 150 + bytes[j + 2] * 29) >> 8;
  }
  return gray;
}

function lineStrength(gray, width, height, angle) {
  const rows = new Float32Array(height + width);
  const tangent = Math.tan(angle * Math.PI / 180);
  const shift = Math.floor(width / 2);
  const offsets = Array.from({ length: width }, (_, x) => Math.round((x - shift) * tangent) + shift);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const luma = gray[y * width + x];
      if (luma < 158) rows[y + offsets[x]] += (158 - luma) / 158;
    }
  }
  // Long staff lines stand out in a projection even on yellow paper.
  return rows.reduce((sum, row) => sum + (row / width) ** 3, 0) / height;
}

export async function detectPage(scan, page) {
  if (page.rotation !== null) return;
  const thumb = await scan.raster(page.index, 710);
  const sideways = rotated(thumb, 270);
  const candidates = [thumb, sideways].map((image) => {
    const gray = grayPixels(image);
    let best = { angle: 0, score: lineStrength(gray, image.width, image.height, 0) };
    for (const angle of [-3, -2, -1, -.5, .5, 1, 2, 3]) {
      const score = lineStrength(gray, image.width, image.height, angle);
      if (score > best.score * 1.06) best = { angle, score };
    }
    return best;
  });
  const side = candidates[1].score > candidates[0].score * 1.3;
  page.rotation = side ? 270 : 0;
  page.deskew = candidates[Number(side)].angle;
}

function normalize(image) {
  const context = image.getContext('2d');
  const pixels = context.getImageData(0, 0, image.width, image.height);
  const { data } = pixels;
  const histogram = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const gray = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    histogram[gray]++;
    data[i] = gray;
  }
  const total = image.width * image.height;
  const percentile = (p) => {
    let count = 0;
    return histogram.findIndex((amount) => (count += amount) >= total * p);
  };
  const shadow = percentile(.006);
  const highlight = percentile(.93);
  const low = highlight - shadow >= 30 ? shadow : 0;
  const high = highlight - shadow >= 30 ? highlight : 255;
  const factor = 255 / (high - low);
  for (let i = 0; i < data.length; i += 4) {
    const gray = (data[i] - low) * factor;
    data[i] = data[i + 1] = data[i + 2] = gray;
  }
  context.putImageData(pixels, 0, 0);
}

export async function previewPage(scan, page) {
  return rotated(await scan.raster(page.index, 1200), page.rotation || 0);
}

export async function recognizePage(scan, page, progress) {
  page.status = 'working';
  page.detail = '';
  try {
    progress('准备图像');
    await detectPage(scan, page);
    const alternatives = page.manual ? [page.rotation] : [page.rotation, normalizeRotation(page.rotation + 180)];
    let failure;
    for (const angle of alternatives) {
      const edge = angle === alternatives[0] ? 2550 : 3100;
      const raw = await scan.raster(page.index, edge).catch((error) => {
        throw importError('PDF / 图片转图', '无法转换本页。' + error.message, error.stack);
      });
      const image = rotated(raw, angle + (page.deskew || 0), 26);
      normalize(image);
      const png = await new Promise((resolve, reject) =>
        image.toBlob((blob) => blob ? resolve(blob) : reject(new Error('无法生成识别图像。')), 'image/png'));
      progress('识别谱线');
      const result = await window.pianoDesktop.recognize('png', await png.arrayBuffer());
      if (result.error) {
        failure = importError(result.stage || '识别谱线', result.error, result.detail);
        if (result.stage === '识别组件') break;
        continue;
      }
      try {
        const parsed = parseScore(await decodeScoreData(result.bytes, result.compressed));
        page.xml = serializeScore(parsed.root);
        page.rotation = angle;
        page.status = 'ok';
        page.detail = result.detail;
        return;
      } catch (error) {
        failure = importError('MusicXML 解析', error.message, (result.detail || '') + '\n' + error.stack);
      }
    }
    throw failure;
  } catch (error) {
    page.status = 'failed';
    page.error = error?.message || '无法识别本页。';
    page.stage = error?.stage || '预处理图像';
    page.detail = error?.detail || error?.stack || '';
  }
}

export function rotatePage(page, degrees) {
  page.rotation = normalizeRotation((page.rotation ?? 0) + degrees);
  page.manual = true;
  page.deskew = 0;
}

export function combinePages(pages, title) {
  const valid = pages.filter((page) => page.xml);
  if (!valid.length) return null;
  const combined = parseScore(valid[0].xml);
  const root = combined.root;
  const document = root.ownerDocument;
  const parts = [...root.children].filter((element) => element.localName === 'part');
  const counts = parts.map(() => 0);
  for (const [pageIndex, page] of valid.entries()) {
    const parsed = pageIndex ? parseScore(page.xml) : combined;
    const inputParts = [...parsed.root.children].filter((element) => element.localName === 'part');
    if (inputParts.length !== parts.length || parsed.staffCount !== combined.staffCount) {
      page.status = 'failed';
      page.stage = '合并页面';
      page.error = '这一页的声部或谱表数量和其他页不同。请校对原件后重新识别。';
      continue;
    }
    inputParts.forEach((part, index) => {
      const measures = [...part.children].filter((node) => node.localName === 'measure');
      measures.forEach((node, row) => {
        const measure = pageIndex ? document.importNode(node, true) : node;
        measure.setAttribute('number', String(++counts[index]));
        if (pageIndex && row === 0) {
          const print = [...measure.children].find((element) => element.localName === 'print') || document.createElement('print');
          print.setAttribute('new-system', 'yes');
          if (!print.parentNode) measure.prepend(print);
        }
        if (pageIndex) parts[index].append(measure);
      });
    });
  }
  let work = [...root.children].find((element) => element.localName === 'work');
  if (!work) {
    work = document.createElement('work');
    root.prepend(work);
  }
  let name = [...work.children].find((element) => element.localName === 'work-title');
  if (!name) {
    name = document.createElement('work-title');
    work.append(name);
  }
  name.textContent = title;
  const movement = [...root.children].find((element) => element.localName === 'movement-title');
  if (movement) movement.textContent = title;
  return serializeScore(root);
}

import { numberedPages } from './jianpu.js';
import { scoreWithTitle } from './score.js';
import { createStaffRenderer } from './sheet-view.js';

export async function printablePages(xml, parsed, title, view, layout) {
  const serializer = new XMLSerializer();
  if (view === 'numbered') return numberedPages(parsed, title, 754, { printing: true, layout }).map((page) => serializer.serializeToString(page));
  const { OpenSheetMusicDisplay } = await import('opensheetmusicdisplay');
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'fixed', left: '-10000px', top: '0', width: '745px', background: 'white' });
  document.body.append(host);
  const renderer = createStaffRenderer(OpenSheetMusicDisplay, host, layout, {
    drawTitle: true, pageFormat: 'A4_P', newPageFromXML: true, drawComposer: true,
  });
  try {
    await renderer.load(scoreWithTitle(xml, parsed, title));
    if (layout === 'classic') renderer.Zoom = .68;
    renderer.render();
    const pages = [...host.querySelectorAll('svg')].map((page) => serializer.serializeToString(page));
    if (!pages.length) throw new Error('所选范围内没有可导出的谱面。');
    return pages;
  } finally {
    renderer.clear();
    host.remove();
  }
}

export async function pngBytes(pages) {
  const images = await Promise.all(pages.map((svg) => new Promise((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => reject(new Error('谱面转 PNG 超时，请缩短范围后重试。')), 15000);
    image.onload = () => { clearTimeout(timer); resolve(image); };
    image.onerror = () => { clearTimeout(timer); reject(new Error('谱面图像无法解码。')); };
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  })));
  const width = Math.max(...images.map((image) => image.naturalWidth));
  const height = images.reduce((sum, image) => sum + image.naturalHeight, 0);
  const scale = Math.min(2, 15500 / height, Math.sqrt(22_000_000 / (width * height)));
  if (scale < .7) throw new Error('所选谱面太长。请缩短范围分段导出 PNG，或改用多页 PDF。');
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  let top = 0;
  for (const image of images) {
    context.drawImage(image, (canvas.width - image.naturalWidth * scale) / 2, top, image.naturalWidth * scale, image.naturalHeight * scale);
    top += image.naturalHeight * scale;
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) =>
    blob ? resolve(blob.arrayBuffer()) : reject(new Error('无法生成 PNG，请缩短导出范围。')), 'image/png'));
}

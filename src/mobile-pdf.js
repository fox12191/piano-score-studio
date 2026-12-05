import { jsPDF } from 'jspdf';

function rasterPage(svg) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(3, 3200 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve({ data: canvas.toDataURL('image/png'), width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => reject(new Error('乐谱页面转图失败。请缩小范围后重试。'));
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

export async function mobilePdf(pages) {
  if (!pages.length || pages.length > 100) throw new Error('PDF 页数无效。请缩短导出范围。');
  const images = await Promise.all(pages.map(rasterPage));
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  images.forEach((image, index) => {
    if (index) pdf.addPage('a4', 'portrait');
    const bounds = { width: 190, height: 273 };
    const factor = Math.min(bounds.width / image.width, bounds.height / image.height);
    const width = image.width * factor;
    const height = image.height * factor;
    pdf.addImage(image.data, 'PNG', (210 - width) / 2, (297 - height) / 2, width, height, undefined, 'FAST');
  });
  return pdf.output('arraybuffer');
}

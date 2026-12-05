import { expect } from '@playwright/test';
import sharp from 'sharp';
import { emulateMidi, loadFile, midi, openStudio, test } from './helpers.js';

const expected = [
  [60], [62], [48, 64], [67], [48, 64, 67], [53, 65], [64],
  [55, 62], [64], [43, 65], [62], [48, 60, 64],
];

const noteNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const display = (pitch) => noteNames[pitch % 12] + (Math.floor(pitch / 12) - 1);

async function comparePractice(page) {
  const heading = page.locator('#practice-heading');
  const feedback = page.locator('#practice-feedback');
  await page.getByRole('button', { name: '开始练习' }).click();
  for (const pitches of expected) {
    const phrase = pitches.map(display).join(' + ');
    await expect(feedback).toContainText(`待弹 ${phrase}`);
    await expect(page.locator('#practice-cursor')).toBeVisible();
    for (const pitch of pitches) await midi(page, [0x90, pitch, 84]);
    for (const pitch of pitches) await midi(page, [0x80, pitch, 0]);
  }
  await expect(heading).toHaveText('练习完成');
  await expect(feedback).toContainText('错按 0 次');
}

test('recognizes PDF, PNG, both JPEG and both TIFF extensions using the real local engine', async ({ desktop, page }, testInfo) => {
  await emulateMidi(page);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await openStudio(page);
  await expect(page.locator('#recognition-status')).toHaveText('印刷谱识别组件已就绪');
  await page.getByRole('button', { name: 'MIDI 输入', exact: true }).click();
  await page.getByRole('button', { name: '连接 MIDI 设备' }).click();
  await expect(page.locator('#device-status')).toContainText('Test USB MIDI');
  await comparePractice(page);
  const markup = await page.locator('#sheet-surface .sheet-page svg').first()
    .evaluate((svg) => new XMLSerializer().serializeToString(svg));
  const pdf = Buffer.from(await desktop.evaluate(async ({ BrowserWindow }, svg) => {
    const print = new BrowserWindow({ show: false });
    try {
      const html = `<!doctype html><meta charset="utf-8"><style>
        @page { size: A4; margin: 14mm; }
        body { margin: 0; }
        svg { width: 100%; height: auto; }
      </style>${svg}`;
      await print.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      return Array.from(await print.webContents.printToPDF({ preferCSSPageSize: true }));
    } finally {
      print.destroy();
    }
  }, markup));

  const raster = sharp(Buffer.from(markup), { density: 210 }).flatten({ background: '#fff' }).extend({ top: 85, bottom: 85, left: 85, right: 85, background: '#fff' });
  const [png, jpg, tif] = await Promise.all([
    raster.clone().png().toBuffer(),
    raster.clone().jpeg({ quality: 95 }).toBuffer(),
    raster.clone().tiff({ compression: 'lzw' }).toBuffer(),
  ]);

  for (const [ext, file] of [['pdf', pdf], ['png', png], ['jpg', jpg], ['jpeg', jpg], ['tif', tif], ['tiff', tif]]) {
    await test.step(ext.toUpperCase(), async () => {
      await testInfo.attach(`morning-study.${ext}`, { body: file, contentType: 'application/octet-stream' });
      await loadFile(desktop, page, testInfo, `morning-study.${ext}`, file);
      await expect(page.getByRole('button', { name: '导入五线谱' })).toBeEnabled({ timeout: 160_000 });
      await expect(page.locator('#score-source'), await page.locator('#score-notice').textContent()).toHaveText(`${ext.toUpperCase()} 识别`);
      await expect(page.locator('#score-stats')).toContainText('4 小节 · 双谱表');
      await expect(page.locator('#scan-pages')).toContainText('第 1 / 1 页');
      await expect(page.locator('#scan-preview canvas')).toBeVisible();
      await expect(page.getByRole('button', { name: '开始练习' })).toBeDisabled();
      await page.getByRole('button', { name: '确认已校对' }).click();
      await comparePractice(page);
    });
  }

  await loadFile(desktop, page, testInfo, 'damaged.pdf', 'this is not a PDF');
  await expect(page.locator('#score-notice')).toContainText('damaged.pdf · PDF 转图');
  await expect(page.locator('#sheet-surface')).toBeHidden();
  await expect(page.getByRole('tab', { name: /morning-study/ })).toHaveCount(6);
});

test('previews and merges multiple PDF pages, retries one page and identifies a missing page', async ({ desktop, page }, testInfo) => {
  await openStudio(page);
  const markup = await page.locator('#sheet-surface .sheet-page svg').first()
    .evaluate((svg) => new XMLSerializer().serializeToString(svg));
  const createPdf = async (blank) => Buffer.from(await desktop.evaluate(async ({ BrowserWindow }, { svg, blank }) => {
    const print = new BrowserWindow({ show: false });
    try {
      const html = `<!doctype html><meta charset="utf-8"><style>
        @page { size: A4; margin: 14mm; }
        body { margin: 0; }
        svg { width: 100%; height: auto; }
        section + section { break-before: page; min-height: 40mm; }
      </style><section>${svg}</section><section>${blank ? '<p>Second page intentionally blank</p>' : svg}</section>`;
      await print.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      return Array.from(await print.webContents.printToPDF({ preferCSSPageSize: true }));
    } finally {
      print.destroy();
    }
  }, { svg: markup, blank }));
  const ready = async () => expect(page.getByRole('button', { name: '导入五线谱' })).toBeEnabled({ timeout: 150000 });
  await loadFile(desktop, page, testInfo, '双页 中文谱.pdf', await createPdf(false));
  await ready();
  await expect(page.locator('#score-stats')).toHaveText('8 小节 · 双谱表');
  await page.getByRole('button', { name: '下一页原件' }).click();
  await expect(page.locator('#scan-pages')).toHaveValue('1');
  await expect(page.locator('#scan-preview canvas')).toBeVisible();
  await page.getByRole('button', { name: '左转 90°' }).click();
  await expect(page.locator('#scan-state')).toContainText('270°');
  await page.getByRole('button', { name: '右转 90°' }).click();
  await page.getByRole('button', { name: '重识别本页' }).click();
  await ready();
  await expect(page.locator('#score-stats')).toHaveText('8 小节 · 双谱表');
  await loadFile(desktop, page, testInfo, '有漏页的乐谱.pdf', await createPdf(true));
  await ready();
  await expect(page.locator('#score-notice')).toContainText('第 2 页待处理');
  await expect(page.locator('#score-stats')).toHaveText('4 小节 · 双谱表');
  await page.getByRole('button', { name: '复制诊断' }).click();
  await expect(page.locator('#scan-state')).toHaveText('诊断信息已复制。');
});

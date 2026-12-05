import { _electron, expect, test as base } from '@playwright/test';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);

export const test = base.extend({
  desktop: async ({}, use, testInfo) => {
    const packaged = process.env.PIANO_STUDIO_TEST_PACKAGED === '1';
    const executablePath = packaged
      ? path.join(root, 'release', 'v' + require('../package.json').version, 'PianoScoreStudio-win32-x64', 'PianoScoreStudio.exe')
      : require('electron');
    const desktop = await _electron.launch({
      cwd: root,
      executablePath,
      args: packaged ? [] : ['.'],
      chromiumSandbox: true,
      env: {
        ...process.env,
        PIANO_STUDIO_TEST_PROFILE: testInfo.outputPath('profile'),
        ...(packaged ? { AUDIVERIS_PATH: '' } : {}),
      },
    });
    try {
      await use(desktop);
    } finally {
      await desktop.close();
    }
  },
  page: async ({ desktop }, use) => {
    await use(await desktop.firstWindow());
  },
});

export async function openStudio(page) {
  await expect(page.getByRole('heading', { name: '晨光练习曲' })).toBeVisible();
  await expect(page.locator('#sheet-surface svg').first()).toBeVisible();
}

export async function saveWith(desktop, action, testInfo) {
  const directory = testInfo.outputPath('exports');
  await mkdir(directory, { recursive: true });
  const target = await mkdtemp(path.join(directory, 'save-'));
  await desktop.evaluate(({ dialog }, { target, separator }) => {
    dialog.showSaveDialog = async (_window, options) => ({
      canceled: false,
      filePath: target + separator + options.defaultPath.split(/[\\/]/).at(-1),
    });
  }, { target, separator: path.sep });
  await action.click();
  const files = async () => (await readdir(target)).filter((name) => !name.endsWith('.tmp'));
  await expect.poll(files, { timeout: 22000 }).not.toEqual([]);
  const [filename] = await files();
  return { filename, bytes: await readFile(path.join(target, filename)) };
}

export async function chooseFile(desktop, testInfo, filename, bytes) {
  const file = testInfo.outputPath('imports', filename);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(bytes));
  await desktop.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, file);
}

export async function loadFile(desktop, page, testInfo, filename, bytes) {
  await chooseFile(desktop, testInfo, filename, bytes);
  await page.getByRole('button', { name: '导入五线谱' }).click();
}

export async function emulateMidi(page) {
  await page.addInitScript(() => {
    const device = { id: 'test-keys', name: 'Test USB MIDI', type: 'input', state: 'connected', onmidimessage: null };
    const access = { inputs: new Map([[device.id, device]]), onstatechange: null };
    device.open = async () => { access.onstatechange?.({ port: device }); return device; };
    device.close = device.open;
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
    window.sendMidi = (data) => device.onmidimessage?.({ data: Uint8Array.from(data), timeStamp: performance.now() });
    window.setMidiConnected = (connected) => {
      device.state = connected ? 'connected' : 'disconnected';
      access.onstatechange?.({ port: device });
    };
  });
  await page.reload();
}

export const midi = (page, data) => page.evaluate((message) => window.sendMidi(message), data);

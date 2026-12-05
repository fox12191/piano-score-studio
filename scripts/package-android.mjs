import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const resources = path.join(root, 'android', 'app', 'src', 'main', 'res');
const legacySource = await readFile(path.join(root, 'desktop', 'icon.svg'));
const foreground = await readFile(path.join(root, 'desktop', 'mobile-icon-foreground.svg'));
const densities = { mdpi: [48, 108], hdpi: [72, 162], xhdpi: [96, 216], xxhdpi: [144, 324], xxxhdpi: [192, 432] };

for (const [density, [legacySize, foregroundSize]] of Object.entries(densities)) {
  const folder = path.join(resources, 'mipmap-' + density);
  await mkdir(folder, { recursive: true });
  const icon = await sharp(legacySource).resize(legacySize, legacySize).png().toBuffer();
  await writeFile(path.join(folder, 'ic_launcher.png'), icon);
  await writeFile(path.join(folder, 'ic_launcher_round.png'), icon);
  await writeFile(path.join(folder, 'ic_launcher_foreground.png'), await sharp(foreground).resize(foregroundSize, foregroundSize).png().toBuffer());
}

const background = '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="ic_launcher_background">#5944aa</color></resources>\n';
await writeFile(path.join(resources, 'values', 'ic_launcher_background.xml'), background);
const gradle = path.join(root, 'android', 'app', 'build.gradle');
const source = await readFile(gradle, 'utf8');
if (!/versionCode\s+\d+/.test(source) || !/versionName\s+"[^"]+"/.test(source)) {
  throw new Error('无法在 Android 工程中定位应用版本配置。');
}
const updated = source.replace(/versionCode\s+\d+/, 'versionCode ' + Number(version.split('.').join('')))
  .replace(/versionName\s+"[^"]+"/, 'versionName "' + version + '"');
if (updated !== source) await writeFile(gradle, updated);

const powershell = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';
const build = spawnSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts', 'package-android.ps1')], { cwd: root, stdio: 'inherit' });
if (build.error) throw build.error;
if (build.status !== 0) process.exitCode = build.status ?? 1;

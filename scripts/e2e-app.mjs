// Checks the packaged desktop app (release/win-unpacked) with a fake mic playing A3:
// the tuner hears it, the app can host a room, you can join your own room, and a second launch gives way to the first.
// Run: node scripts/e2e-app.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const exe = join(repo, 'release', 'win-unpacked', 'Karaoke Coach.exe');
const audio = join(tmpdir(), 'karaoke-coach-a3-app.wav');
{
  const sr = 48000, n = sr * 30, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const s = [0.6, 0.8, 0.4, 0.2].reduce((a, amp, h) => a + amp * Math.sin(2 * Math.PI * 220 * (h + 1) * t), 0);
    b.writeInt16LE(Math.round(s * 0.25 * 32767), 44 + i * 2);
  }
  writeFileSync(audio, b);
}

let failed = false;
const fail = (m) => { console.error('APP E2E FAIL:', m); failed = true; };
setTimeout(() => { console.error('APP E2E FAIL: timed out'); process.exit(1); }, 120_000).unref();

// Its own data folder: your settings stay out of it, and your own running copy does not hold its single-instance lock.
const dataDir = `--user-data-dir=${mkdtempSync(join(tmpdir(), 'karaoke-coach-e2e-'))}`;
const app = await electron.launch({
  executablePath: exe,
  args: [dataDir, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${audio}`],
});
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByRole('button', { name: 'Start microphone' }).click();
  const tuner = page.locator('.tuner');
  await tuner.filter({ hasText: /^A3/ }).waitFor({ timeout: 8000 }).catch(() => {});
  const reading = await tuner.textContent();
  console.log('app tuner:', reading);
  if (!/^A3/.test(reading ?? '')) fail(`tuner should read A3, got "${reading}"`);

  await page.getByRole('button', { name: 'Sing together', exact: true }).click();
  await page.getByRole('button', { name: 'Host a room on this PC' }).click();
  await page.getByText(/^Hosting\./).waitFor({ timeout: 5000 });
  console.log('app hosting:', (await page.getByText(/^Hosting\./).textContent()).slice(0, 120));
  await page.getByLabel('Your name').fill('Solo');
  await page.getByRole('button', { name: 'Join room' }).click();
  await page.getByText('Solo (you) · host').waitFor({ timeout: 5000 });
  console.log('app joined its own room as host');

  // A second launch quits by itself and brings the first window back.
  const minimized = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isMinimized()).join());
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
  if ((await minimized()) !== 'true') fail('the window should be minimized before the second launch');
  const second = spawn(exe, [dataDir], { stdio: 'ignore' });
  const code = await new Promise((ok) => {
    const timer = setTimeout(() => (second.kill(), ok('still running after 10 s')), 10_000);
    second.once('exit', (c) => (clearTimeout(timer), ok(c)));
  });
  console.log('second launch exit:', code);
  if (code !== 0) fail(`a second launch should quit, got: ${code}`);
  await page.waitForTimeout(500);
  if ((await minimized()) !== 'false') fail('the first window should come back when the app is launched again');
  if (errors.length) fail(`page errors: ${errors.join(' | ')}`);
} catch (e) {
  fail(e.message);
} finally {
  await app.close();
}
console.log(failed ? 'APP E2E FAILED' : 'APP E2E PASS');
process.exit(failed ? 1 : 0);

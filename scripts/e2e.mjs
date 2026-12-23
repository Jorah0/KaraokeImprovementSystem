// End-to-end check of the real audio path in Chrome: a fake mic plays a steady A3 "voice"
// (220 Hz + harmonics); the tuner must read A3, and singing the scale warm-up must mark only the
// A notes as hits. Run: npm run e2e  (builds first; uses the installed Chrome).
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, preview } from 'vite';
import { chromium } from 'playwright-core';
import { startRoomServer } from '../server/main.ts';

function wav(path, hz, seconds, sr = 48000) {
  const n = sr * seconds;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const s = [0.6, 0.8, 0.4, 0.2].reduce((a, amp, h) => a + amp * Math.sin(2 * Math.PI * hz * (h + 1) * t), 0);
    b.writeInt16LE(Math.round(s * 0.25 * 32767), 44 + i * 2);
  }
  writeFileSync(path, b);
}

/** A quiet sine tone as a WAV file, used as a backing track. */
function wavBuffer(hz, seconds, amp, sr = 48000) {
  const n = sr * seconds;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(amp * 32767 * Math.sin((2 * Math.PI * hz * i) / sr)), 44 + i * 2);
  return b;
}

/** A format-0 MIDI file: four A4 quarter notes at 120 bpm. */
function fourAs() {
  const ev = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
  for (let i = 0; i < 4; i++) ev.push(0, 0x90, 69, 100, 96, 0x80, 69, 0);
  ev.push(0, 0xff, 0x2f, 0);
  const len = ev.length;
  return Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96,
    0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255, ...ev]);
}

setTimeout(() => {
  console.error('E2E FAIL: timed out after 4 minutes');
  process.exit(1);
}, 240_000).unref();

const fail = (msg) => { console.error('E2E FAIL:', msg); process.exitCode = 1; };
const audio = join(tmpdir(), 'karaoke-coach-a3.wav');
wav(audio, 220, 30);

// E2E_DEV=1 checks the dev server instead (Vite serves the worklet differently there).
const server = process.env.E2E_DEV
  ? await (await createServer({ server: { port: 4317, strictPort: true } })).listen()
  : await preview({ preview: { port: 4317, strictPort: true } });
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${audio}`,
    '--autoplay-policy=no-user-gesture-required',
  ],
});
try {
  const context = await browser.newContext();
  // Every audio file the page starts, by length: the only proof that a backing track really played.
  await context.addInitScript(() => {
    window.__started = [];
    window.__decoding = 0;
    const decode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (...args) {
      window.__decoding++;
      return decode.apply(this, args);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__started.push(Math.round(this.buffer.duration));
      return start.apply(this, args);
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  await page.goto('http://localhost:4317/');

  await page.getByRole('button', { name: 'Start microphone' }).click();
  const tuner = page.locator('.tuner');
  await tuner.filter({ hasText: /^A3/ }).waitFor({ timeout: 5000 }).catch(() => {});
  const reading = await tuner.textContent();
  console.log('tuner:', reading);
  if (!/^A3/.test(reading ?? '')) fail(`tuner should read A3, got "${reading}"`);

  // First visit: the Songs page asks to calibrate. Settings: the mic meter moves, the range finder hears the A3.
  await page.getByText('First time here?').waitFor({ timeout: 3000 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.waitForFunction(() => Number(document.querySelector('[role=meter]')?.getAttribute('aria-valuenow')) > 20, null, { timeout: 5000 });
  console.log('settings: mic meter level', await page.getByRole('meter').getAttribute('aria-valuenow'));
  await page.getByRole('button', { name: 'Measure my range' }).click();
  await page.getByText('Your range: A3 – A3').waitFor({ timeout: 15000 });
  console.log('range: A3 – A3');

  await page.getByRole('slider', { name: /Delay/ }).fill('0'); // fake mic has no real delay
  await page.getByRole('button', { name: 'Songs', exact: true }).click();
  if (await page.getByText('First time here?').count()) fail('the calibrate reminder should go once the delay is set');
  await page.locator('li', { hasText: 'Warm-up' }).getByRole('button', { name: 'Sing' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  const heading = page.getByRole('heading', { name: /Score:/ });
  await heading.waitFor({ timeout: 30000 });
  const score = Number((await heading.textContent()).match(/\d+/)[0]);
  const good = await page.locator('.notes li.good').allTextContents();
  console.log('score:', score, '| hit notes:', good);
  if (good.length !== 2 || !good.every((t) => /A4/.test(t))) fail('exactly the two A notes should be hits');
  if (score < 5 || score > 20) fail(`score should be ~12 (2 of 15 notes), got ${score}`);
  // Phase 3: the full take is in the history, and the weakest phrase can be drilled on its own.
  await page.getByText(/Best \d+ · last \d+/).waitFor({ timeout: 2000 });
  await page.getByRole('button', { name: /Practise weakest phrase/ }).click();
  await page.getByRole('heading', { name: /weakest phrase/ }).waitFor({ timeout: 2000 });
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Sing again' }).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Back to the full song' }).click();
  console.log('history shown, weakest-phrase drill sung');

  // Phase 2: import a MIDI of four A4 notes; the A3 "voice" should hit them, and miss once moved up 2 semitones.
  await page.getByRole('button', { name: 'Back to songs' }).click();
  await page.getByLabel('Song file').setInputFiles({ name: 'four-as.mid', mimeType: 'audio/midi', buffer: fourAs() });
  await page.getByRole('button', { name: 'Add song' }).click();

  // Music: a pasted Spotify link (no https://) is labelled and kept; "Find on" searches by title; a backing track attaches.
  await page.getByRole('button', { name: 'Music for four-as' }).click();
  await page.getByLabel('Link to add').fill('open.spotify.com/track/abc123');
  await page.getByRole('button', { name: 'Add link' }).click();
  const spotifyLink = page.locator('.links a', { hasText: 'Spotify' });
  if ((await spotifyLink.getAttribute('href')) !== 'https://open.spotify.com/track/abc123') fail('the pasted Spotify link should be kept, with https://');
  const findHref = await page.locator('.find a', { hasText: 'Spotify' }).getAttribute('href');
  if (findHref !== 'https://open.spotify.com/search/four-as') fail(`Find on Spotify should search the title, got ${findHref}`);
  await page.getByLabel('Backing audio file').setInputFiles({ name: 'backing.wav', mimeType: 'audio/wav', buffer: wavBuffer(330, 6, 0.05) });
  await page.getByText(/Backing track “backing.wav” attached/).waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: 'Close' }).click();
  if (!(await page.locator('li', { hasText: 'four-as' }).getByText(/backing track/).count())) fail('the song card should show it has a backing track');
  console.log('music: Spotify link kept and labelled, find-on link right, backing track attached');

  await page.getByRole('button', { name: 'Sing four-as' }).click();
  await page.getByRole('checkbox', { name: 'Backing track' }).waitFor({ timeout: 5000 });
  await page.getByLabel(/Backing starts at/).waitFor({ timeout: 5000 }); // decoded and ready, with its offset control
  if (!(await page.getByRole('checkbox', { name: 'Backing track' }).isChecked())) fail('the backing track should be on by default');
  const singAt = async (key) => {
    await page.getByLabel('Key').selectOption(String(key));
    await page.getByRole('button', { name: /^(Start|Sing again)$/ }).click();
    await page.getByRole('button', { name: 'Sing again' }).waitFor({ timeout: 20000 });
    return Number((await heading.textContent()).match(/\d+/)[0]);
  };
  const atKey0 = await singAt(0); // with the backing playing
  // Phase 4: the take was recorded; it plays back with the backing, and can be downloaded.
  await page.getByRole('button', { name: 'Listen back with the backing' }).click({ timeout: 10000 });
  await page.getByRole('button', { name: 'Stop listening' }).click({ timeout: 3000 });
  const takeHref = await page.getByRole('link', { name: 'Download my take' }).getAttribute('href');
  if (!takeHref?.startsWith('blob:')) fail(`the take should download from memory, got ${takeHref}`);
  console.log('take: recorded, played back with the backing, downloadable');
  const atKey2 = await singAt(2);
  console.log('MIDI song score, key 0 (with backing):', atKey0, '| key +2:', atKey2);
  if (atKey0 < 90) fail(`imported A4 song should score ~100 at key 0, got ${atKey0}`);
  if (atKey2 > 10) fail(`transposed +2 it should score ~0, got ${atKey2}`);
  await page.getByText(/off for this take/).waitFor({ timeout: 3000 }); // transposed: the backing says why it is off
  await page.getByLabel('Key').selectOption('0');

  // Minigame: Pitch Pilot hears the voice and judges gates as they pass.
  await page.getByRole('button', { name: 'Back to songs' }).click();
  await page.getByRole('button', { name: 'Pitch Pilot', exact: true }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.waitForTimeout(15000);
  const hud = await page.locator('.hud').textContent();
  const pilotScore = Number(hud.match(/Score (\d+)/)[1]);
  const livesLost = 3 - (hud.match(/♥/g) ?? []).length;
  console.log('pitch pilot hud:', hud.trim());
  if (!/You: A3/.test(hud)) fail('Pitch Pilot should hear the A3 voice');
  if (pilotScore + livesLost < 2) fail(`Pitch Pilot should have judged at least 2 gates in 15 s, got ${pilotScore} passed / ${livesLost} crashed`);
  await page.getByRole('button', { name: 'Back', exact: true }).click();

  // Sing together: two players in one room through the real room server.
  const rooms = startRoomServer(8798, '127.0.0.1');
  await rooms.ready;
  try {
    const join = async (p, name, password) => {
      await p.goto('http://localhost:4317/');
      await p.getByRole('button', { name: 'Start microphone' }).click();
      await p.getByRole('button', { name: 'Sing together', exact: true }).click();
      await p.getByLabel('Server').fill('ws://127.0.0.1:8798');
      await p.getByLabel('Your name').fill(name);
      await p.getByLabel('Room code').fill('E2E1');
      await p.getByLabel('Room password (optional)').fill(password);
      await p.getByRole('button', { name: 'Join room' }).click();
    };
    const bob = await context.newPage();
    bob.on('pageerror', (e) => errors.push(`bob: ${e.message}`));
    await join(page, 'Ann', 'tea'); // Ann opens the room with a password
    await page.getByText('Ann (you) · host').waitFor({ timeout: 5000 });
    await join(bob, 'Bob', 'cake'); // wrong password: refused, and the form keeps the code to try again
    await bob.getByText('Wrong room password.').waitFor({ timeout: 5000 });
    await bob.getByRole('button', { name: 'Leave room' }).click();
    if ((await bob.getByLabel('Room code').inputValue()) !== 'E2E1') fail('the room code should survive a wrong password');
    await bob.getByLabel('Room password (optional)').fill('tea');
    await bob.getByRole('button', { name: 'Join room' }).click();
    await page.getByText('Bob', { exact: false }).last().waitFor({ timeout: 5000 });
    console.log('room password: wrong one refused, form kept, right one let in');
    await page.getByLabel('Song').selectOption({ label: 'four-as' });
    await page.getByRole('button', { name: 'Share song' }).click();
    await bob.getByText(/four-as · key 0/).waitFor({ timeout: 5000 });
    // The backing is prepared in the lobby: a long file would not be ready within the 3 s countdown.
    await bob.waitForFunction(() => window.__decoding === 1, null, { timeout: 3000 }).catch(() => fail('the backing should be decoded as soon as the song is shared'));
    await page.getByRole('button', { name: 'Start round' }).click();
    const board = async (p) => {
      await p.getByRole('heading', { name: /Score:/ }).waitFor({ timeout: 20000 });
      await p.waitForFunction(() => document.querySelectorAll('.board li').length === 2 && [...document.querySelectorAll('.board li')].every((li) => li.textContent.includes('✓')), null, { timeout: 10000 });
      return p.locator('.board li').allTextContents();
    };
    const [annBoard, bobBoard] = await Promise.all([board(page), board(bob)]);
    console.log('room board (Ann):', annBoard, '| (Bob):', bobBoard);
    const scores = annBoard.map((t) => Number(t.match(/: (\d+)/)[1]));
    if (scores.some((s) => s < 90)) fail(`both singers should score ~100 on four-as, got ${scores}`);
    // Both have four-as with a 6 s backing attached (they share this browser's storage): each plays their own copy, once.
    for (const [who, p] of [['Ann', page], ['Bob', bob]]) {
      const started = await p.evaluate(() => window.__started);
      if (started.join() !== '6') fail(`${who}'s backing track should have played once in the room, started: [${started}]`);
    }

    // Unticked during the countdown: the next round runs without it.
    await Promise.all([page, bob].map((p) => p.getByRole('button', { name: 'Back to the room' }).click()));
    await page.getByRole('button', { name: 'Start round' }).click();
    await bob.getByText(/Get ready/).waitFor({ timeout: 3000 });
    await bob.getByRole('checkbox', { name: 'Backing track' }).uncheck({ timeout: 2000 }).catch((e) => fail(`Bob should be able to untick the backing in the countdown: ${e.message}`));
    await Promise.all([board(page), board(bob)]);
    const second = await Promise.all([page, bob].map((p) => p.evaluate(() => window.__started.length)));
    console.log('room backing: started per singer after two rounds (Bob unticked it in the second):', second);
    if (second.join() !== '2,1') fail(`after round two Ann should have started it twice and Bob once, got ${second}`);

    // The host shares the next song while Bob still looks at his results: they stay about the song he sang, and moving
    // its backing must not touch the next song's saved offset.
    await bob.evaluate(async () => {
      // The warm-up gets a copy of the same backing, starting at 5 s.
      const [[id, meta]] = Object.entries(JSON.parse(localStorage.getItem('kc.backing')));
      localStorage.setItem('kc.backing', JSON.stringify({ [id]: meta, 'builtin-scale': { ...meta, offset: 5 } }));
      const done = (r) => new Promise((ok, no) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => no(r.error))));
      const db = await done(indexedDB.open('kc-backing'));
      const audio = db.transaction('audio', 'readwrite').objectStore('audio');
      await done(audio.put(await done(audio.get(id)), 'builtin-scale'));
      db.close();
    });
    await page.getByRole('button', { name: 'Back to the room' }).click();
    await page.getByLabel('Song').selectOption({ label: 'Warm-up: C major scale' });
    await page.getByRole('button', { name: 'Share song' }).click();
    await page.getByText(/Shared: Warm-up/).waitFor({ timeout: 3000 });
    await bob.waitForTimeout(500); // the same message is on its way to Bob
    const title = await bob.getByRole('heading', { level: 1 }).textContent();
    if (title !== 'four-as') fail(`Bob's results should stay on four-as, got "${title}"`);
    await bob.getByRole('button', { name: 'Backing 0.1 seconds later' }).click({ timeout: 3000 });
    const offsets = await bob.evaluate(() => Object.values(JSON.parse(localStorage.getItem('kc.backing'))).map((m) => m.offset));
    console.log('offsets after moving four-as while the next song was shared (four-as, warm-up):', offsets);
    if (offsets.join() !== '0.1,5') fail(`only the offset of four-as should change, got ${offsets}`);
  } finally {
    await rooms.close();
  }

  if (errors.length) fail(`page errors: ${errors.join(' | ')}`);
  if (!process.exitCode) console.log('E2E PASS');
} finally {
  await browser.close();
  await (server.close?.() ?? server.httpServer.close());
}

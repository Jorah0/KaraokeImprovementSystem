/**
 * Where music links and backing tracks are kept on this PC: links and backing details in localStorage, the audio
 * files themselves in IndexedDB (too big for localStorage). Every read is checked again by music.ts.
 */
import { MAX_LINKS, readBackingMeta, readLinkStore, type BackingMeta, type MusicLink } from './music';
import { store } from './ui';

const DB = 'kc-backing';
const AUDIO = 'audio';
/** Compressed size: about 25 minutes of MP3. */
export const MAX_AUDIO_BYTES = 25_000_000;
/** Decoded audio is float32 (an hour of stereo would be about 1.3 GB in memory), so long files are refused. */
export const MAX_AUDIO_SECONDS = 15 * 60;

export const getLinks = (songId: string): MusicLink[] => readLinkStore(store.get('kc.links'))[songId] ?? [];

/** false: the browser would not store it (full or blocked). */
export function setLinks(songId: string, links: MusicLink[]): boolean {
  const all = readLinkStore(store.get('kc.links'));
  if (links.length) all[songId] = links.slice(0, MAX_LINKS);
  else delete all[songId];
  return store.set('kc.links', JSON.stringify(all));
}

export const getBackingMeta = (songId: string): BackingMeta | null => readBackingMeta(store.get('kc.backing'))[songId] ?? null;

/** false: the browser would not store it (full or blocked). */
export function setBackingMeta(songId: string, meta: BackingMeta | null): boolean {
  const all = readBackingMeta(store.get('kc.backing'));
  if (meta) all[songId] = meta;
  else delete all[songId];
  return store.set('kc.backing', JSON.stringify(all));
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(AUDIO);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error ?? new Error('Could not open storage.'));
  });
}

async function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((ok, fail) => {
      const t = db.transaction(AUDIO, mode);
      const req = op(t.objectStore(AUDIO));
      t.oncomplete = () => ok(req.result);
      t.onerror = t.onabort = () =>
        fail(new Error(t.error?.name === 'QuotaExceededError' ? 'not enough disk space for that file.' : 'it could not be stored on this PC.'));
    });
  } finally {
    db.close();
  }
}

// One decoded backing at a time: decoding is slow and the result is large, so a room's next round reuses it.
let decoded: { songId: string; buf: Promise<AudioBuffer | null> } | null = null;

/** The song's backing track, decoded; null when there is none. Cached for the song last asked for. */
export function decodedBacking(songId: string, ctx: BaseAudioContext): Promise<AudioBuffer | null> {
  if (decoded?.songId === songId) return decoded.buf; // also while it is still decoding
  const buf = loadBackingAudio(songId).then(async (blob) => (blob ? ctx.decodeAudioData(await blob.arrayBuffer()) : null));
  const entry = (decoded = { songId, buf }); // the previous one goes
  const forget = () => {
    if (decoded === entry) decoded = null;
  };
  buf.then((b) => b || forget(), forget); // nothing there, or it failed: the next ask looks again
  return buf;
}

/** Lets go of the decoded audio (about 23 MB a minute) once no song or room is open. */
export const releaseBacking = () => void (decoded = null);

export async function saveBackingAudio(songId: string, audio: Blob) {
  decoded = null;
  await run('readwrite', (s) => s.put(audio, songId));
}
export const loadBackingAudio = (songId: string) => run<Blob | undefined>('readonly', (s) => s.get(songId));
export async function deleteBackingAudio(songId: string) {
  decoded = null;
  await run('readwrite', (s) => s.delete(songId));
}

/** A deleted song's links, backing details and audio go with it. */
export function forgetMusic(songId: string) {
  setLinks(songId, []);
  setBackingMeta(songId, null);
  void deleteBackingAudio(songId).catch(() => {}); // already gone, or storage blocked: nothing kept either
}

/** Everything music-related goes (Settings → Reset everything). Resolves once the audio database is gone. */
export function clearMusic(): Promise<void> {
  decoded = null;
  store.remove('kc.links');
  store.remove('kc.backing');
  return new Promise((done) => {
    try {
      const r = indexedDB.deleteDatabase(DB);
      r.onsuccess = r.onerror = r.onblocked = () => done();
    } catch {
      done(); // storage blocked: nothing was kept either
    }
  });
}

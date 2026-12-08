/**
 * Music linking: links from a song to the original (Spotify, YouTube, Apple Music, any web page) for listening, and
 * your own audio file as a backing track. Plain web links only: no streaming service API is used, so the app plays
 * no one else's catalogue and needs no sign-in. (Spotify's Developer Policy forbids syncing its recordings to visuals,
 * overlapping them with other audio, and its API in games: see docs/ROADMAP.md.)
 */
export type MusicLink = { label: string; url: string };
export type BackingMeta = { name: string; offset: number };

export const MAX_LINKS = 8;
/** Seconds the backing can be shifted against the notes, either way. */
export const MAX_OFFSET = 600;

const KNOWN: [RegExp, string][] = [
  [/(^|\.)spotify\.com$/, 'Spotify'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'],
  [/^music\.apple\.com$/, 'Apple Music'],
  [/(^|\.)soundcloud\.com$/, 'SoundCloud'],
  [/(^|\.)deezer\.com$/, 'Deezer'],
  [/(^|\.)tidal\.com$/, 'TIDAL'],
  [/(^|\.)bandcamp\.com$/, 'Bandcamp'],
];

/** A pasted address as a link that is safe to open: http(s) only, labelled by its site. Throws with the reason. */
export function toLink(raw: string): MusicLink {
  let s = raw.trim();
  if (!s) throw new Error('Paste a link first.');
  if (s.length > 500) throw new Error('That link is too long.');
  // No scheme ("open.spotify.com/track/…", "example.com:8080/x"): a colon followed by a port number is not a scheme.
  if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error('That is not a web link.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only web links (https://…) can be added.');
  if (!u.hostname.includes('.')) throw new Error('That is not a web link.');
  const host = u.hostname.toLowerCase();
  const label = KNOWN.find(([re]) => re.test(host))?.[1] ?? host.replace(/^www\./, '');
  return { label, url: s };
}

/** Search pages for the song on the big services, from its title (without notes like "(traditional)"). */
export function searchLinks(title: string): MusicLink[] {
  const q = encodeURIComponent(title.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim());
  return [
    { label: 'Spotify', url: `https://open.spotify.com/search/${q}` },
    { label: 'YouTube', url: `https://www.youtube.com/results?search_query=${q}` },
    { label: 'Apple Music', url: `https://music.apple.com/search?term=${q}` },
  ];
}

const parse = (raw: string | null): Record<string, unknown> => {
  try {
    const v = JSON.parse(raw ?? '{}');
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

/** Links per song id from storage. Every link is checked again; labels come from the address, not from storage. */
export function readLinkStore(raw: string | null): Record<string, MusicLink[]> {
  const out: Record<string, MusicLink[]> = {};
  for (const [id, list] of Object.entries(parse(raw))) {
    if (!Array.isArray(list)) continue;
    const links = list.flatMap((l) => {
      try {
        return typeof l?.url === 'string' ? [toLink(l.url)] : [];
      } catch {
        return [];
      }
    });
    if (links.length) out[id] = links.slice(0, MAX_LINKS);
  }
  return out;
}

/** Backing track details per song id from storage (the audio itself is in IndexedDB). */
export function readBackingMeta(raw: string | null): Record<string, BackingMeta> {
  const out: Record<string, BackingMeta> = {};
  for (const [id, m] of Object.entries(parse(raw))) {
    const v = m as Partial<BackingMeta> | null;
    if (typeof v?.name === 'string' && v.name && typeof v.offset === 'number' && Number.isFinite(v.offset) && Math.abs(v.offset) <= MAX_OFFSET)
      out[id] = { name: v.name.slice(0, 200), offset: v.offset };
  }
  return out;
}

/**
 * When to start the backing (AudioContext time) and from which second of the file, so that file second `offset`
 * plays at song time 0. A negative offset means the song starts before the file does.
 */
export function backingSchedule(songStart: number, offset: number): { when: number; from: number } {
  return offset >= 0 ? { when: songStart, from: offset } : { when: songStart - offset, from: 0 };
}

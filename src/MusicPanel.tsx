import { useEffect, useRef, useState } from 'react';
import { MAX_LINKS, searchLinks, toLink } from './music';
import {
  deleteBackingAudio,
  getBackingMeta,
  getLinks,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_SECONDS,
  saveBackingAudio,
  setBackingMeta,
  setLinks,
} from './musicStore';
import type { Song } from './songs';

const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48);

/** Music for one song: links to the original for listening, and your own backing track. */
export function MusicPanel({ song, onClose, onChange }: { song: Song; onClose: () => void; onChange: () => void }) {
  const [links, setLinkState] = useState(() => getLinks(song.id));
  const [backing, setBacking] = useState(() => getBackingMeta(song.id));
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []); // opened from a card: take the keyboard to the panel

  /** Throws if the browser would not store them, so nothing claims a save that did not happen. */
  function saveLinks(next: typeof links) {
    if (!setLinks(song.id, next)) throw new Error('Could not save: this browser’s storage is full or blocked.');
    setLinkState(next);
    onChange();
  }

  function addLink(e: React.FormEvent) {
    e.preventDefault();
    try {
      const link = toLink(url);
      if (links.some((l) => l.url === link.url)) throw new Error('That link is already here.');
      if (links.length >= MAX_LINKS) throw new Error(`A song can have at most ${MAX_LINKS} links.`);
      saveLinks([...links, link]);
      setUrl('');
      setError('');
      setStatus(`Added a ${link.label} link.`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function attach(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ''; // the same file can be picked again after a fix
    if (!file) return;
    setError('');
    setStatus('');
    setBusy(true);
    try {
      if (file.size > MAX_AUDIO_BYTES) throw new Error('that file is over 25 MB.');
      // Decode it once: proves it is audio this app can play, and how long it is, before it is kept.
      const seconds = (await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await file.arrayBuffer())).duration;
      if (seconds > MAX_AUDIO_SECONDS) throw new Error(`it is ${Math.round(seconds / 60)} minutes long; a backing track can be at most 15.`);
      await saveBackingAudio(song.id, file);
      const meta = { name: file.name, offset: backing?.offset ?? 0 };
      if (!setBackingMeta(song.id, meta)) {
        await deleteBackingAudio(song.id).catch(() => {});
        throw new Error('could not save: this browser’s storage is full or blocked.');
      }
      setBacking(meta);
      setStatus(`Backing track “${file.name}” attached. Line it up on the singing screen if it starts early or late.`);
      onChange();
    } catch (e) {
      const name = (e as Error).name;
      setError(`${file.name}: ${name === 'EncodingError' || name === 'NotSupportedError' ? 'not an audio file this app can play.' : (e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function detach() {
    await deleteBackingAudio(song.id).catch(() => {}); // gone from storage either way
    setBackingMeta(song.id, null);
    setBacking(null);
    setStatus('Backing track removed.');
    onChange();
  }

  return (
    <section className="panel music" aria-labelledby="music-h">
      <div className="page-head">
        <h2 id="music-h" ref={heading} tabIndex={-1}>
          Music for “{song.title}”
        </h2>
        <button className="secondary" onClick={onClose}>
          Close
        </button>
      </div>

      <h3>Listen to the original</h3>
      {links.length ? (
        <ul className="links">
          {links.map((l) => (
            <li key={l.url}>
              <a href={l.url} target="_blank" rel="noopener noreferrer">
                {l.label}
              </a>{' '}
              <small>{shortUrl(l.url)}</small>
              <button
                className="ghost"
                aria-label={`Remove the ${l.label} link`}
                onClick={() => {
                  try {
                    saveLinks(links.filter((x) => x.url !== l.url));
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="meta">No links yet. Paste one from Spotify, YouTube, Apple Music or any site.</p>
      )}
      <form className="inline-form" onSubmit={addLink}>
        <label>
          <span className="sr-only">Link to add</span>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://open.spotify.com/track/…" maxLength={500} />
        </label>
        <button type="submit">Add link</button>
      </form>
      <p className="meta find">
        Find it on:{' '}
        {searchLinks(song.title).map((l) => (
          <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer">
            {l.label}
          </a>
        ))}
      </p>

      <h3>Backing track</h3>
      {backing ? (
        <p className="backing-row">
          <span>
            ♫ <strong>{backing.name}</strong>
          </span>
          <button className="secondary" onClick={detach}>
            Remove
          </button>
        </p>
      ) : (
        <p className="meta">Your own audio file (MP3, WAV, OGG or M4A, up to 25 MB and 15 minutes) plays while you sing. It stays on this PC.</p>
      )}
      <label className="file">
        <span className="button-like">{busy ? 'Attaching…' : backing ? 'Replace the audio…' : 'Attach audio…'}</span>
        <input type="file" aria-label="Backing audio file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac" disabled={busy} onChange={(e) => attach(e.target)} />
      </label>

      <p role="status">{status}</p>
      {error && <p role="alert" className="error">{error}</p>}
      <p className="meta">
        Links open in your browser or music app. Karaoke Coach itself never plays music from Spotify or other services.
      </p>
    </section>
  );
}

import { useRef, useState } from 'react';
import { BUILTIN_SONGS, loadUserSongs, parseSong, saveUserSongs, type Song } from './songs';
import { parseMidi, pickMelodyTrack, singableCount, songFromMidi, type MidiFile } from './midi';
import { history, songLength, store } from './ui';
import { MusicPanel } from './MusicPanel';
import { forgetMusic } from './musicStore';
import { readBackingMeta, readLinkStore } from './music';

const MAX_BYTES = 2_000_000;
type PendingMidi = { midi: MidiFile; base: string; track: number; tracks: { i: number; name: string; count: number }[] };

const minutes = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);

/** The Songs page: the built-in and imported songs, and importing more. */
export function Library({ onPick, calibrated, onCalibrate }: { onPick: (s: Song) => void; calibrated: boolean; onCalibrate: () => void }) {
  const [userSongs, setUserSongs] = useState(loadUserSongs);
  const [scores] = useState(history);
  const best = (id: string) => (scores[id]?.length ? Math.max(...scores[id].map((r) => r.score)) : null);
  const current = useRef(userSongs); // latest list, also after an await
  current.current = userSongs;
  const [error, setError] = useState('');
  const [added, setAdded] = useState('');
  const [pending, setPending] = useState<PendingMidi | null>(null);
  const [find, setFind] = useState('');
  const [musicFor, setMusicFor] = useState<Song | null>(null);
  const [, setMusicVersion] = useState(0); // redraw the cards' music marks after a change

  /** Saves first, so the list never shows a song that would be gone after a reload. */
  function update(next: Song[]): boolean {
    try {
      saveUserSongs(next);
    } catch {
      setError('Could not save: this browser’s storage is full or blocked.');
      return false;
    }
    setUserSongs(next);
    return true;
  }

  function add(song: Song) {
    if (update([...current.current, song])) setAdded(`Added “${song.title}”.`);
  }

  async function importFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ''; // so choosing the same file again (after fixing it) still fires
    if (!file) return;
    setError('');
    setAdded('');
    setPending(null);
    try {
      if (file.size > MAX_BYTES) throw new Error('file is larger than 2 MB.');
      const base = file.name.replace(/\.[^.]+$/, '');
      if (/\.(mid|midi|kar)$/i.test(file.name)) {
        const midi = parseMidi(new Uint8Array(await file.arrayBuffer()));
        const tracks = midi.tracks
          .map((t, i) => ({ i, name: t.name || `Track ${i + 1}`, count: singableCount(t) }))
          .filter((t) => t.count > 0);
        if (!tracks.length) throw new Error('no melody notes in this MIDI file.');
        setPending({ midi, base, tracks, track: pickMelodyTrack(midi) });
      } else {
        add(parseSong(JSON.parse(await file.text())));
      }
    } catch (e) {
      setError(`${file.name}: ${e instanceof SyntaxError ? 'not valid JSON.' : (e as Error).message}`);
    }
  }

  function addMidi(p: PendingMidi) {
    try {
      add(parseSong(songFromMidi(p.midi, p.base, p.track)));
      setPending(null);
    } catch (e) {
      setError(`${p.base}: ${(e as Error).message}`);
    }
  }

  const all = [...BUILTIN_SONGS, ...userSongs];
  const backings = readBackingMeta(store.get('kc.backing')); // once per render, not once per card
  const links = readLinkStore(store.get('kc.links'));
  const shown = find.trim() ? all.filter((s) => s.title.toLowerCase().includes(find.trim().toLowerCase())) : all;

  return (
    <main>
      {!calibrated && (
        <div className="banner" role="note">
          <span>
            <strong>First time here?</strong> Calibrate your delay once, so your notes line up with the song.
          </span>
          <button className="secondary" onClick={onCalibrate}>
            Calibrate now
          </button>
        </div>
      )}
      <div className="page-head">
        <h1>Songs</h1>
        {all.length > 4 && (
          <label className="find">
            <span className="sr-only">Find a song</span>
            <input type="search" placeholder="Find a song" value={find} onChange={(e) => setFind(e.target.value)} />
          </label>
        )}
      </div>
      <ul className="cards">
        {shown.map((s) => {
          const b = best(s.id);
          return (
            <li key={s.id} className="card song">
              <div className="song-title">{s.title}</div>
              <div className="meta">
                {minutes(songLength(s.notes))} · {s.notes.length} notes
                {s.builtin && ' · built in'}
                {backings[s.id] && ' · backing track'}
                {links[s.id] && ' · links'}
              </div>
              <div className="song-foot">
                {b !== null ? <span className={`badge ${b >= 80 ? 'good' : b >= 50 ? 'ok' : ''}`}>best {b}</span> : <span className="meta">not sung yet</span>}
                <span className="actions">
                  <button
                    className="ghost"
                    aria-label={`Music for ${s.title}`}
                    aria-expanded={musicFor?.id === s.id}
                    onClick={() => setMusicFor(musicFor?.id === s.id ? null : s)}
                  >
                    Music
                  </button>
                  {!s.builtin && (
                    <button className="ghost" aria-label={`Delete ${s.title}`} onClick={() => update(current.current.filter((u) => u.id !== s.id)) && forgetMusic(s.id)}>
                      Delete
                    </button>
                  )}
                  <button aria-label={`Sing ${s.title}`} onClick={() => onPick(s)}>
                    Sing
                  </button>
                </span>
              </div>
            </li>
          );
        })}
        {shown.length === 0 && <li className="empty">No song matches “{find}”.</li>}
      </ul>
      {musicFor && <MusicPanel key={musicFor.id} song={musicFor} onClose={() => setMusicFor(null)} onChange={() => setMusicVersion((v) => v + 1)} />}

      <section aria-label="Import a song" className="panel">
        <h2>Add a song</h2>
        <p className="meta">A MIDI file (.mid), a karaoke file (.kar, with lyrics) or a song file (.json). Up to 2 MB.</p>
        <label className="file">
          <span className="button-like">Choose a file…</span>
          <input type="file" aria-label="Song file" accept=".mid,.midi,.kar,.json,audio/midi,application/json" onChange={(e) => importFile(e.target)} />
        </label>
        {pending && (
          <div className="pending" role="group" aria-label="Choose the melody track">
            <label>
              Melody track for “{pending.base}”{' '}
              <select value={pending.track} onChange={(e) => setPending({ ...pending, track: Number(e.target.value) })}>
                {pending.tracks.map((t) => (
                  <option key={t.i} value={t.i}>
                    {t.name} ({t.count} notes)
                  </option>
                ))}
              </select>
            </label>
            <button onClick={() => addMidi(pending)}>Add song</button>
            <button className="secondary" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        )}
        <p role="status">{added}</p>
        {error && <p role="alert" className="error">{error}</p>}
      </section>
    </main>
  );
}

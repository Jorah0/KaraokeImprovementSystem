import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { playNotes, type Engine } from './audio/engine';
import { scoreSong, type Frame } from './score';
import type { Note, Song } from './songs';
import { arrange } from './arrange';
import { Lane } from './Lane';
import { addResult, suggestTranspose, weakestPhrase, type Range } from './progress';
import { history, noteName, signed, songLength, store } from './ui';
import { backingSchedule, MAX_OFFSET } from './music';
import { decodedBacking, getBackingMeta, getLinks, setBackingMeta } from './musicStore';

const SPEEDS = [0.5, 0.75, 0.9, 1];

export type PartyPlayer = { id: string; name: string; live: number | null; result: number | null };
/** Set when singing in a shared room: the host fixed key and speed, and the round starts on a shared countdown. */
export type PartyLink = {
  startIn: number;
  key: number;
  speed: number;
  me: string;
  connected: boolean;
  players: PartyPlayer[];
  onLive: (score: number) => void;
  onResult: (score: number) => void;
};

export function Sing({
  engine,
  song,
  latency,
  range,
  onDone,
  party,
  tolerance = 50,
  guide: guideLevel = 0.12,
  backing: backingLevel = 0.8,
}: {
  engine: Engine;
  song: Song;
  latency: number;
  range: Range | null;
  onDone: () => void;
  party?: PartyLink;
  /** Cents off that still count as on the note (Settings: strictness). */
  tolerance?: number;
  /** Guide melody gain (Settings: guide volume). */
  guide?: number;
  /** Backing track gain (Settings: backing volume). */
  backing?: number;
}) {
  const { ctx } = engine;
  const link = useRef(party);
  link.current = party; // callbacks change every render; effects read the latest
  const [guideOn, setGuideOn] = useState(true);
  const [transpose, setTranspose] = useState(party?.key ?? 0);
  const [speed, setSpeed] = useState(party?.speed ?? 1);
  const [waiting, setWaiting] = useState(!!party);
  const [countdown, setCountdown] = useState(party ? Math.ceil(party.startIn / 1000) : 0);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setCountdown((c) => Math.max(1, c - 1)), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  const [drill, setDrill] = useState<{ from: number; to: number } | null>(null);
  const [past, setPast] = useState(() => history()[song.id] ?? []);
  const suggested = useMemo(() => (range ? suggestTranspose(song.notes, range) : null), [song, range]);
  const notes = useMemo(() => {
    const all = arrange(song.notes, { transpose, speed });
    if (!drill) return all;
    const part = all.slice(drill.from, drill.to);
    const shift = 2 - part[0].t; // the phrase alone, after the usual 2 s lead-in
    return part.map((n) => ({ ...n, t: n.t + shift }));
  }, [song, transpose, speed, drill]);
  const [result, setResult] = useState<{ score: ReturnType<typeof scoreSong>; sung: Note[] } | null>(null);
  const frames = useRef<Frame[]>([]).current;
  const startAt = useRef(0);
  const guide = useRef<GainNode | null>(null);
  const [running, setRunning] = useState(false);

  // Your own backing track for this song, if one is attached (Songs → Music).
  const links = useMemo(() => getLinks(song.id), [song.id]);
  const backingMeta = useMemo(() => getBackingMeta(song.id), [song.id]);
  const [backingBuf, setBackingBuf] = useState<AudioBuffer | null>(null);
  const [backingState, setBackingState] = useState<'none' | 'loading' | 'ready' | 'error'>(backingMeta ? 'loading' : 'none');
  const [backingOn, setBackingOn] = useState(true);
  const [offset, setOffset] = useState(backingMeta?.offset ?? 0);
  const backingNode = useRef<{ src: AudioBufferSourceNode; gain: GainNode } | null>(null);
  // ponytail: plain playback cannot change speed or key without changing pitch; time-stretching would lift this.
  const backingFits = transpose === 0 && speed === 1;
  useEffect(() => {
    if (!backingMeta) return;
    let live = true;
    decodedBacking(song.id, ctx) // cached: a room's next round does not decode it again
      .then((buf) => {
        if (!buf) throw new Error('missing');
        if (!live) return;
        setBackingBuf(buf);
        setBackingState('ready');
      })
      .catch(() => live && setBackingState('error'));
    return () => {
      live = false;
    };
  }, [song.id, backingMeta, ctx]);
  const stopBacking = useCallback(() => {
    const b = backingNode.current;
    backingNode.current = null;
    if (!b) return;
    try {
      b.src.stop();
    } catch {
      /* never started (it began after the song ended) */
    }
    b.gain.disconnect();
  }, []);
  const [offsetText, setOffsetText] = useState(String(offset)); // what is typed; saved on Enter or leaving the box
  function changeOffset(v: number) {
    if (!Number.isFinite(v)) return;
    const o = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, Math.round(v * 10) / 10));
    setOffset(o);
    setOffsetText(String(o));
    if (backingMeta) setBackingMeta(song.id, { ...backingMeta, offset: o });
  }
  function commitOffset() {
    const v = Number(offsetText);
    if (offsetText.trim() === '' || !Number.isFinite(v)) setOffsetText(String(offset)); // half-typed: keep the old value
    else changeOffset(v);
  }
  const playhead = useCallback(() => (running ? ctx.currentTime - startAt.current - latency : 0), [ctx, latency, running]);
  const end = songLength(notes);

  const finish = useCallback(() => {
    guide.current?.disconnect();
    guide.current = null;
    stopBacking();
    setRunning(false);
    const sungTo = ctx.currentTime - startAt.current - latency;
    const sung = notes.filter((n) => n.t + n.dur <= sungTo);
    const score = sung.length ? scoreSong(sung, frames, tolerance) : { total: 0, perNote: [] };
    setResult({ score, sung });
    link.current?.onResult(score.total);
    if (!drill && sung.length === notes.length) {
      // Only full takes of the whole song count towards history.
      const h = addResult(history(), song.id, { at: new Date().toISOString(), score: score.total, key: transpose, speed });
      store.set('kc.history', JSON.stringify(h));
      setPast(h[song.id]);
    }
  }, [ctx, latency, notes, frames, drill, song, transpose, speed, tolerance, stopBacking]);

  useEffect(() => {
    if (!running) return;
    const off = engine.listen((m) => m.type === 'pitch' && frames.push({ t: m.t - startAt.current - latency, hz: m.hz }));
    const timer = setInterval(() => playhead() > end + 0.5 && finish(), 200);
    // In a room, share the running score of the notes finished so far once a second.
    const live = setInterval(() => {
      const done = notes.filter((n) => n.t + n.dur <= playhead());
      if (done.length) link.current?.onLive(scoreSong(done, frames, tolerance).total);
    }, 1000);
    return () => {
      off();
      clearInterval(timer);
      clearInterval(live);
    };
  }, [running, engine, frames, latency, playhead, end, finish, notes, tolerance]);

  useEffect(
    () => () => {
      guide.current?.disconnect();
      stopBacking(); // leaving mid-song: the music stops too
    },
    [stopBacking],
  );

  // In a room the round starts itself when the shared countdown ends.
  useEffect(() => {
    if (!party) return;
    const t = setTimeout(go, party.startIn);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per round (the component is keyed by round)
  }, []);

  function go() {
    frames.length = 0;
    setWaiting(false);
    setResult(null);
    startAt.current = ctx.currentTime + 0.5;
    guide.current = playNotes(ctx, notes, startAt.current, guideOn ? guideLevel : 0);
    stopBacking();
    if (backingBuf && backingOn && backingFits) {
      // A drill plays only its phrase (moved to 2 s): skip just as far into the file.
      const drillShift = drill ? song.notes[drill.from].t - 2 : 0;
      const { when, from } = backingSchedule(startAt.current, offset + drillShift);
      if (from < backingBuf.duration) {
        const src = ctx.createBufferSource();
        src.buffer = backingBuf;
        const gain = ctx.createGain();
        gain.gain.value = backingLevel;
        src.connect(gain).connect(ctx.destination);
        src.start(when, from); // on the audio clock, together with the guide melody
        backingNode.current = { src, gain };
      }
    }
    setRunning(true);
  }

  function toggleGuide(on: boolean) {
    setGuideOn(on);
    if (guide.current) guide.current.gain.value = on ? guideLevel : 0;
  }

  const weak = result && !drill && !party ? weakestPhrase(result.sung, result.score.perNote.map((p) => p.hit)) : null;
  const board = party && (
    <section aria-label="Room scores" className="board">
      <h2>Room</h2>
      <ol>
        {[...party.players]
          .sort((a, b) => (b.result ?? b.live ?? -1) - (a.result ?? a.live ?? -1))
          .map((p) => (
            <li key={p.id}>
              {p.name}
              {p.id === party.me && ' (you)'}: {p.result ?? p.live ?? '…'}
              {p.result !== null && ' ✓'}
            </li>
          ))}
      </ol>
    </section>
  );
  const practise = (d: { from: number; to: number } | null) => {
    setDrill(d);
    setResult(null);
  };

  return (
    <main className="sing">
      <h1>
        {song.title}
        {drill && <small> · weakest phrase (notes {drill.from + 1}–{drill.to})</small>}
      </h1>
      {links.length > 0 && !running && (
        <p className="meta listen">
          Listen to the original:{' '}
          {links.map((l) => (
            <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer">
              {l.label}
            </a>
          ))}
        </p>
      )}
      {past.length > 0 && (
        <p>
          <small>
            Best {Math.max(...past.map((r) => r.score))} · last {past.slice(-3).map((r) => r.score).join(', ')}
          </small>
        </p>
      )}
      {waiting && (
        <p className="countdown" role="status">
          Get ready: everyone starts together in {countdown}…
        </p>
      )}
      {party && !party.connected && (
        <p role="alert" className="error">
          Lost the connection to the room: your score won’t reach the others.
        </p>
      )}
      {suggested !== null && suggested !== transpose && !running && !party && (
        <p>
          Suggested key for your range: {signed(suggested)}{' '}
          <button className="secondary" onClick={() => setTranspose(suggested)}>
            Use it
          </button>
        </p>
      )}
      <Lane notes={notes} frames={frames} playhead={playhead} tolerance={tolerance} />
      <div className="controls">
        {running ? (
          <button onClick={finish}>Stop</button>
        ) : (
          !party && <button onClick={go}>{result ? 'Sing again' : 'Start'}</button>
        )}
        <label>
          <input type="checkbox" checked={guideOn && guideLevel > 0} disabled={guideLevel === 0} onChange={(e) => toggleGuide(e.target.checked)} /> Guide melody{guideLevel === 0 && ' (volume 0 in Settings)'}
        </label>
        {backingState !== 'none' && (
          <label>
            <input
              type="checkbox"
              checked={backingOn && backingFits && backingState === 'ready'}
              disabled={running || !backingFits || backingState !== 'ready'}
              onChange={(e) => setBackingOn(e.target.checked)}
            />{' '}
            Backing track
          </label>
        )}
        <label>
          Key{' '}
          <select value={transpose} disabled={running || !!party} onChange={(e) => setTranspose(Number(e.target.value))}>
            {Array.from({ length: 25 }, (_, i) => i - 12).map((k) => (
              <option key={k} value={k}>
                {signed(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Speed{' '}
          <select value={speed} disabled={running || !!party} onChange={(e) => setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s * 100}%
              </option>
            ))}
          </select>
        </label>
        <button className="secondary" onClick={onDone} disabled={running || waiting}>
          {party ? 'Back to the room' : 'Back to songs'}
        </button>
      </div>
      {backingState !== 'none' && !running && (
        <div className="backing-line">
          <span role="status">
            {backingState === 'loading' && 'Loading the backing track…'}
            {backingState === 'error' && <span className="error">The backing track could not be loaded. Attach it again from Songs → Music.</span>}
            {backingState === 'ready' && !backingFits && 'The backing track plays only at 100% speed in the original key, so it is off for this take.'}
          </span>
          {backingState === 'ready' && backingFits && (
            <>
              <label>
                Backing starts at{' '}
                <input
                  type="number"
                  step={0.1}
                  min={-MAX_OFFSET}
                  max={MAX_OFFSET}
                  value={offsetText}
                  onChange={(e) => setOffsetText(e.target.value)}
                  onBlur={commitOffset}
                  onKeyDown={(e) => e.key === 'Enter' && commitOffset()}
                  aria-describedby="offset-help"
                />{' '}
                s
              </label>
              <button className="ghost" onClick={() => changeOffset(offset - 0.1)} aria-label="Backing 0.1 seconds earlier">
                −0.1 s
              </button>
              <button className="ghost" onClick={() => changeOffset(offset + 0.1)} aria-label="Backing 0.1 seconds later">
                +0.1 s
              </button>
              <small id="offset-help">The second of the audio file that plays when the song starts. Music ahead of the notes: raise it.</small>
            </>
          )}
        </div>
      )}
      {board}
      {result && (
        <section aria-label="Results">
          <div role="status">
            <h2>Score: {result.score.total} / 100</h2>
          </div>
          {result.sung.length < notes.length && (
            <p>
              Stopped early: scored the first {result.sung.length} of {notes.length} notes.
            </p>
          )}
          {result.sung.length > 0 && (
            <ol className="notes">
              {result.score.perNote.map((r, i) => (
                <li key={i} className={r.hit >= 0.6 ? 'good' : 'bad'}>
                  {result.sung[i].lyric ?? noteName(result.sung[i].midi)} <small>{noteName(result.sung[i].midi)}</small>{' '}
                  {Math.round(r.hit * 100)}%
                  {r.meanCents !== null && Math.abs(r.meanCents) > 25 && (
                    <small>
                      {' '}
                      · {r.meanCents > 0 ? 'sharp' : 'flat'} {Math.abs(Math.round(r.meanCents))}¢
                    </small>
                  )}
                </li>
              ))}
            </ol>
          )}
          {weak && weak.to - weak.from < result.sung.length && (
            <button onClick={() => practise(weak)}>
              Practise weakest phrase (notes {weak.from + 1}–{weak.to})
            </button>
          )}
          {drill && (
            <button className="secondary" onClick={() => practise(null)}>
              Back to the full song
            </button>
          )}
        </section>
      )}
    </main>
  );
}

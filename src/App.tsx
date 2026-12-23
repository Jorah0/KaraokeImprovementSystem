import { useEffect, useRef, useState } from 'react';
import { startEngine, type Engine } from './audio/engine';
import { centsOff, hzToMidi } from './score';
import type { Song } from './songs';
import { Sing } from './Sing';
import { JoinParty, Party, type PartyJoin } from './Party';
import { PitchPilot } from './game/PitchPilot';
import { Library } from './Library';
import { SettingsPage } from './SettingsPage';
import { backingGain, guideGain, parsePrefs, TOLERANCE, type Prefs } from './settings';
import { releaseBacking } from './musicStore';
import { noteName, store } from './ui';
import type { Range } from './progress';
import { Logo } from './Logo';

function readRange(): Range | null {
  try {
    const r = JSON.parse(store.get('kc.range') ?? 'null');
    return Number.isFinite(r?.low) && Number.isFinite(r?.high) && r.low <= r.high ? { low: r.low, high: r.high } : null;
  } catch {
    return null;
  }
}

function readLatency(): number {
  const v = Number(store.get('kc.latency') ?? NaN);
  return Number.isFinite(v) ? Math.min(600, Math.max(-100, v)) : 150;
}

type Tab = 'songs' | 'pilot' | 'together' | 'settings';
const TABS: [Tab, string][] = [
  ['songs', 'Songs'],
  ['pilot', 'Pitch Pilot'],
  ['together', 'Sing together'],
  ['settings', 'Settings'],
];

const micError = (e: unknown) => {
  const name = (e as Error).name;
  return name === 'NotAllowedError'
    ? 'Microphone access was blocked. Allow it (in the browser: the icon in the address bar) and try again.'
    : name === 'NotFoundError'
      ? 'No microphone found. Plug one in and try again.'
      : `Could not start audio: ${(e as Error).message}`;
};

export function App() {
  const [engine, setEngine] = useState<Engine | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [prefs, setPrefsState] = useState<Prefs>(() => parsePrefs(store.get('kc.settings')));
  const [latencyMs, setLatencyMs] = useState(readLatency);
  const [range, setRange] = useState(readRange);
  const [tab, setTab] = useState<Tab>('songs');
  const [song, setSong] = useState<Song | null>(null);
  const [party, setParty] = useState<PartyJoin | null>(null);
  const [lastJoin, setLastJoin] = useState<PartyJoin | null>(null); // the form keeps it after leaving (e.g. a wrong password)
  const startRequest = useRef(0);

  useEffect(() => void store.set('kc.latency', String(latencyMs)), [latencyMs]);
  useEffect(() => void store.set('kc.range', JSON.stringify(range)), [range]);
  useEffect(() => void store.set('kc.settings', JSON.stringify(prefs)), [prefs]);
  useEffect(() => {
    if (!song && !party) releaseBacking();
  }, [song, party]);
  useEffect(() => () => engine?.stop(), [engine]); // a replaced engine (other mic) is stopped too

  async function start(micId = prefs.micId) {
    const my = ++startRequest.current;
    setStarting(true);
    setError('');
    try {
      let next: Engine;
      try {
        next = await startEngine(micId);
      } catch (e) {
        if (!micId) throw e;
        // The chosen mic would not open (busy in another app, unplugged, refused): use the default, never lock you out.
        next = await startEngine('');
        next.fellBack = true;
      }
      if (my !== startRequest.current) return next.stop(); // a newer switch won
      setEngine(next);
    } catch (e) {
      if (my === startRequest.current) setError(micError(e));
    } finally {
      if (my === startRequest.current) setStarting(false);
    }
  }

  function setPrefs(patch: Partial<Prefs>) {
    const newMic = patch.micId !== undefined && patch.micId !== prefs.micId;
    // Another mic (or headset) means another delay: ask to measure it again.
    setPrefsState((p) => ({ ...p, ...patch, ...(newMic ? { calibrated: false } : {}) }));
    if (newMic) void start(patch.micId); // listen on the new mic
  }

  const setLatency = (n: number) => setLatencyMs(Math.min(600, Math.max(-100, Math.round(n))));

  if (!engine)
    return (
      <main className="welcome">
        <div className="welcome-card">
          <Logo size={72} />
          <h1>Karaoke Coach</h1>
          <p className="lead">Sing along and see, note by note, how close you are.</p>
          <ol className="steps">
            <li>
              <strong>Put on headphones</strong>, so the mic hears only you.
            </li>
            <li>
              <strong>Start the microphone</strong> and allow it when asked.
            </li>
            <li>
              <strong>Measure your delay once</strong> in Settings, then pick a song.
            </li>
          </ol>
          <button className="big" onClick={() => start()} disabled={starting}>
            {starting ? 'Starting microphone…' : 'Start microphone'}
          </button>
          {error && <p role="alert" className="error">{error}</p>}
          <p className="meta">Your voice never leaves this PC.</p>
        </div>
      </main>
    );

  // Full-screen views: a song, or a joined room.
  if (song)
    return (
      <Sing
        engine={engine}
        song={song}
        latency={latencyMs / 1000}
        range={range}
        tolerance={TOLERANCE[prefs.strictness]}
        guide={guideGain(prefs)}
        backing={backingGain(prefs)}
        onDone={() => setSong(null)}
      />
    );
  if (party)
    return (
      <Party
        engine={engine}
        latency={latencyMs / 1000}
        range={range}
        guide={guideGain(prefs)}
        backing={backingGain(prefs)}
        join={party}
        onExit={() => {
          setLastJoin(party);
          setParty(null);
        }}
      />
    );

  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">
          <Logo size={28} /> Karaoke Coach
        </span>
        <nav aria-label="Main">
          {TABS.map(([id, label]) => (
            <button key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <Tuner engine={engine} />
      </header>
      {error && (
        <p role="alert" className="error shell-error">
          {error}
        </p>
      )}
      {tab === 'songs' && <Library onPick={setSong} calibrated={prefs.calibrated} onCalibrate={() => setTab('settings')} />}
      {tab === 'pilot' && <PitchPilot engine={engine} range={range} onExit={() => setTab('songs')} />}
      {tab === 'together' && (
        <main>
          <JoinParty onJoin={setParty} initial={lastJoin} />
        </main>
      )}
      {tab === 'settings' && (
        <SettingsPage
          engine={engine}
          prefs={prefs}
          setPrefs={setPrefs}
          starting={starting}
          latencyMs={latencyMs}
          setLatencyMs={setLatency}
          range={range}
          setRange={setRange}
        />
      )}
    </div>
  );
}

/** The note you're singing, always in view. */
function Tuner({ engine }: { engine: Engine }) {
  const [hz, setHz] = useState<number | null>(null);
  useEffect(() => engine.listen((m) => m.type === 'pitch' && setHz(m.hz)), [engine]);
  const m = hz === null ? null : Math.round(hzToMidi(hz));
  const c = hz === null || m === null ? 0 : Math.round(centsOff(hz, m));
  return (
    <span className="tuner-chip" title="The note you are singing">
      <span className="sr-only">You are singing: </span>
      <span className="tuner" aria-live="off">
        {hz === null || m === null ? '—' : `${noteName(m)} ${c >= 0 ? '+' : ''}${c}¢ · ${hz.toFixed(0)} Hz`}
      </span>
    </span>
  );
}

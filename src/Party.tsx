import { useEffect, useRef, useState } from 'react';
import type { Engine } from './audio/engine';
import { BUILTIN_SONGS, findSameMelody, loadUserSongs, parseSong, type Song } from './songs';
import type { Range } from './progress';
import { Sing, type PartyPlayer } from './Sing';
import { decodedBacking, getBackingMeta } from './musicStore';
import { signed, store } from './ui';

export type PartyJoin = { url: string; name: string; code: string; password: string };

declare global {
  interface Window {
    /** Only in the desktop app: host a room server on this PC. Resolves with the addresses friends can use. */
    karaokeHost?: { start(): Promise<string[]> };
  }
}
type Shared = { song: Song; key: number; speed: number; backingId?: string };
type RoomState = { code: string; host: string; phase: 'lobby' | 'singing'; players: PartyPlayer[] };

const randomCode = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');

/** "Sing together" on the home screen: where the room server is, who you are, which room. */
export function JoinParty({ onJoin, initial }: { onJoin: (j: PartyJoin) => void; initial?: PartyJoin | null }) {
  // After leaving a room (e.g. a wrong password) the form keeps what was typed, so only the mistake needs fixing.
  const [url, setUrl] = useState(() => initial?.url || store.get('kc.partyUrl') || 'ws://localhost:8787');
  const [name, setName] = useState(() => initial?.name ?? store.get('kc.name') ?? '');
  const [code, setCode] = useState(() => initial?.code ?? randomCode());
  const [password, setPassword] = useState(initial?.password ?? ''); // kept in memory only, never stored
  const [hosting, setHosting] = useState<string[] | null>(null);
  const [hostError, setHostError] = useState('');

  async function host() {
    setHostError('');
    try {
      const addresses = await window.karaokeHost!.start();
      setHosting(addresses);
      setUrl(addresses[0]);
    } catch (e) {
      setHostError(`Couldn’t host: ${(e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`);
    }
  }

  return (
    <section aria-label="Sing together" className="panel">
      <h1>Sing together</h1>
      <p>
        One person hosts a room server and shares its address
        {window.karaokeHost ? '' : <> (in a browser: run <code>npm run server</code>)</>}. Everyone joins the same room
        code and sings the host’s song at the same time.
      </p>
      {window.karaokeHost && !hosting && (
        <p>
          <button className="secondary" onClick={host}>
            Host a room on this PC
          </button>
        </p>
      )}
      {hosting && (
        <p role="status">
          Hosting. Friends on your network join with: <strong>{hosting.slice(1).join(' or ') || 'no network address found'}</strong>
          {' '}(Windows may ask to allow Karaoke Coach through the firewall: allow it on private networks.)
        </p>
      )}
      {hostError && <p role="alert" className="error">{hostError}</p>}
      <form
        className="party-form"
        onSubmit={(e) => {
          e.preventDefault();
          store.set('kc.partyUrl', url.trim());
          store.set('kc.name', name.trim());
          onJoin({ url: url.trim(), name: name.trim(), code: code.trim().toUpperCase(), password });
        }}
      >
        <label>
          Server <input value={url} onChange={(e) => setUrl(e.target.value)} required placeholder="ws://192.168.1.20:8787" />
        </label>
        <label>
          Your name <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={24} />
        </label>
        <label>
          Room code{' '}
          <input value={code} onChange={(e) => setCode(e.target.value)} required pattern="[A-Za-z0-9]{4,8}" title="4 to 8 letters or digits" />
        </label>
        <label>
          Room password (optional){' '}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={40} autoComplete="off" />
        </label>
        <button type="submit">Join room</button>
      </form>
    </section>
  );
}

/** A joined room: the lobby, and the shared round when the host starts it. */
export function Party({
  engine,
  latency,
  range,
  guide,
  backing,
  join,
  onExit,
}: {
  engine: Engine;
  latency: number;
  range: Range | null;
  guide: number;
  backing: number;
  join: PartyJoin;
  onExit: () => void;
}) {
  const socket = useRef<WebSocket | null>(null);
  const [status, setStatus] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(''); // information, not an error: the song arriving does not clear it
  const [me, setMe] = useState('');
  const [room, setRoom] = useState<RoomState | null>(null);
  const [shared, setShared] = useState<Shared | null>(null);
  const sharedNow = useRef(shared); // read inside the socket handler
  sharedNow.current = shared;
  // A round keeps the song it started with: the host may share the next one while you still look at your results.
  const [round, setRound] = useState<(Shared & { id: number; startIn: number }) | null>(null);

  useEffect(() => {
    let ws: WebSocket;
    try {
      ws = new WebSocket(join.url);
    } catch {
      setStatus('closed');
      setError('That server address isn’t valid. It looks like ws://192.168.1.20:8787.');
      return;
    }
    socket.current = ws;
    ws.onopen = () => {
      setStatus('open');
      ws.send(JSON.stringify({ type: 'join', room: join.code, name: join.name, ...(join.password ? { password: join.password } : {}) }));
    };
    ws.onclose = () => setStatus('closed');
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      // The server is someone else's program: check every message's shape before using it.
      if (m?.type === 'welcome' && typeof m.id === 'string') {
        setMe(m.id);
        if (m.passwordUnused === true) setNotice('This room has no password, so the one you typed was not used.');
      }
      else if (m?.type === 'room' && Array.isArray(m.players) && typeof m.host === 'string') setRoom(m);
      else if (m?.type === 'error' && typeof m.message === 'string') setError(m.message);
      else if (m?.type === 'go' && Number.isFinite(m.in)) {
        if (sharedNow.current) setRound({ ...sharedNow.current, id: Date.now(), startIn: Math.min(10_000, Math.max(0, m.in)) });
        else {
          ws.send(JSON.stringify({ type: 'result', score: 0 })); // don't hold the round up
          setError('Sat this round out: the song never arrived.');
        }
      } else if (m?.type === 'song') {
        try {
          if (!Number.isInteger(m.key) || Math.abs(m.key) > 12 || !SPEEDS.includes(m.speed)) throw new Error();
          const song = parseSong(m.song); // validated again here: the room relays whatever the host sent
          // Audio is never sent to the room: each singer hears the backing attached to their own copy of the song, if any.
          const withBacking = [...BUILTIN_SONGS, ...loadUserSongs()].filter((s) => getBackingMeta(s.id));
          const backingId = findSameMelody(song, withBacking)?.id;
          if (backingId) decodedBacking(backingId, engine.ctx).catch(() => {}); // ready before the countdown; Sing reports a failure
          // At once, not at the next render: a 'go' right behind it must start this song.
          sharedNow.current = { song: { ...song, id: `room:${song.title}:${song.notes.length}` }, key: m.key, speed: m.speed, backingId };
          setShared(sharedNow.current);
          setError('');
        } catch {
          setError('The host shared a song this app can’t read.');
        }
      }
    };
    return () => {
      ws.onopen = ws.onclose = ws.onmessage = null;
      ws.close();
    };
  }, [join]);

  const send = (msg: object) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(msg));
  };

  if (round)
    return (
      <Sing
        key={round.id}
        engine={engine}
        song={round.song}
        latency={latency}
        range={range}
        guide={guide}
        backing={backing}
        onDone={() => setRound(null)}
        party={{
          startIn: round.startIn,
          key: round.key,
          speed: round.speed,
          backingId: round.backingId,
          me,
          connected: status === 'open',
          players: room?.players ?? [],
          onLive: (score) => send({ type: 'live', score }),
          onResult: (score) => send({ type: 'result', score }),
        }}
      />
    );

  const isHost = !!room && room.host === me;
  return (
    <main>
      <h1>Room {room?.code ?? join.code.toUpperCase()}</h1>
      <p role="status">
        {status === 'connecting' && `Connecting to ${join.url}…`}
        {status === 'open' && !room && !error && 'Joining…'}
        {status === 'closed' && `Not connected to ${join.url}. Check the address and that the room server is running.`}
      </p>
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {room && (
        <section aria-label="Singers">
          <h2>Singers</h2>
          <ul>
            {room.players.map((p) => (
              <li key={p.id}>
                {p.name}
                {p.id === me && ' (you)'}
                {p.id === room.host && ' · host'}
                {p.result !== null && ` · last score ${p.result}`}
              </li>
            ))}
          </ul>
          {room.phase === 'singing' && <p>A round is running; you’ll join the next one.</p>}
        </section>
      )}
      {room && (isHost ? (
        <HostControls
          shared={shared}
          onPick={(msg) => send({ type: 'pick', ...msg })}
          onStart={() => send({ type: 'start' })}
          onEnd={() => send({ type: 'end' })}
          busy={room.phase === 'singing'}
          offline={status !== 'open'}
        />
      ) : (
        <section aria-label="Song">
          <h2>Song</h2>
          <p>
            {shared
              ? `${shared.song.title} · key ${signed(shared.key)} · ${shared.speed * 100}% speed. Waiting for the host to start.`
              : 'Waiting for the host to pick a song.'}
          </p>
        </section>
      ))}
      <button className="secondary" onClick={onExit}>
        Leave room
      </button>
    </main>
  );
}

const SPEEDS = [0.5, 0.75, 0.9, 1];

function HostControls({
  shared,
  onPick,
  onStart,
  onEnd,
  busy,
  offline,
}: {
  shared: { song: Song; key: number; speed: number } | null;
  onPick: (m: { song: { title: string; notes: Song['notes'] }; key: number; speed: number }) => void;
  onStart: () => void;
  onEnd: () => void;
  busy: boolean;
  offline: boolean;
}) {
  const [songs] = useState(() => [...BUILTIN_SONGS, ...loadUserSongs()]);
  const [songId, setSongId] = useState(songs[0].id);
  const [key, setKey] = useState(0);
  const [speed, setSpeed] = useState(1);

  function share() {
    const s = songs.find((x) => x.id === songId)!;
    onPick({ song: { title: s.title, notes: s.notes }, key, speed });
  }

  return (
    <section aria-label="Host controls">
      <h2>You’re the host</h2>
      <div className="controls">
        <label>
          Song{' '}
          <select value={songId} onChange={(e) => setSongId(e.target.value)}>
            {songs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Key{' '}
          <select value={key} onChange={(e) => setKey(Number(e.target.value))}>
            {Array.from({ length: 25 }, (_, i) => i - 12).map((k) => (
              <option key={k} value={k}>
                {signed(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Speed{' '}
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s * 100}%
              </option>
            ))}
          </select>
        </label>
        <button className="secondary" onClick={share} disabled={busy || offline}>
          Share song
        </button>
        <button onClick={onStart} disabled={!shared || busy || offline}>
          Start round
        </button>
        {busy && (
          <button className="secondary" onClick={onEnd} disabled={offline}>
            End round
          </button>
        )}
      </div>
      {shared && (
        <p>
          Shared: {shared.song.title} · key {signed(shared.key)} · {shared.speed * 100}%
        </p>
      )}
    </section>
  );
}

/**
 * Room logic for singing together, kept free of sockets so it can be tested: `handle` takes one
 * message from a player and returns the messages to send, each addressed to one player.
 * Everyone is scored on their own PC; the server only relays the song, the countdown and the scores.
 */
import { parseSong, type Note } from '../src/songs.ts';

export type Out = { to: string; msg: { type: string; [k: string]: unknown } };
type Player = { id: string; name: string; live: number | null; result: number | null; inRound: boolean };
type Room = {
  code: string;
  host: string;
  players: Player[];
  song: { title: string; notes: Note[] } | null;
  key: number;
  speed: number;
  phase: 'lobby' | 'singing';
  deadline: number; // when a running round is ended even if someone never reported
  password: string; // '' = open; set by whoever opens the room, never sent to anyone
};

const SPEEDS = [0.5, 0.75, 0.9, 1];
export const MAX_PLAYERS = 8;
export const MAX_WATCHERS = 20;
export const COUNTDOWN_MS = 3000;
const GRACE_MS = 15_000; // after the song ends, for stragglers and slow networks

export class Rooms {
  private rooms = new Map<string, Room>();
  private where = new Map<string, string>(); // player id -> room code
  private watchers = new Map<string, Set<string>>(); // room code -> spectators (e.g. a stream overlay), room or not
  private watching = new Map<string, string>(); // spectator id -> room code
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  get size(): number {
    return this.rooms.size;
  }

  /** Ends rounds past their deadline (a player who vanished or never reports). Call about once a second. */
  tick(): Out[] {
    const outs: Out[] = [];
    for (const room of this.rooms.values())
      if (room.phase === 'singing' && this.now() > room.deadline) {
        this.endRound(room);
        outs.push(...this.state(room));
      }
    return outs;
  }

  handle(id: string, raw: unknown): Out[] {
    const m = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    try {
      if (m.type === 'join') return this.join(id, m.room, m.name, m.password);
      if (m.type === 'watch') return this.watch(id, m.room);
      const room = this.roomOf(id);
      if (!room) throw new Error('Join a room first.');
      const me = room.players.find((p) => p.id === id)!;
      switch (m.type) {
        case 'pick':
          return this.pick(room, id, m);
        case 'start':
          return this.start(room, id);
        case 'end':
          if (room.host !== id) throw new Error('Only the host can end the round.');
          this.endRound(room);
          return this.state(room);
        case 'live':
        case 'result': {
          if (room.phase !== 'singing' || !me.inRound) throw new Error('No round is running for you.');
          if (me.result !== null) throw new Error('You already sent your score for this round.');
          const score = m.score;
          if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100)
            throw new Error('Score must be 0 to 100.');
          me.live = Math.round(score);
          if (m.type === 'result') me.result = Math.round(score);
          this.finishIfDone(room);
          return this.state(room);
        }
        default:
          throw new Error('Unknown message.');
      }
    } catch (e) {
      return [{ to: id, msg: { type: 'error', message: (e as Error).message } }];
    }
  }

  /** A player or spectator disconnected or left. */
  leave(id: string): Out[] {
    this.unwatch(id);
    const room = this.roomOf(id);
    this.where.delete(id);
    if (!room) return [];
    room.players = room.players.filter((p) => p.id !== id);
    if (room.players.length === 0) {
      this.rooms.delete(room.code);
      return this.watcherOuts(room.code, this.emptyState(room.code)); // spectators see it empty
    }
    if (room.host === id) room.host = room.players[0].id;
    this.finishIfDone(room);
    return this.state(room);
  }

  private watch(id: string, rawCode: unknown): Out[] {
    const code = roomCode(rawCode);
    const set = this.watchers.get(code) ?? new Set<string>();
    if (!set.has(id) && set.size >= MAX_WATCHERS) throw new Error(`That room already has ${MAX_WATCHERS} watching.`);
    const outs = this.where.has(id) ? this.leave(id) : []; // a spectator is not also a singer
    this.unwatch(id);
    set.add(id);
    this.watchers.set(code, set);
    this.watching.set(id, code);
    const room = this.rooms.get(code);
    return [...outs, { to: id, msg: room ? this.stateMsg(room) : this.emptyState(code) }];
  }

  private unwatch(id: string) {
    const code = this.watching.get(id);
    if (code === undefined) return;
    this.watching.delete(id);
    const set = this.watchers.get(code)!;
    set.delete(id);
    if (set.size === 0) this.watchers.delete(code);
  }

  private join(id: string, rawCode: unknown, rawName: unknown, rawPassword: unknown): Out[] {
    const code = roomCode(rawCode);
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (!name || name.length > 24) throw new Error('Pick a name of 1 to 24 characters.');
    const password = typeof rawPassword === 'string' ? rawPassword : '';
    if (password.length > 40) throw new Error('The room password can be at most 40 characters.');

    let room = this.rooms.get(code);
    if (room?.password && password !== room.password && this.where.get(id) !== code)
      throw new Error(password ? 'Wrong room password.' : 'This room needs a password.');
    if (room && this.where.get(id) === code) return [{ to: id, msg: { type: 'welcome', id } }, ...this.state(room)]; // already here
    // Check the new room has space before leaving the current one, so a refused join leaves you where you were.
    if (room && room.players.length >= MAX_PLAYERS) throw new Error(`That room is full (${MAX_PLAYERS} singers).`);
    const outs = this.where.has(id) ? this.leave(id) : [];
    this.unwatch(id); // a singer is not also a spectator
    room = this.rooms.get(code); // leave() may have deleted an empty room
    const passwordUnused = !!password && !!room && !room.password; // only the room's opener sets one
    if (!room) {
      room = { code, host: id, players: [], song: null, key: 0, speed: 1, phase: 'lobby', deadline: 0, password };
      this.rooms.set(code, room);
    }
    room.players.push({ id, name, live: null, result: null, inRound: false });
    this.where.set(id, code);
    outs.push({ to: id, msg: passwordUnused ? { type: 'welcome', id, passwordUnused: true } : { type: 'welcome', id } });
    if (room.song) outs.push({ to: id, msg: { type: 'song', song: room.song, key: room.key, speed: room.speed } });
    return [...outs, ...this.state(room)];
  }

  private pick(room: Room, id: string, m: Record<string, unknown>): Out[] {
    if (room.host !== id) throw new Error('Only the host can pick the song.');
    if (room.phase !== 'lobby') throw new Error('Wait for this round to finish.');
    const { title, notes } = parseSong(m.song, 'shared');
    if (typeof m.key !== 'number' || !Number.isInteger(m.key) || m.key < -12 || m.key > 12)
      throw new Error('Key must be a whole number from -12 to 12.');
    if (typeof m.speed !== 'number' || !SPEEDS.includes(m.speed)) throw new Error(`Speed must be one of ${SPEEDS.join(', ')}.`);
    room.song = { title, notes };
    room.key = m.key;
    room.speed = m.speed;
    const msg = { type: 'song', song: room.song, key: room.key, speed: room.speed };
    return [...room.players.map((p) => ({ to: p.id, msg })), ...this.state(room)];
  }

  private start(room: Room, id: string): Out[] {
    if (room.host !== id) throw new Error('Only the host can start.');
    if (!room.song) throw new Error('Pick a song first.');
    if (room.phase !== 'lobby') throw new Error('A round is already running.');
    room.phase = 'singing';
    const songEnd = Math.max(...room.song.notes.map((n) => n.t + n.dur));
    room.deadline = this.now() + COUNTDOWN_MS + (songEnd / room.speed) * 1000 + GRACE_MS;
    for (const p of room.players) Object.assign(p, { inRound: true, live: null, result: null });
    return [...room.players.map((p) => ({ to: p.id, msg: { type: 'go', in: COUNTDOWN_MS } })), ...this.state(room)];
  }

  private finishIfDone(room: Room) {
    if (room.phase === 'singing' && room.players.filter((p) => p.inRound).every((p) => p.result !== null)) this.endRound(room);
  }

  private endRound(room: Room) {
    room.phase = 'lobby';
    for (const p of room.players) p.inRound = false;
  }

  private roomOf(id: string): Room | undefined {
    const code = this.where.get(id);
    return code ? this.rooms.get(code) : undefined;
  }

  private stateMsg(room: Room): Out['msg'] {
    return {
      type: 'room',
      code: room.code,
      host: room.host,
      phase: room.phase,
      song: room.song?.title ?? null,
      players: room.players.map(({ id, name, live, result }) => ({ id, name, live, result })),
    };
  }

  private emptyState(code: string): Out['msg'] {
    return { type: 'room', code, host: null, phase: 'lobby', song: null, players: [] };
  }

  private watcherOuts(code: string, msg: Out['msg']): Out[] {
    return [...(this.watchers.get(code) ?? [])].map((to) => ({ to, msg }));
  }

  /** The room's state for everyone in it and everyone watching it. */
  private state(room: Room): Out[] {
    const msg = this.stateMsg(room);
    return [...room.players.map((p) => ({ to: p.id, msg })), ...this.watcherOuts(room.code, msg)];
  }
}

function roomCode(raw: unknown): string {
  const code = String(raw ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) throw new Error('The room code must be 4 to 8 letters or digits.');
  return code;
}

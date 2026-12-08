import { describe, expect, it } from 'vitest';
import { Rooms, type Out } from './rooms';

const song = { title: 'S', notes: [{ t: 2, dur: 1, midi: 60 }] };
const to = (outs: Out[], id: string) => outs.filter((o) => o.to === id).map((o) => o.msg);
const last = (outs: Out[], id: string, type: string) => to(outs, id).filter((m) => m.type === type).at(-1) as any;

function room() {
  const r = new Rooms();
  r.handle('a', { type: 'join', room: 'abcd', name: 'Ann' });
  const outs = r.handle('b', { type: 'join', room: 'ABCD', name: 'Bob' });
  return { r, outs };
}

describe('Rooms', () => {
  it('first to join hosts; everyone in the room gets the player list', () => {
    const { outs } = room();
    const state = last(outs, 'a', 'room');
    expect(state.code).toBe('ABCD');
    expect(state.host).toBe('a');
    expect(state.players.map((p: any) => p.name)).toEqual(['Ann', 'Bob']);
    expect(last(outs, 'b', 'welcome').id).toBe('b');
  });

  it('only the host picks the song, and everyone (also later joiners) receives it', () => {
    const { r } = room();
    expect(last(r.handle('b', { type: 'pick', song, key: 0, speed: 1 }), 'b', 'error').message).toMatch(/host/);
    const outs = r.handle('a', { type: 'pick', song, key: -2, speed: 0.75 });
    expect(last(outs, 'b', 'song')).toEqual({ type: 'song', song, key: -2, speed: 0.75 });
    expect(last(r.handle('c', { type: 'join', room: 'ABCD', name: 'Cy' }), 'c', 'song').song).toEqual(song);
  });

  it('start needs a song, then counts everyone in together', () => {
    const { r } = room();
    expect(last(r.handle('a', { type: 'start' }), 'a', 'error').message).toMatch(/song/);
    r.handle('a', { type: 'pick', song, key: 0, speed: 1 });
    const outs = r.handle('a', { type: 'start' });
    expect(last(outs, 'a', 'go').in).toBe(3000);
    expect(last(outs, 'b', 'go').in).toBe(3000);
    expect(last(outs, 'b', 'room').phase).toBe('singing');
  });

  it('shares live scores, and returns to the lobby when everyone has a result', () => {
    const { r } = room();
    r.handle('a', { type: 'pick', song, key: 0, speed: 1 });
    r.handle('a', { type: 'start' });
    expect(last(r.handle('b', { type: 'live', score: 40 }), 'a', 'room').players[1].live).toBe(40);
    r.handle('a', { type: 'result', score: 80 });
    const outs = r.handle('b', { type: 'result', score: 70 });
    const state = last(outs, 'a', 'room');
    expect(state.phase).toBe('lobby');
    expect(state.players.map((p: any) => p.result)).toEqual([80, 70]);
  });

  it('passes hosting on when the host leaves, and forgets empty rooms', () => {
    const { r } = room();
    expect(last(r.leave('a'), 'b', 'room').host).toBe('b');
    r.leave('b');
    expect(r.size).toBe(0);
  });

  it('finishes the round if a singer drops out mid-song', () => {
    const { r } = room();
    r.handle('a', { type: 'pick', song, key: 0, speed: 1 });
    r.handle('a', { type: 'start' });
    r.handle('a', { type: 'result', score: 50 });
    expect(last(r.leave('b'), 'a', 'room').phase).toBe('lobby');
  });

  it.each([
    [{ type: 'join', room: 'a!', name: 'X' }, /room code/],
    [{ type: 'join', room: 'ABCD', name: '' }, /name/],
    [{ type: 'join', room: 'ABCD', name: 'x'.repeat(40) }, /name/],
    [{ type: 'nonsense' }, /unknown|join/i],
    ['not an object', /unknown|join/i],
  ])('rejects bad input %#', (msg, error) => {
    const r = new Rooms();
    expect(last(r.handle('z', msg), 'z', 'error').message).toMatch(error);
  });

  it('rejects bad picks and scores', () => {
    const { r } = room();
    expect(last(r.handle('a', { type: 'pick', song: { notes: 'x' }, key: 0, speed: 1 }), 'a', 'error')).toBeTruthy();
    expect(last(r.handle('a', { type: 'pick', song, key: 40, speed: 1 }), 'a', 'error')).toBeTruthy();
    expect(last(r.handle('a', { type: 'pick', song, key: 0, speed: 3 }), 'a', 'error')).toBeTruthy();
    r.handle('a', { type: 'pick', song, key: 0, speed: 1 });
    r.handle('a', { type: 'start' });
    expect(last(r.handle('a', { type: 'live', score: 500 }), 'a', 'error')).toBeTruthy();
  });

  it('ends a round at its deadline even if someone never reports', () => {
    let now = 1_000_000;
    const r = new Rooms(() => now);
    r.handle('a', { type: 'join', room: 'ABCD', name: 'Ann' });
    r.handle('b', { type: 'join', room: 'ABCD', name: 'Bob' });
    r.handle('a', { type: 'pick', song, key: 0, speed: 0.5 }); // song ends at 3 s; at half speed 6 s
    r.handle('a', { type: 'start' });
    r.handle('a', { type: 'result', score: 90 });
    now += 3000 + 6000 + 14_000;
    expect(r.tick()).toEqual([]); // still within the grace period
    now += 2000;
    const state = last(r.tick(), 'a', 'room');
    expect(state.phase).toBe('lobby');
    expect(state.players.map((p: any) => p.result)).toEqual([90, null]);
  });

  it('lets the host end a stuck round, and nobody else', () => {
    const { r } = room();
    r.handle('a', { type: 'pick', song, key: 0, speed: 1 });
    r.handle('a', { type: 'start' });
    expect(last(r.handle('b', { type: 'end' }), 'b', 'error').message).toMatch(/host/);
    expect(last(r.handle('a', { type: 'end' }), 'b', 'room').phase).toBe('lobby');
  });

  it('keeps the first result: a player cannot change their score afterwards', () => {
    const { r } = room();
    r.handle('a', { type: 'pick', song, key: 0, speed: 1 });
    r.handle('a', { type: 'start' });
    r.handle('a', { type: 'result', score: 20 });
    r.handle('a', { type: 'result', score: 100 });
    const state = last(r.handle('a', { type: 'live', score: 100 }), 'a', 'error') ?? null;
    expect(state).toBeTruthy();
    expect(last(r.handle('b', { type: 'result', score: 50 }), 'a', 'room').players[0].result).toBe(20);
  });

  it('rejects joining a full room without leaving the room you are in', () => {
    const r = new Rooms();
    for (let i = 0; i < 8; i++) r.handle(`p${i}`, { type: 'join', room: 'FULL', name: `P${i}` });
    r.handle('x', { type: 'join', room: 'HOME', name: 'X' });
    r.handle('y', { type: 'join', room: 'HOME', name: 'Y' });
    const outs = r.handle('x', { type: 'join', room: 'FULL', name: 'X' });
    expect(last(outs, 'x', 'error').message).toMatch(/full/);
    expect(to(outs, 'y')).toEqual([]); // HOME was not told X left
    expect(last(r.handle('y', { type: 'join', room: 'HOME2', name: 'Y' }), 'x', 'room').players.map((p: any) => p.name)).toEqual(['X']);
  });

  describe('room password', () => {
    it('is set by whoever opens the room, and needed by everyone after', () => {
      const r = new Rooms();
      r.handle('a', { type: 'join', room: 'LOCK', name: 'Ann', password: 'tea' });
      expect(last(r.handle('b', { type: 'join', room: 'LOCK', name: 'Bob' }), 'b', 'error').message).toMatch(/password/);
      expect(last(r.handle('c', { type: 'join', room: 'LOCK', name: 'Cy', password: 'TEA' }), 'c', 'error').message).toMatch(/password/);
      expect(last(r.handle('d', { type: 'join', room: 'LOCK', name: 'Di', password: 'tea' }), 'd', 'room').players).toHaveLength(2);
    });

    it('a room without one stays open, and watching never needs one', () => {
      const r = new Rooms();
      r.handle('a', { type: 'join', room: 'OPEN', name: 'Ann' });
      expect(last(r.handle('b', { type: 'join', room: 'OPEN', name: 'Bob', password: 'anything' }), 'b', 'room').players).toHaveLength(2);
      r.handle('c', { type: 'join', room: 'LOCK', name: 'Cy', password: 'tea' });
      expect(last(r.handle('w', { type: 'watch', room: 'LOCK' }), 'w', 'room').players).toHaveLength(1);
    });

    it('is gone with the room: the next one to open it chooses again', () => {
      const r = new Rooms();
      r.handle('a', { type: 'join', room: 'LOCK', name: 'Ann', password: 'tea' });
      r.leave('a');
      expect(last(r.handle('b', { type: 'join', room: 'LOCK', name: 'Bob' }), 'b', 'room').players).toHaveLength(1);
    });

    it('is never sent to anyone', () => {
      const r = new Rooms();
      const outs = r.handle('a', { type: 'join', room: 'LOCK', name: 'Ann', password: 'tea' });
      expect(JSON.stringify(outs)).not.toContain('tea');
    });

    it('tells a joiner when the password they typed was not needed (the room is open)', () => {
      const r = new Rooms();
      r.handle('a', { type: 'join', room: 'OPEN', name: 'Ann' });
      expect(last(r.handle('b', { type: 'join', room: 'OPEN', name: 'Bob', password: 'tea' }), 'b', 'welcome')).toEqual({ type: 'welcome', id: 'b', passwordUnused: true });
      expect(last(r.handle('c', { type: 'join', room: 'OPEN', name: 'Cy' }), 'c', 'welcome')).toEqual({ type: 'welcome', id: 'c' });
    });

    it('is at most 40 characters', () => {
      const r = new Rooms();
      expect(last(r.handle('a', { type: 'join', room: 'LOCK', name: 'Ann', password: 'x'.repeat(41) }), 'a', 'error').message).toMatch(/password/);
    });
  });

  describe('watchers (spectators such as a stream overlay)', () => {
    it('see the singers and live scores without becoming a singer', () => {
      const { r } = room();
      const first = last(r.handle('w', { type: 'watch', room: 'abcd' }), 'w', 'room');
      expect(first.players.map((p: any) => p.name)).toEqual(['Ann', 'Bob']);
      r.handle('a', { type: 'pick', song, key: 0, speed: 1 });
      const outs = r.handle('a', { type: 'start' });
      expect(last(outs, 'w', 'room')).toMatchObject({ phase: 'singing', song: 'S' });
      expect(to(outs, 'w').some((m) => m.type === 'go')).toBe(false);
      expect(last(r.handle('b', { type: 'live', score: 33 }), 'w', 'room').players[1].live).toBe(33);
    });

    it('cannot pick, start or send scores', () => {
      const { r } = room();
      r.handle('w', { type: 'watch', room: 'ABCD' });
      for (const msg of [{ type: 'pick', song, key: 0, speed: 1 }, { type: 'start' }, { type: 'live', score: 5 }])
        expect(last(r.handle('w', msg), 'w', 'error')).toBeTruthy();
    });

    it('can watch a room before anyone is in it, and hears when it empties', () => {
      const r = new Rooms();
      expect(last(r.handle('w', { type: 'watch', room: 'SOON' }), 'w', 'room').players).toEqual([]);
      expect(last(r.handle('a', { type: 'join', room: 'SOON', name: 'Ann' }), 'w', 'room').players[0].name).toBe('Ann');
      expect(last(r.leave('a'), 'w', 'room').players).toEqual([]);
      r.leave('w');
      expect(r.size).toBe(0);
    });

    it('caps watchers at 20 per room', () => {
      const r = new Rooms();
      for (let i = 0; i < 20; i++) r.handle(`w${i}`, { type: 'watch', room: 'BUSY' });
      expect(last(r.handle('w20', { type: 'watch', room: 'BUSY' }), 'w20', 'error').message).toMatch(/watch/);
    });
  });

  it('caps a room at 8 singers', () => {
    const r = new Rooms();
    for (let i = 0; i < 8; i++) r.handle(`p${i}`, { type: 'join', room: 'FULL', name: `P${i}` });
    expect(last(r.handle('p8', { type: 'join', room: 'FULL', name: 'Late' }), 'p8', 'error').message).toMatch(/full/);
  });
});

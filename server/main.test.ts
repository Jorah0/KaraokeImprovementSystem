import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startRoomServer } from './main';

const PORT = 8797;
let server: ReturnType<typeof startRoomServer>;
beforeAll(async () => {
  server = startRoomServer(PORT, '127.0.0.1');
  await server.ready;
});
afterAll(() => server.close());

/** Connects, joins, and resolves with the first room state. */
function joinAs(name: string): Promise<{ ws: WebSocket; state: any }> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
    ws.on('error', fail);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'join', room: 'SAFE', name })));
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (m.type === 'room') ok({ ws, state: m });
    });
  });
}

describe('room server', () => {
  it('survives a client sending a frame over the size limit, and keeps serving others', async () => {
    const bad = new WebSocket(`ws://127.0.0.1:${PORT}`);
    bad.on('error', () => {}); // the server will drop this client
    await new Promise((ok) => bad.on('open', ok));
    const closed = new Promise((ok) => bad.on('close', ok));
    bad.send('x'.repeat(2_000_000));
    await closed;
    const { ws, state } = await joinAs('Still here');
    expect(state.players[0].name).toBe('Still here');
    ws.close();
  });
});

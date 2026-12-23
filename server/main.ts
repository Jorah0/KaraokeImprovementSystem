/**
 * The shared room server for singing together. One person runs it (`npm run server`); everyone else
 * enters its address in "Sing together". It only relays rooms, songs and scores: no audio passes through.
 */
import { WebSocketServer, type WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { Rooms, type Out } from './rooms.ts';

const MAX_CONNECTIONS = 200;
const MAX_BUFFERED = 2_000_000; // a client that stops reading is dropped before its backlog grows past this

export function startRoomServer(port = 8787, host = '0.0.0.0') {
  const wss = new WebSocketServer({ port, host, maxPayload: 1_000_000 }); // a 5000-note song is ~250 KB
  const rooms = new Rooms();
  const sockets = new Map<string, WebSocket>();
  const alive = new WeakMap<WebSocket, boolean>();
  const deliver = (outs: Out[]) => {
    for (const o of outs) {
      const s = sockets.get(o.to);
      if (!s || s.readyState !== s.OPEN) continue;
      if (s.bufferedAmount > MAX_BUFFERED) s.terminate();
      else s.send(JSON.stringify(o.msg));
    }
  };
  // A listening server must never die on one bad client.
  wss.on('error', (e) => console.error('room server error:', e.message));

  // Rounds past their deadline end; sockets that stopped answering pings (sleeping laptops) are dropped.
  const ticker = setInterval(() => deliver(rooms.tick()), 1000);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) ws.terminate();
      else {
        alive.set(ws, false);
        ws.ping();
      }
    }
  }, 15_000);
  wss.on('close', () => {
    clearInterval(ticker);
    clearInterval(heartbeat);
  });

  wss.on('connection', (ws) => {
    // Protocol errors (oversized frame, bad UTF-8) arrive here; without a listener Node would crash the server.
    ws.on('error', () => ws.terminate());
    if (wss.clients.size > MAX_CONNECTIONS) {
      ws.close(1013, 'Server full');
      return;
    }
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    const id = randomUUID();
    sockets.set(id, ws);
    let windowStart = 0;
    let count = 0;
    ws.on('message', (data) => {
      // ponytail: crude flood guard (30 messages a second per player); a real client sends ~1.
      const now = Date.now();
      if (now - windowStart > 1000) [windowStart, count] = [now, 0];
      if (++count > 30) return;
      let msg: unknown = null;
      try {
        msg = JSON.parse(String(data));
      } catch {
        /* handled as an unknown message */
      }
      deliver(rooms.handle(id, msg));
    });
    ws.on('close', () => {
      sockets.delete(id);
      deliver(rooms.leave(id));
    });
  });

  return {
    ready: new Promise<void>((ok, fail) => {
      wss.once('listening', ok);
      wss.once('error', fail);
    }),
    // Disconnects everyone first: the underlying HTTP server would otherwise wait for open sockets forever. It also waits
    // for connections that never became players (a port scanner), which `ws` does not list: those get one second.
    close: () =>
      new Promise<void>((ok) => {
        const giveUp = setTimeout(ok, 1000);
        for (const c of wss.clients) c.terminate();
        wss.close(() => {
          clearTimeout(giveUp);
          ok();
        });
      }),
  };
}

/** Addresses other PCs on the same network can use to reach this one. */
export function lanAddresses(port: number): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => `ws://${a!.address}:${port}`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const port = Number(process.env.PORT ?? 8787);
  const server = startRoomServer(port);
  server.ready.then(
    () => {
      console.log(`Karaoke Coach room server running on port ${port}.`);
      console.log('Players on this PC use:  ws://localhost:' + port);
      for (const a of lanAddresses(port)) console.log('Players on your network: ' + a);
      console.log('(Windows may ask to allow Node through the firewall: allow it on private networks.)');
    },
    (e: Error) => {
      console.error(`Could not start on port ${port}: ${e.message}`);
      process.exit(1);
    },
  );
}

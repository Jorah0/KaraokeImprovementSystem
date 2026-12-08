---
status: proposed
date: 2026-12-07
---

# Every server-side WebSocket needs an `error` listener

**Observed failure.** The room server (`server/main.ts`) accepted connections without `ws.on('error', …)`. One client
sending a frame over `maxPayload` (1 MB) made `ws` emit `error` on that socket; with no listener Node threw it as an
uncaught exception and the whole server, with every room, stopped.

**Root cause (verified).** `ws` 8 emits `'error'` on the server-side socket for protocol faults (oversized frame, bad
UTF-8, bad opcode). An `EventEmitter` `'error'` with no listener is thrown. Reproduced by `server/main.test.ts`
(Vitest reported the uncaught exception) before the fix.

**Correction.** `ws.on('error', () => ws.terminate())` on every connection, `wss.on('error', …)` on the server, plus a
heartbeat that drops sockets that stop answering pings.

**Regression test.** `server/main.test.ts`: a real server survives a 2 MB frame and still serves the next player.

**Lesson.** Anything that listens on the network must survive any single client: attach `error` listeners on every
socket and server, and test it with a real hostile frame, not only through socket-free logic tests.

**Narrowest enforcing layer.** The test above (in place).

// Karaoke Coach desktop app: serves the built page from a private secure scheme (needed for the mic and
// the audio worklet), allows only microphone access, and can host a room server for friends on the LAN.
import { app, BrowserWindow, ipcMain, net, protocol, session, shell } from 'electron';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lanAddresses, startRoomServer } from '../dist-server/main.js';

const here = dirname(fileURLToPath(import.meta.url));
const dist = normalize(join(here, '..', 'dist'));
const PORT = 8787;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// One copy at a time: a second would take the mic again and could not host (the port is in use). It shows the first instead.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

let room = null; // the hosted room server, when this PC hosts

async function hostRoom() {
  if (!room) {
    const server = startRoomServer(PORT);
    try {
      await server.ready;
    } catch (e) {
      throw new Error(e?.code === 'EADDRINUSE' ? `Port ${PORT} is already in use: is a room server already running on this PC?` : String(e?.message ?? e));
    }
    room = server;
  }
  return [`ws://localhost:${PORT}`, ...lanAddresses(PORT)];
}

app.whenReady().then(() => {
  if (!primary) return; // quitting
  protocol.handle('app', (request) => {
    const path = decodeURIComponent(new URL(request.url).pathname);
    const file = normalize(join(dist, path === '/' ? 'index.html' : path));
    if (!file.startsWith(dist + sep)) return new Response('Not found', { status: 404 }); // no escaping the app folder
    return net.fetch(pathToFileURL(file).toString());
  });

  // Only the microphone, and only audio: no camera, location, notifications, etc.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done, details) =>
    done(permission === 'media' && (details.mediaTypes ?? []).every((t) => t === 'audio')),
  );
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  ipcMain.handle('room:host', () => hostRoom());

  const win = new BrowserWindow({
    width: 1100,
    height: 850,
    title: 'Karaoke Coach',
    autoHideMenuBar: true,
    backgroundColor: '#0f1424',
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) e.preventDefault();
  });
  app.on('second-instance', () => {
    if (win.isDestroyed()) return; // closing down
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  void win.loadURL('app://karaoke/');
});

app.on('window-all-closed', async () => {
  await room?.close();
  app.quit();
});

// The only bridge from the page to the desktop app: host or stop a room server on this PC.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('karaokeHost', {
  start: () => ipcRenderer.invoke('room:host'),
  stop: () => ipcRenderer.invoke('room:stop'),
});

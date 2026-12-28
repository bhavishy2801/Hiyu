const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hiyuDesktop', {
  platform: process.platform,
  setColors: (bg, symbol) => ipcRenderer.send('colors', bg, symbol),
});

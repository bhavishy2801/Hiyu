const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hiyuDesktop', {
  platform: process.platform,
  setTheme: (theme) => ipcRenderer.send('theme', theme),
});

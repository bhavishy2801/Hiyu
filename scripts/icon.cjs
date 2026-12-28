// Renders web/public/icon.svg to the PNG the desktop app uses. Run: npx electron scripts/icon.cjs
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } });
  const svg = readFileSync(path.join(root, 'web/public/icon.svg'), 'utf8').replace('<svg ', '<svg width="512" height="512" style="display:block" ');
  await w.loadURL('data:text/html;base64,' + Buffer.from(`<body style="margin:0">${svg}`).toString('base64'));
  await new Promise((r) => setTimeout(r, 500));
  const image = await w.webContents.capturePage();
  writeFileSync(path.join(root, 'desktop/icon.png'), image.toPNG());
  console.log('icon', image.getSize());
  app.quit();
});

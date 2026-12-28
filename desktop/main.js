// The desktop app: the same interface and engine as the website, without a server. Pages and
// API calls go through a private app:// protocol, so no network port is opened.
import { app, BrowserWindow, Menu, nativeTheme, protocol, shell, ipcMain } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getToolchains } from '../engine/toolchains.js';
import { createApi } from '../server/api.js';
import { serveStatic } from '../server/static.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ORIGIN = 'app://hiyu';
const COLORS = { dark: { bg: '#0e1215', symbol: '#e6ebee' }, light: { bg: '#e9edf0', symbol: '#141b20' } };

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.setAppUserModelId('app.hiyu.desktop');

let window;
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
const readState = () => {
  try {
    const s = JSON.parse(readFileSync(stateFile(), 'utf8'));
    return { width: Math.max(900, s.width | 0), height: Math.max(600, s.height | 0), maximized: Boolean(s.maximized), theme: s.theme === 'light' ? 'light' : 'dark' };
  } catch {
    return { width: 1440, height: 900, maximized: false, theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light' };
  }
};

function createWindow() {
  const state = readState();
  const color = COLORS[state.theme];
  window = new BrowserWindow({
    width: state.width,
    height: state.height,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Hiyu',
    icon: path.join(here, 'icon.png'),
    backgroundColor: color.bg,
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 16, y: 16 } } : { titleBarOverlay: { color: color.bg, symbolColor: color.symbol, height: 46 } }),
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (state.maximized) window.maximize();
  window.once('ready-to-show', () => window.show());
  window.on('close', () => {
    try {
      mkdirSync(path.dirname(stateFile()), { recursive: true });
      const { width, height } = window.getNormalBounds();
      writeFileSync(stateFile(), JSON.stringify({ width, height, maximized: window.isMaximized(), theme: state.theme }));
    } catch {
      // the window size is a convenience, not worth an error on exit
    }
  });
  window.on('closed', () => (window = null));
  ipcMain.removeAllListeners('theme');
  ipcMain.on('theme', (_event, theme) => {
    if (!Object.hasOwn(COLORS, theme) || !window) return;
    state.theme = theme;
    window.setBackgroundColor(COLORS[theme].bg);
    if (process.platform !== 'darwin') window.setTitleBarOverlay({ color: COLORS[theme].bg, symbolColor: COLORS[theme].symbol, height: 46 });
  });
  // This window only ever shows the app itself.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) event.preventDefault();
  });
  window.loadURL(`${ORIGIN}/`);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(() => {
    // Edit shortcuts need a menu on macOS; elsewhere the page handles them itself.
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
    const api = createApi();
    protocol.handle('app', (request) => {
      const { host, pathname } = new URL(request.url);
      if (host !== 'hiyu') return new Response('Not found', { status: 404 });
      return pathname.startsWith('/api/') ? api(request) : serveStatic(request);
    });
    getToolchains();
    createWindow();
    app.on('activate', () => {
      if (!window) createWindow();
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

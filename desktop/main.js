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
const START = `${ORIGIN}/app/`;
const BAR = 52;
// The window's own colors until the page reports its theme; later starts reuse the last ones.
const COLORS = { dark: { bg: '#0c1020', symbol: '#e8ebf8' }, light: { bg: '#e8ecf8', symbol: '#131833' } };
const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.setAppUserModelId('app.hiyu.desktop');

let window;
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
const deviceColors = () => COLORS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'];
const readState = () => {
  try {
    const s = JSON.parse(readFileSync(stateFile(), 'utf8'));
    return { width: Math.max(900, s.width | 0), height: Math.max(600, s.height | 0), maximized: Boolean(s.maximized), colors: isColor(s.colors?.bg) && isColor(s.colors?.symbol) ? s.colors : deviceColors() };
  } catch {
    return { width: 1440, height: 900, maximized: false, colors: deviceColors() };
  }
};

function createWindow() {
  const state = readState();
  const color = state.colors;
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
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 16, y: 19 } } : { titleBarOverlay: { color: color.bg, symbolColor: color.symbol, height: BAR } }),
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (state.maximized) window.maximize();
  window.once('ready-to-show', () => window.show());
  window.on('close', () => {
    try {
      mkdirSync(path.dirname(stateFile()), { recursive: true });
      const { width, height } = window.getNormalBounds();
      writeFileSync(stateFile(), JSON.stringify({ width, height, maximized: window.isMaximized(), colors: state.colors }));
    } catch {
      // the window size is a convenience, not worth an error on exit
    }
  });
  window.on('closed', () => (window = null));
  ipcMain.removeAllListeners('colors');
  ipcMain.on('colors', (_event, bg, symbol) => {
    if (!isColor(bg) || !isColor(symbol) || !window) return;
    state.colors = { bg, symbol };
    window.setBackgroundColor(bg);
    if (process.platform !== 'darwin') window.setTitleBarOverlay({ color: bg, symbolColor: symbol, height: BAR });
  });
  // This window only ever shows the app itself.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${ORIGIN}/`)) event.preventDefault();
  });
  window.loadURL(START);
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

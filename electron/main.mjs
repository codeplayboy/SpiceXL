import { app, BrowserWindow, Menu, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCatalogueServer } from '../scripts/catalogue-server.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
let catalogueServer;
let mainWindow;

function createMenu() {
  return Menu.buildFromTemplate([
    {
      label: 'SpiceXL',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    }
  ]);
}

async function createWindow() {
  const { url, server } = await startCatalogueServer({ cacheDirectory: path.join(app.getPath('userData'), 'catalogue-cache') });
  catalogueServer = server;
  const allowedOrigin = new URL(url).origin;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 360,
    minHeight: 620,
    show: false,
    backgroundColor: '#080D16',
    title: 'SpiceXL',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(directory, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin !== allowedOrigin) event.preventDefault();
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  await mainWindow.loadURL(url);
}

app.setAppUserModelId('com.spicexl.desktop');
app.whenReady().then(async () => {
  Menu.setApplicationMenu(createMenu());
  await createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => catalogueServer?.close());

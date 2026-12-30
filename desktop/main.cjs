'use strict';
const messages = require('../host/en.json');
const { app, BrowserWindow, shell, dialog, ipcMain, Menu, session } = require('electron');
const path = require('node:path'),
  fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { productName } = require('../package.json');
const { createSession, launchOptions } = require('../host/session.cjs');

if (process.env.CT_STUDIO_TEST === '1' && process.env.CT_TEST_DATA)
  app.setPath('userData', process.env.CT_TEST_DATA);
const ui = pathToFileURL(path.join(__dirname, '../build/ui/index.html')).href;
app.commandLine.appendSwitch('lang', 'en-US');
const filters = [{ name: productName, extensions: ['ctstudio'] }];
let window, studio;

async function action(ev, command, arg) {
  if (ev.senderFrame?.url !== ui || ev.sender !== window?.webContents) return;
  const session = studio,
    win = window;
  const post = (type, data) => {
    if (!win.isDestroyed()) win.webContents.send('studio', type, data);
  };
  if (['pick', 'loadWorkspace', 'saveWorkspace', 'exportReport'].includes(command)) {
    if (session.busy) return;
    if (command === 'pick' || command === 'loadWorkspace') {
      const r = await dialog.showOpenDialog(
        win,
        command === 'pick'
          ? {
              title: messages.pickDirectory,
              buttonLabel: messages.selectFolder,
              properties: ['openDirectory', 'multiSelections'],
            }
          : { title: messages.openWorkspace, buttonLabel: messages.open, filters, properties: ['openFile'] },
      );
      if (r.canceled) return;
      arg = command === 'pick' ? r.filePaths : r.filePaths[0];
    } else {
      const r = await dialog.showSaveDialog(
        win,
        command === 'saveWorkspace'
          ? {
              title: messages.saveManifest,
              buttonLabel: messages.save,
              filters,
              defaultPath: 'workspace.ctstudio',
            }
          : {
              title: messages.exportReport,
              buttonLabel: messages.save,
              defaultPath: 'analysis.relations.json',
              filters: [{ name: productName + ' JSON', extensions: ['json'] }],
            },
      );
      if (r.canceled) return;
      arg = command === 'exportReport' ? { file: r.filePath, revision: arg } : r.filePath;
    }
    if (win.isDestroyed()) return;
  }
  if (command === 'showReport') {
    const file = session.reportFor(arg)?.reportPath;
    if (file && fs.existsSync(file)) shell.showItemInFolder(file);
    else post('notice', messages.reportMissing);
    return;
  }
  return session.dispatch(command, arg, post);
}

function openWindow() {
  studio = createSession({ dataDir: app.getPath('userData'), legacy: true, ...launchOptions(process.argv) });
  const win = (window = new BrowserWindow({
    width: 1580,
    height: 968,
    minWidth: 1060,
    minHeight: 650,
    show: false,
    title: productName,
    backgroundColor: '#10141c',
    icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#171b24', symbolColor: '#c5cedf', height: 47 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: false,
      spellcheck: false,
    },
  }));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('closed', () => {
    studio.dispose();
    window = null;
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    studio.cancel();
    if (!win.isDestroyed() && details.reason !== 'clean-exit') win.reload();
  });
  win.once('ready-to-show', () => win.show());
  void win.loadURL(ui);
}
app.whenReady().then(() => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _p, done) => done(false));
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, done) =>
    done({ cancel: true }),
  );
  ipcMain.handle('action', action);
  openWindow();
  app.on('activate', () => {
    if (!window) openWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

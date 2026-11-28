'use strict';

const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  APP_URL,
  CONTENT_SECURITY_POLICY,
  isAppOrigin,
  isAppNavigation,
  isAllowedExternalUrl,
  resolveAssetPath,
} = require('./security.cjs');
const { createWatchSiteOpener } = require('./watch-site-opener.cjs');
const { configurePortableData } = require('./portable-data.cjs');
const { backupDownloadOptions } = require('./backup-download.cjs');
const { createBackupRecovery, assertSender } = require('./backup-recovery.cjs');
let portablePaths;
try {
  portablePaths = configurePortableData(app);
} catch {
  dialog.showErrorBox('Whats Next needs a writable folder',
    'Extract the complete Whats Next folder to a writable location, then open Whats Next.exe. Its Data folder must be a normal writable directory, not a file or link. No library was moved or replaced, and the app will not fall back to AppData.');
  app.exit(1);
}
const openWatchSite = createWatchSiteOpener({ dialog, shell, isAppOrigin });

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'whatsnext',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

let mainWindow = null;
const backupRecovery = createBackupRecovery({ directory: portablePaths?.backups, dialog, getWindow: () => mainWindow });
for (const [channel, method] of [['backups:status', 'status'], ['backups:configure', 'configure'], ['backups:save', 'save']]) {
  ipcMain.handle(channel, (event, value) => {
    assertSender(event);
    if (event.sender !== mainWindow?.webContents) throw new Error('Unknown app window.');
    return backupRecovery[method](value);
  });
}

function openSource(url) {
  if (!isAllowedExternalUrl(url)) return;
  void shell.openExternal(url).catch(() => {
    dialog.showErrorBox('Could not open link', 'Your browser could not open this address.');
  });
}

function inventory(root, relative = '', files = new Set()) {
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) inventory(root, name, files);
    else if (entry.isFile()) files.add(name);
    // Symlinks are deliberately not served by the app protocol.
  }
  return files;
}

function configureProtocol() {
  // fs.promises.realpath uses the native resolver. Canonicalize the root the same way:
  // the JS resolver can preserve a Windows short path that native expands, causing false 403s.
  const distRoot = fs.realpathSync.native(path.join(app.getAppPath(), 'dist'));
  const assets = inventory(distRoot);
  if (!assets.has('index.html')) throw new Error('The application build is missing.');
  protocol.handle('whatsnext', async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response(null, { status: 405 });
    const asset = resolveAssetPath(distRoot, request.url);
    if (!asset || !assets.has(asset.relative)) return new Response(null, { status: 404 });
    try {
      const actual = await fs.promises.realpath(asset.path);
      const relative = path.relative(distRoot, actual);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
        return new Response(null, { status: 403 });
      const response = await net.fetch(pathToFileURL(actual).toString());
      return new Response(request.method === 'HEAD' ? null : response.body, {
        status: response.status,
        headers: {
          'Content-Type': asset.contentType,
          'Content-Security-Policy': CONTENT_SECURITY_POLICY,
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Cache-Control': 'no-cache',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function configureSession() {
  const ownSession = session.defaultSession;
  ownSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ownSession.setPermissionCheckHandler(() => false);
  ownSession.setDevicePermissionHandler(() => false);
  // Validate both backup formats; remote/executable downloads remain blocked.
  ownSession.on('will-download', (event, item, contents) => {
    const options = backupDownloadOptions(item, contents, portablePaths?.backups);
    if (!options) { event.preventDefault(); return; }
    item.setSaveDialogOptions(options);
  });
}

function configureMenu() {
  const isMac = process.platform === 'darwin';
  const menu = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    { label: 'File', submenu: [
      ...(portablePaths ? [{ label: 'Open data folder', click: () => { void shell.openPath(portablePaths.data); } }, { type: 'separator' }] : []),
      { role: isMac ? 'close' : 'quit' },
    ] },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        ...(!app.isPackaged
          ? [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }]
          : []),
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }] },
    {
      role: 'help',
      submenu: [
        {
          label: 'Whats Next on GitHub',
          click: () => openSource('https://github.com/beryllium22/whats-next-watchlist'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 760,
    minHeight: 600,
    title: 'Whats Next',
    icon: path.join(
      app.getAppPath(),
      process.platform === 'win32' ? 'electron/icon.ico' : 'dist/icon-512.png',
    ),
    backgroundColor: '#0b0d14',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) openSource(url);
    else void openWatchSite(url, mainWindow);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event) => {
    if (!isAppNavigation(event.url)) {
      event.preventDefault();
      openSource(event.url);
    }
  });
  mainWindow.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame || !isAppNavigation(event.url)) event.preventDefault();
  });
  mainWindow.webContents.on('will-redirect', (event) => {
    if (!isAppNavigation(event.url)) event.preventDefault();
  });
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  void mainWindow.loadURL(APP_URL).catch(() => {
    dialog.showErrorBox(
      'Whats Next could not start',
      'The application files could not be loaded. Extract a fresh portable folder and keep your Data folder, or run npm run build in the source folder.',
    );
    app.quit();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app
    .whenReady()
    .then(() => {
      configureProtocol();
      configureSession();
      configureMenu();
      createWindow();
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    })
    .catch(() => {
      dialog.showErrorBox(
        'Whats Next could not start',
        'The application build is missing or damaged. Run npm run build before npm run desktop, or extract a fresh portable folder and keep your Data folder.',
      );
      app.quit();
    });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

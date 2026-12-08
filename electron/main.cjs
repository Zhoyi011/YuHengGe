const { app, BrowserWindow, shell, ipcMain, Menu } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

function configureLinuxSandboxFallback() {
  if (process.platform !== 'linux') return;

  let shouldDisableSandbox =
    Boolean(process.env.APPIMAGE) ||
    process.env.YUHENGGE_NO_SANDBOX === '1';

  if (!shouldDisableSandbox) {
    try {
      const apparmorRestrictPath = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
      if (fs.existsSync(apparmorRestrictPath)) {
        const val = fs.readFileSync(apparmorRestrictPath, 'utf8').trim();
        if (val === '1') {
          shouldDisableSandbox = true;
        }
      }
    } catch {
      // Ignore proc read failures
    }
  }

  if (!shouldDisableSandbox) {
    try {
      const usernsClonePath = '/proc/sys/kernel/unprivileged_userns_clone';
      if (fs.existsSync(usernsClonePath)) {
        const val = fs.readFileSync(usernsClonePath, 'utf8').trim();
        if (val === '0') {
          shouldDisableSandbox = true;
        }
      }
    } catch {
      // Ignore proc read failures
    }
  }

  if (shouldDisableSandbox) {
    app.commandLine.appendSwitch('no-sandbox');
    app.commandLine.appendSwitch('disable-dev-shm-usage');
  }
}

configureLinuxSandboxFallback();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

let mainWindow = null;
let staticServer = null;
let serverUrl = '';

const DIST_DIR = path.join(__dirname, '..', 'dist');

function isAuthPopupUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    const host = parsed.hostname.toLowerCase();
    return (
      urlString === 'about:blank' ||
      host === 'accounts.google.com' ||
      host.endsWith('.google.com') ||
      host.endsWith('.googleusercontent.com') ||
      host === 'github.com' ||
      host.endsWith('.github.com') ||
      host === 'discord.com' ||
      host.endsWith('.discord.com') ||
      host.endsWith('.supabase.co') ||
      host === 'yuhengge.vercel.app' ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return urlString === 'about:blank';
  }
}

const PREFERRED_DESKTOP_PORTS = (() => {
  const custom = Number(process.env.YUHENGGE_DESKTOP_PORT);
  const candidates = Number.isInteger(custom) && custom > 1024 && custom < 65535
    ? [custom, 47831, 47832, 47833, 0]
    : [47831, 47832, 47833, 0];
  return Array.from(new Set(candidates));
})();

function createStaticRequestHandler() {
  return (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    let pathname = decodeURIComponent(reqUrl.pathname);
    if (pathname === '/') pathname = '/index.html';

    const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
    let filePath = path.join(DIST_DIR, safePath);

    if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const baseName = path.basename(filePath);

    if (baseName === 'version.json' || baseName === 'index.html' || baseName === 'sw.js') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }

    res.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(res);
  };
}

function tryListenOnPort(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(createStaticRequestHandler());

    const handleError = (err) => {
      server.removeListener('listening', handleListening);
      reject(err);
    };

    const handleListening = () => {
      server.removeListener('error', handleError);
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Failed to bind local desktop server'));
        return;
      }
      resolve({
        server,
        url: `http://localhost:${addr.port}`,
      });
    };

    server.once('error', handleError);
    server.once('listening', handleListening);
    server.listen(port, '127.0.0.1');
  });
}

async function startStaticServer() {
  let lastError = null;
  // Bind fixed localhost ports first so Supabase OAuth origin, callbacks, and local session storage persist across launches.
  for (const port of PREFERRED_DESKTOP_PORTS) {
    try {
      return await tryListenOnPort(port);
    } catch (err) {
      lastError = err;
      if (port !== 0 && err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
        continue;
      }
      throw err;
    }
  }
  throw lastError || new Error('Unable to start local desktop static server');
}

function createWindow(startUrl) {
  Menu.setApplicationMenu(null);

  const iconPath = path.join(__dirname, '..', 'electron-resources', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: '欲衡阁 · 私密阅读平台',
    backgroundColor: '#fafafa',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }

    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-create-window', (childWindow, details) => {
    if (isAuthPopupUrl(details?.url || '')) {
      const cleanUa = childWindow.webContents
        .getUserAgent()
        .replace(/Electron\/\S+\s*/gi, '')
        .replace(/yuhengge-reading\/\S+\s*/gi, '');
      childWindow.webContents.setUserAgent(cleanUa);
    }
  });

  const cleanMainUa = mainWindow.webContents
    .getUserAgent()
    .replace(/Electron\/\S+\s*/gi, '')
    .replace(/yuhengge-reading\/\S+\s*/gi, '');
  mainWindow.webContents.setUserAgent(cleanMainUa);

  mainWindow.loadURL(startUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('desktop:open-external', async (_event, targetUrl) => {
  if (typeof targetUrl === 'string' && (targetUrl.startsWith('https://') || targetUrl.startsWith('http://'))) {
    await shell.openExternal(targetUrl);
    return true;
  }
  return false;
});

ipcMain.handle('desktop:get-info', async () => {
  return {
    isDesktop: true,
    platform: process.platform,
    arch: process.arch,
    appVersion: app.getVersion(),
  };
});

app.whenReady().then(async () => {
  const devUrl = process.env.ELECTRON_START_URL;
  if (devUrl) {
    serverUrl = devUrl;
  } else {
    const started = await startStaticServer();
    staticServer = started.server;
    serverUrl = started.url;
  }

  createWindow(serverUrl);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && serverUrl) {
      createWindow(serverUrl);
    }
  });
});

app.on('window-all-closed', () => {
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

'use strict';
const messages = require('../host/en.json');
// Local companion only. Do not expose the filesystem API on the LAN.
const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { createSession, launchOptions, defaultData } = require('../host/session.cjs');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
const host = '127.0.0.1';
function localPath(value) {
  if (typeof value !== 'string' || !value.trim() || /^[\\/]{2}/.test(value) || value.includes('\0'))
    throw new Error(messages.localPathRequired);
  return path.resolve(value);
}
async function browse({ folder, kind }) {
  const dir = folder ? localPath(folder) : process.cwd();
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  const directories = [],
    files = [];
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) directories.push(full);
    else if (kind === 'loadWorkspace' && e.isFile() && e.name.toLowerCase().endsWith('.ctstudio'))
      files.push(full);
  }
  return {
    folder: dir,
    parent: path.dirname(dir),
    directories: directories.sort(),
    files: files.sort(),
    separator: path.sep,
  };
}
async function readBody(req) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 128 * 1024) throw new Error(messages.bodyTooLarge);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function createServer({ dataDir = path.join(defaultData(), 'web'), ...launch } = {}) {
  const token = crypto.randomBytes(32).toString('hex'),
    sessions = new Map();
  const dist = path.resolve(__dirname, '../build/ui');
  if (!fs.existsSync(path.join(dist, 'index.html'))) throw new Error(messages.buildRequired);
  const dispose = (id) => {
    sessions.get(id)?.session.dispose();
    sessions.delete(id);
  };
  const cleanup = setInterval(() => {
    for (const [id, item] of sessions)
      if (!item.session.busy && Date.now() - item.access > 2 * 60 * 60 * 1000) dispose(id);
  }, 60000);
  cleanup.unref();
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const reject = (status, message) => {
      res.statusCode = status;
      res.end(message);
    };
    const authority = host + ':' + server.address().port;
    if (req.headers.host !== authority) return reject(403, 'Forbidden');
    if (req.method === 'GET') {
      const file = req.url === '/' || req.url === '/index.html' ? 'index.html' : req.url.slice(1);
      const mime = types[path.extname(file)];
      if (!mime || (file !== 'index.html' && !/^assets\/[a-zA-Z0-9_.-]+$/.test(file)))
        return reject(404, 'Not found');
      try {
        const content = await fs.promises.readFile(path.join(dist, file));
        res.setHeader('Content-Type', mime);
        res.end(content);
      } catch {
        reject(404, 'Not found');
      }
      return;
    }
    if (
      req.method !== 'POST' ||
      req.url !== '/api' ||
      req.headers.origin !== 'http://' + authority ||
      req.headers.authorization !== 'Bearer ' + token ||
      req.headers['content-type'] !== 'application/json'
    )
      return reject(403, 'Forbidden');
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    const send = (data) => {
      if (!res.destroyed) res.write(JSON.stringify(data) + '\n');
    };
    const post = (type, data) => send({ type, data });
    try {
      const { id, command, arg } = await readBody(req);
      if (command === 'connect') {
        if (sessions.size >= 12) throw new Error(messages.sessionLimit);
        const key = crypto.randomUUID();
        sessions.set(key, { session: createSession({ dataDir, ...launch }), access: Date.now() });
        send({ value: key });
        return;
      }
      const entry = sessions.get(id);
      if (!entry) throw new Error(messages.sessionExpired);
      entry.access = Date.now();
      const { session } = entry;
      if (command === 'disconnect') {
        dispose(id);
        return;
      }
      if (command === 'browse') {
        send({ value: await browse(arg) });
        return;
      }
      if (command === 'showReport') {
        const json = session.reportFor(arg)?.reportText;
        if (!json) throw new Error(messages.noReport);
        send({ value: json });
        return;
      }
      let value = arg;
      if (command === 'pick') {
        if (!Array.isArray(arg) || !arg.length) throw new Error(messages.selectDirectory);
        value = arg.map(localPath);
      }
      if (command === 'loadWorkspace' || command === 'saveWorkspace') value = localPath(arg);
      if (command === 'exportReport') value = { revision: arg.revision, file: localPath(arg.file) };
      const result = await session.dispatch(command, value, post);
      send({ value: result ?? null });
    } catch (error) {
      send({ error: error.message });
    } finally {
      res.end();
    }
  });
  server.on('close', () => {
    clearInterval(cleanup);
    for (const id of sessions.keys()) dispose(id);
  });
  function listen(port = 0) {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        resolve('http://' + host + ':' + server.address().port + '/#' + token);
      });
    });
  }
  return { listen, server };
}
module.exports = { createServer };
if (require.main === module) {
  const args = process.argv.slice(2),
    port = Number(args.find((a) => a.startsWith('--port='))?.slice(7) || 0);
  const { listen } = createServer(launchOptions(args));
  listen(port)
    .then((url) => {
      console.log(messages.localUrl);
      console.log(url);
      console.log(messages.stopServer);
      if (args.includes('--open') && process.env.CT_NO_BROWSER !== '1') {
        const win = process.platform === 'win32';
        const bin = win ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
        const argv = win ? ['url.dll,FileProtocolHandler', url] : [url];
        const env = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        require('node:child_process')
          .spawn(bin, argv, { windowsHide: true, env, stdio: 'ignore' })
          .on('error', () => console.warn(messages.manualBrowser));
      }
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}

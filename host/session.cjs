'use strict';
const messages = require('./en.json');
const path = require('node:path'),
  fs = require('node:fs'),
  crypto = require('node:crypto');
const { run, reports } = require('../engine');
const { version } = require('../package.json');

function readManifest(file) {
  if (path.extname(file).toLowerCase() !== '.ctstudio' || fs.statSync(file).size > 1024 * 1024)
    throw new Error(messages.manifestRequired);
  const def = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (
    def?.schema !== 1 ||
    !Array.isArray(def.directories) ||
    !def.directories.length ||
    def.directories.some((s) => typeof s !== 'string' || !s.trim() || /^[\\/]{2}/.test(s))
  )
    throw new Error(messages.invalidManifest);
  return def.directories.map((s) => path.resolve(path.dirname(file), s));
}
function saveManifest(file, paths, previous) {
  const dir = fs.realpathSync(path.dirname(file));
  if (path.extname(file).toLowerCase() !== '.ctstudio') throw new Error(messages.manifestExtension);
  reports.assertOutside(
    dir,
    [...paths, ...previous].map((path) => ({ path })),
  );
  const directories = paths.map((x) => path.relative(dir, x).split(path.sep).join('/') || '.');
  fs.writeFileSync(file, JSON.stringify({ schema: 1, directories }, null, 2) + '\n', { flag: 'wx' });
}
function launchOptions(args) {
  const initial = args.filter((x) => x.startsWith('--project=')).map((x) => path.resolve(x.slice(10)));
  const manifest = args.find((x) => x.startsWith('--workspace='))?.slice(12);
  return { initial, manifest };
}

// Each host owns one session per window/tab. Only a successful scan commits
// the new sources and revision. All reads are from that immutable snapshot.
function createSession({ dataDir, initial = [], manifest, legacy = false }) {
  const state = path.join(dataDir, 'recent.json');
  let active = null,
    last = null,
    seq = 0,
    pending = [],
    recents = [],
    saved = [];
  try {
    const previous = path.join(path.dirname(dataDir), 'CocosTrace Studio', 'recent.json');
    const file = legacy && !fs.existsSync(state) ? previous : state;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const valid = (x) => typeof x === 'string' && path.isAbsolute(x);
    recents = data.recents.filter(valid).slice(0, 10);
    saved = data.paths.filter(valid).filter((x) => fs.existsSync(x));
  } catch {
    recents = [];
  }
  function remember(paths, roots, post) {
    recents = [...new Set([...paths, ...recents])].slice(0, 10);
    const tmp = state + '.' + crypto.randomUUID() + '.tmp';
    try {
      reports.assertOutside(dataDir, roots);
      fs.mkdirSync(dataDir, { recursive: true });
      reports.assertOutside(dataDir, roots);
      fs.writeFileSync(tmp, JSON.stringify({ recents, paths }), { flag: 'wx' });
      fs.renameSync(tmp, state);
    } catch {
      try {
        fs.unlinkSync(tmp);
      } catch {}
      post('notice', messages.recentWriteFailed);
    }
  }
  function cancel() {
    const job = active;
    active = null;
    job?.abort();
    return !!job;
  }
  async function open(paths, preview, post) {
    if (!paths.length || active) return;
    const job = (active = new AbortController());
    const current = () => job === active;
    const onProgress = (s) => {
      if (current()) post('progress', s);
    };
    try {
      onProgress(preview ? messages.readingTree : messages.preparing);
      const result = await run(paths, { preview, onProgress, signal: job.signal });
      if (!current()) return;
      if (result.preview) {
        pending = result.preview.roots.map((r) => r.path);
        post('preview', result.preview);
        return;
      }
      const { sources, ...snapshot } = result.snapshot;
      const output = reports.target(path.join(dataDir, 'reports'), snapshot.roots);
      let reportPath,
        reportError = result.reportError;
      if (result.reportText)
        try {
          reportPath = await reports.save(output, result.reportText, snapshot.roots, {
            replace: true,
            current,
          });
        } catch (error) {
          reportError = error.message;
        }
      if (!current()) return;
      pending = snapshot.roots.map((r) => r.path);
      last = {
        paths: pending,
        roots: snapshot.roots,
        sources,
        revision: ++seq,
        reportPath,
        reportText: result.reportText,
      };
      remember(pending, snapshot.roots, post);
      post('ready', {
        ...snapshot,
        revision: seq,
        recents,
        reportPath,
        reportError,
        reportSummary: result.reportSummary,
        hasReport: !!result.reportText,
      });
    } catch (error) {
      if (current()) post('failed', { message: error.message, folder: paths.join('\n'), preview });
    } finally {
      if (current()) active = null;
    }
  }
  function reportFor(revision) {
    return last && last.revision === revision ? last : null;
  }
  async function dispatch(command, arg, post) {
    try {
      switch (command) {
        case 'version':
          return version;
        case 'init':
          post('recents', recents);
          if (manifest && !last) return open(readManifest(manifest), true, post);
          return open(last?.paths || (initial.length ? initial : saved), true, post);
        case 'loadWorkspace':
          return open(readManifest(arg), true, post);
        case 'saveWorkspace':
          if (active || !pending.length) return;
          saveManifest(arg, pending, last?.paths || []);
          post('notice', messages.manifestSaved + ' ' + arg);
          return;
        case 'exportReport': {
          const current = reportFor(arg.revision);
          if (!current?.reportText || active) return;
          const output = await reports.save(
            arg.file,
            current.reportText,
            current.roots.concat(pending.map((path) => ({ path }))),
            { current: () => last === current },
          );
          if (output) post('notice', messages.reportSaved + ' ' + output);
          return;
        }
        case 'pick':
          return open([...pending, ...arg], true, post);
        case 'recent':
          if (Number.isInteger(arg) && recents[arg]) return open([...pending, recents[arg]], true, post);
          return;
        case 'preview':
          return open(pending, true, post);
        case 'remove':
          if (active || !Number.isInteger(arg) || !pending[arg]) return;
          if (pending.length === 1) {
            pending = [];
            post('preview', { roots: [] });
            return;
          }
          return open(
            pending.filter((_, i) => i !== arg),
            true,
            post,
          );
        case 'discard':
          if (!active) pending = last?.paths || [];
          return;
        case 'scan':
          return open(pending, false, post);
        case 'rescan':
          if (last) return open(last.paths, false, post);
          return;
        case 'cancel':
          if (cancel()) post('cancelled');
          return;
        case 'source': {
          const s = reportFor(arg?.revision);
          return s && typeof arg.file === 'string' && Object.hasOwn(s.sources, arg.file)
            ? s.sources[arg.file]
            : null;
        }
        default:
          throw new Error(messages.unknownAction);
      }
    } catch (error) {
      const message = error.code === 'EEXIST' ? messages.duplicateOutput : error.message;
      if (command === 'exportReport') post('notice', messages.saveFailure + ' ' + message);
      else post('failed', { folder: typeof arg === 'string' ? arg : manifest || '', message, preview: true });
    }
  }
  return {
    dispatch,
    reportFor,
    cancel,
    get busy() {
      return !!active;
    },
    dispose() {
      cancel();
      last = null;
    },
  };
}
module.exports = { createSession, launchOptions, defaultData: reports.defaultData };

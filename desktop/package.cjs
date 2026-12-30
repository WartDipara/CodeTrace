'use strict';
const messages = require('../host/en.json');
const fs = require('node:fs'),
  path = require('node:path'),
  cp = require('node:child_process');
const { NtExecutable, NtExecutableResource, Data, Resource } = require('resedit');
const home = path.resolve(__dirname, '..');
const { version, productName, dependencies } = require('../package.json');
const engine = require('../engine/package.json');
if (engine.version !== version || engine.productName !== productName)
  throw new Error(messages.versionMismatch);
const { grammars } = require('../engine/languages.cjs');
const filename = productName + '.exe';
const out = path.join(home, 'dist', productName + ' ' + version);
const src = path.dirname(require('electron'));
const go = cp.execFileSync('go', ['env', 'GOROOT'], { encoding: 'utf8' }).trim();
const helper = require('../engine/build-go.cjs').build();
function windows() {
  fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(src)) {
    if (['electron.exe', 'resources'].includes(f)) continue;
    fs.cpSync(path.join(src, f), path.join(out, f), { recursive: true });
  }
  const exe = NtExecutable.from(fs.readFileSync(require('electron')));
  const res = NtExecutableResource.from(exe);
  const icons = Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'icon.ico'))).icons.map(
    (x) => x.data,
  );
  for (const g of Resource.IconGroupEntry.fromEntries(res.entries))
    Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, icons);
  const [v] = Resource.VersionInfo.fromEntries(res.entries);
  const parts = version.split('.').map(Number);
  v.setFileVersion(...parts, 0, 1033);
  v.setProductVersion(...parts, 0, 1033);
  v.setStringValues(
    { lang: 1033, codepage: 1200 },
    {
      CompanyName: productName,
      FileDescription: productName,
      OriginalFilename: filename,
      InternalName: productName,
      ProductName: productName,
    },
  );
  v.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(path.join(out, filename), Buffer.from(exe.generate()));
  copyRuntime(path.join(out, 'resources', 'app'));
  fs.copyFileSync(path.join(__dirname, 'web.cmd'), path.join(out, 'CodeTrace Web.cmd'));
  fs.copyFileSync(path.join(home, 'README.md'), path.join(out, 'README.md'));
  console.log(path.join(out, filename));
}

// The Web companion and Electron window use the exact same Vite output.
function copyRuntime(dest) {
  const runtime = [
    'package.json',
    'desktop/main.cjs',
    'desktop/preload.cjs',
    'desktop/icon.png',
    'build/ui',
    'host/session.cjs',
    'web/server.cjs',
    'engine/' + helper,
    'engine/package.json',
    'engine/relations.json',
    'engine/references.mjs',
    'engine/en.json',
    'host/en.json',
    ...fs
      .readdirSync(path.join(home, 'engine'))
      .filter((f) => f.endsWith('.cjs') && f !== 'build-go.cjs')
      .map((f) => 'engine/' + f),
    'node_modules/jsonc-parser/lib/umd',
    'node_modules/typescript/lib/typescript.js',
    'node_modules/web-tree-sitter/tree-sitter.cjs',
    'node_modules/web-tree-sitter/tree-sitter.wasm',
    ...Object.values(grammars).map(
      (g) => 'node_modules/@repomix/tree-sitter-wasms/out/tree-sitter-' + g + '.wasm',
    ),
  ];
  const tsLib = 'node_modules/typescript/lib/';
  for (const f of fs.readdirSync(path.join(home, tsLib))) if (f.endsWith('.d.ts')) runtime.push(tsLib + f);
  for (const dep of [...Object.keys(dependencies), ...Object.keys(engine.dependencies), 'scheduler']) {
    const dir = 'node_modules/' + dep + '/';
    for (const f of fs.readdirSync(path.join(home, dir))) {
      if (/^(package\.json|license(\..+)?|ThirdPartyNoticeText\.txt)$/i.test(f)) runtime.push(dir + f);
    }
  }
  for (const file of runtime) {
    fs.cpSync(path.join(home, file), path.join(dest, file), { recursive: true });
  }
  fs.copyFileSync(path.join(go, 'LICENSE'), path.join(dest, 'LICENSE-Go.txt'));
}
async function nativePackage() {
  const { packager } = await import('@electron/packager');
  const builds = await packager({
    dir: home,
    out: path.join(home, 'dist', version),
    name: productName,
    platform: process.platform,
    arch: process.arch,
    electronVersion: require('electron/package.json').version,
    asar: false,
    prune: false,
    ignore: (file) => !!file && file !== '/package.json',
    afterCopy: [async ({ buildPath }) => copyRuntime(buildPath)],
  });
  console.log(builds.join('\n'));
}
if (process.platform === 'win32') windows();
else
  nativePackage().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });

'use strict';
const path = require('node:path');
const messages = require('./en.json');

const { test } = require('node:test'),
  assert = require('node:assert/strict');
const { workspace, preview } = require('../engine/workspace.cjs');
const { create, cases } = require('./polyglot.cjs');
const { Model } = require('../ui/model.js');
const { fixture } = require('./scratch.cjs');
const token = (g, s) => g.sources[s.file].split(/\r?\n/)[s.at - 1].slice(s.col, s.col + s.len);
test('Mixed project has nine searchable languages and exact definition / call spans', async () => {
  const root = create(),
    p = preview([root]).roots[0];
  assert.equal(p.kind, 'folder');
  assert.equal(p.languages.c, 3);
  const g = await workspace([root]),
    m = new Model(g);
  assert.deepEqual(g.stats.languages, p.languages);
  assert.equal(Object.keys(g.stats.languages).length, cases.length);
  for (const [lang, caller, callee, dest, alias] of cases) {
    const n = m.nodes.get(m.search(caller)[0]);
    assert.ok(n, caller);
    assert.equal(n.lang, lang);
    assert.equal(token(g, n), caller);
    const calls = g.edges.filter((e) => e.a === n.id && e.k === 'call');
    assert.equal(calls.length, 1, caller);
    const e = calls[0],
      target = m.nodes.get(e.b);
    assert.equal(target.lang, lang);
    assert.equal(target.file, 'polyglot/' + dest);
    assert.equal(target.name, callee);
    assert.equal(token(g, target), callee);
    assert.equal(token(g, e.site), alias || callee);
    assert.ok(m.evidence(target.id).some((row) => row.kind === 'call' && row.site.file === n.file));
    assert.equal(!!e.possible, !['go', 'typescript', 'javascript'].includes(lang));
  }
  assert.ok(g.edges.some((e) => e.k === 'extends' && m.nodes.get(e.b).name === 'IRun'));
  assert.ok(g.edges.some((e) => e.a === e.b && m.nodes.get(e.a).name === 'count'));
  assert.equal(g.stats.unresolved, 1);
  assert.equal((await workspace([root])).hash, g.hash);
});
test('Overloads and unknown receivers do not silently acquire a target', async () => {
  const dir = fixture({
    'Over.cs': 'class A { void Run(int i){} void Run(string s){} void Start(){ Run(1); } }',
    'a.py': 'def run(): pass\ndef caller():\n    external.run()\n',
    'n.lua': 'local function run() end\nlocal function caller() external.run() end',
    'Other.java': 'class Other { static int run(){return 1;} }',
    'Main.java': 'class Main { int start(){return Unknown.run();} }',
  });
  const g = await workspace([dir]);
  assert.ok(g.issues.some((i) => i.message.includes(messages.ambiguous)));
  assert.equal(g.edges.filter((e) => e.k === 'call').length, 0);
  assert.equal(g.stats.unresolved, 4);
});
test('Recursion, Go type nodes, duplicate Go method names and incomplete inputs', async () => {
  const dir = fixture({
    'ok.py': 'class Node:\n    def walk(self, n):\n        return self.walk(n-1) if n else 0\n',
    'bad.py': 'def broken(:\n',
    'bad.go': 'package p\nfunc broken(',
    'ok.go':
      'package p\ntype I interface { Walk() }\ntype A struct{}; type B struct{}\nfunc (a A) Walk(){a.Walk()}; func (b B) Walk(){}\n',
    'obj.lua': 'local M = {}\nfunction M:next(n) if n>0 then self:next(n-1) end end\nreturn M',
  });
  const g = await workspace([dir]);
  assert.equal(g.issues.filter((i) => /bad\.(go|py)$/.test(i.file)).length, 2);
  assert.equal(g.nodes.filter((n) => n.name === 'Walk').length, 2);
  assert.equal(g.nodes.find((n) => n.name === 'I').kind, 'interface');
  assert.equal(g.nodes.find((n) => n.name === 'A').kind, 'struct');
  const loops = g.edges.filter((e) => e.k === 'call' && e.a === e.b);
  assert.deepEqual(loops.map((e) => token(g, e.site)).sort(), ['Walk', 'next', 'walk']);
});

test('Scoped Python imports, shadowing, CommonJS, JSX/TSX and ordinary assets directories', async () => {
  const dir = fixture({
    'project/one.py': 'def work(): return 1',
    'project/two.py': 'def work(): return 2',
    'project/start.py':
      'def first():\n    from one import work\n    return work()\ndef second():\n    from two import work\n    return work()\ndef callback(work): return work()',
    'package.json': '{"name":"demo"}',
    'assets/icon.txt': 'demo',
    'local/util.cjs': 'function callMe(){return 1}; module.exports={callMe};',
    'local/main.cjs': 'const util=require("./util.cjs");function run(){return util.callMe()}',
    'views/page.tsx': 'export const Page=()=> <span>page</span>',
    'views/view.jsx': 'export function View(){return <span>view</span>}',
  });
  const g = await workspace([dir]),
    m = new Model(g);
  assert.equal(g.roots[0].kind, 'folder');
  const calls = g.edges.filter((e) => e.k === 'call');
  const files = Object.fromEntries(
    calls.map((e) => [m.nodes.get(e.a).name, path.basename(m.nodes.get(e.b).file)]),
  );
  assert.deepEqual(files, { first: 'one.py', second: 'two.py', run: 'util.cjs' });
  assert.ok(g.edges.some((e) => e.k === 'import' && e.site.file.endsWith('main.cjs')));
  assert.ok(['Page', 'View'].every((name) => g.nodes.some((n) => n.name === name && n.kind === 'function')));
  const project = g.nodes.find((n) => n.name === 'project');
  assert.equal(project.owner, g.rootId);
  assert.equal(g.nodes.find((n) => n.name === 'one.py').owner, project.id);
});
test('Go imports resolve within the local module and UTF-16 offsets survive Unicode', async () => {
  const dir = fixture({
    'server/go.mod': 'module example.test/tools\n',
    'server/api/math.go': 'package api\nfunc Sum()int {return 1}',
    'server/run.go': messages.goUnicode,
  });
  const g = await workspace([dir]),
    m = new Model(g);
  const e = g.edges.find((e) => e.k === 'call');
  assert.equal(m.nodes.get(e.b).name, 'Sum');
  assert.equal(token(g, e.site), 'Sum');
  const imp = g.edges.find((e) => e.k === 'import');
  assert.equal(m.nodes.get(imp.b).name, 'api');
  assert.equal(token(g, imp.site), '"example.test/tools/api"');
});

test('Overloads resolve to executable declarations and accessor reads and writes remain distinct', async () => {
  const g = await workspace([
    fixture({
      'box.ts': `class Box {
  get value() { return 1 }
  set value(x: number) {}
  send(x: number): void;
  send(x: string): void;
  send(x: string|number) { finish() }
  constructor(x: number);
  constructor(x: string);
  constructor(x: number|string) {}
}
function finish() {}
function entry() {
  const box = new Box(1);
  box.send(1);
  const read = box.value;
  box.value = 2;
  box.value += 3;
  ++box.value;
  box.value--;
}`,
    }),
  ]);
  const m = new Model(g);
  const calls = g.edges
    .filter((e) => e.k === 'call')
    .map((e) => [m.nodes.get(e.a).name, m.nodes.get(e.b).name, m.nodes.get(e.b).line]);
  assert.deepEqual(calls, [
    ['send', 'finish', 11],
    ['entry', 'constructor', 9],
    ['entry', 'send', 6],
  ]);
  const accesses = g.edges.filter((e) => e.k === 'access').map((e) => [e.site.at, m.nodes.get(e.b).name]);
  assert.deepEqual(accesses, [
    [15, 'get value'],
    [16, 'set value'],
    ...[17, 18, 19].flatMap((line) => [
      [line, 'get value'],
      [line, 'set value'],
    ]),
  ]);
  assert.equal(g.stats.unresolved, 0);
});

test('Compiler exclusions preserve explicit files, imports and source text without duplicate declarations', async () => {
  const dir = fixture({
    'tsconfig.json': JSON.stringify({ exclude: ['generated/**/*'], files: ['generated/explicit.ts'] }),
    'generated/explicit.ts': 'export function listed() {}',
    'generated/unused.ts': 'function ghost() {}',
    'generated/imported.ts': 'export function helper() {}',
    'main.ts': "import {helper} from './generated/imported'; export function start(){ helper() }",
  });
  const g = await workspace([dir]),
    m = new Model(g);
  assert.ok(g.nodes.some((n) => n.name === 'listed'));
  assert.ok(g.edges.some((e) => e.k === 'call' && m.nodes.get(e.b).name === 'helper'));
  assert.ok(!g.nodes.some((n) => n.name === 'ghost'));
  const excluded = g.nodes.find((n) => n.name === 'unused.ts');
  assert.equal(g.sources[excluded.file], 'function ghost() {}');
  const data = require('../engine').reports.report(g);
  assert.equal(data.files.find((f) => f.path === excluded.file).status, 'excluded');
});

test('Malformed TypeScript configuration produces diagnostics without dropping valid functions', async () => {
  for (const config of ['{"exclude":[null,5]}', '{"compilerOptions":']) {
    const g = await workspace([fixture({ 'tsconfig.json': config, 'app.ts': 'function local() {}' })]);
    assert.ok(g.issues.some((i) => i.file.endsWith('tsconfig.json')));
    assert.ok(g.nodes.some((n) => n.name === 'local'));
  }
});

test('A Go interface call is unresolved and never bound to a same-named method or builtin', async () => {
  const g = await workspace([
    fixture({
      'main.go': `package main
type Reader interface { Read() int }
type Local struct{}
func (Local) Read() int { return 1 }
func run(r Reader) int { return int(r.Read()) + len("x") }`,
    }),
  ]);
  assert.equal(g.stats.unresolved, 1);
  assert.equal(g.edges.filter((e) => e.k === 'call').length, 0);
});

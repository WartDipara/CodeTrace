'use strict';
const path = require('node:path');
const grammars = { c: 'c', cpp: 'cpp', csharp: 'c_sharp', java: 'java', lua: 'lua', python: 'python' };
const extensions = {
  c: ['.c', '.h'],
  cpp: [
    '.cc',
    '.cpp',
    '.cxx',
    '.c++',
    '.hh',
    '.hpp',
    '.hxx',
    '.h++',
    '.inl',
    '.ipp',
    '.tpp',
    '.ixx',
    '.cppm',
    '.cuh',
    '.cu',
  ],
  csharp: ['.cs', '.csx'],
  lua: ['.lua'],
  java: ['.java'],
  python: ['.py', '.pyw', '.pyi'],
  typescript: ['.ts', '.tsx', '.cts', '.mts'],
  javascript: ['.js', '.jsx', '.mjs', '.cjs'],
  go: ['.go'],
};
const names = {
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  java: 'Java',
  lua: 'Lua',
  python: 'Python',
  go: 'Go',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
};
const extMap = new Map(Object.entries(extensions).flatMap(([k, exts]) => exts.map((ext) => [ext, k])));
function language(f, cpp = false) {
  const ext = path.extname(f);
  if (ext === '.C' || ext === '.H' || (cpp && ext === '.h')) return 'cpp';
  return extMap.get(ext.toLowerCase());
}
const tsFamily = (lang) => lang === 'typescript' || lang === 'javascript';
function scanLanguages(entries) {
  const included = entries.filter((x) => !x.dir && !x.skip);
  const cppDirs = new Set(),
    cDirs = new Set(),
    cUnits = new Set();
  for (const e of included) {
    const lang = language(e.path),
      dir = path.posix.dirname(e.path);
    if (lang === 'cpp') cppDirs.add(dir);
    if (lang === 'c' && e.path.toLowerCase().endsWith('.c')) {
      cDirs.add(dir);
      cUnits.add(e.path.slice(0, -2));
    }
  }
  const counts = {};
  for (const e of included) {
    const dir = path.posix.dirname(e.path);
    const cpp = cppDirs.size > 0 && !cUnits.has(e.path.slice(0, -2)) && (cppDirs.has(dir) || !cDirs.has(dir));
    const lang = language(e.path, cpp);
    if (!lang) continue;
    e.lang = lang;
    counts[lang] = (counts[lang] || 0) + 1;
  }
  return counts;
}
module.exports = { language, tsFamily, names, scanLanguages, grammars };

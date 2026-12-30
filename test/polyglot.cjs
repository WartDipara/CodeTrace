'use strict';
const messages = require('./en.json');
const fs = require('node:fs'),
  path = require('node:path');
const folder = path.join(require('./scratch.cjs').scratch, 'polyglot');
const sample = {
  'native/calc.h': 'int sum(int a, int b);\n',
  'native/calc.c': '#include "calc.h"\nint sum(int a, int b) { return a + b; }\n',
  'native/main.c': '#include "calc.h"\nint fromC(void) { return sum(1, 2); }\n',
  'cpp/math.hpp': 'namespace Values { struct Counter { int count(int n); }; }\n',
  'cpp/math.cpp':
    '#include "math.hpp"\nnamespace Values { int Counter::count(int n) { return n < 1 ? 0 : count(n-1); } }\n',
  'cpp/start.cc': '#include "math.hpp"\nint fromCpp() { Values::Counter c; return c.count(2); }\n',
  'dotnet/Math.cs': 'namespace Kit;\npublic class Calc { public static int Sum(int a,int b) => a+b; }\n',
  'dotnet/App.cs':
    'using Kit;\nnamespace App { public interface IRun { int FromCSharp(); }\npublic class Runner : IRun { public int FromCSharp() { return Calc.Sum(1, 2); } } }\n',
  'lua/calc.lua': 'local M = {}\nfunction M.sum(a, b) return a+b end\nreturn M\n',
  'lua/main.lua':
    'local calc = require("calc")\nlocal function fromLua() return calc.sum(1,2) end\nreturn fromLua\n',
  'go/calc.go': 'package calc\nfunc Sum(a,b int) int { return a+b }\n',
  'go/main.go': 'package calc\nfunc FromGo() int { return Sum(1,2) }\n',
  'ts/math.ts': 'export function sum(a:number,b:number) { return a+b; }\n',
  'ts/start.ts': 'import {sum as add} from "./math";\nexport function fromTS() { return add(1,2); }\n',
  'js/math.js': 'export function sum(a,b) { return a+b; }\n',
  'js/start.js': 'import {sum} from "./math.js";\nexport function fromJS() { return sum(1,2); }\n',
  'python/mathlib.py': 'def sum(a, b):\n    return a+b\n',
  'python/app.py': messages.pythonUnicode + '\n',
  'python/other.py': 'def sum(a, b):\n    raise RuntimeError("do not run")\n',
  'java/tools/Calc.java':
    'package tools;\npublic class Calc { public static int sum(int x,int y) { return x+y; } }\n',
  'java/app/App.java':
    'package app;\nimport tools.Calc;\npublic class App { public int fromJava() { return Calc.sum(1,2); } }\n',
};
const cases = [
  ['c', 'fromC', 'sum', 'native/calc.c'],
  ['cpp', 'fromCpp', 'count', 'cpp/math.cpp'],
  ['csharp', 'FromCSharp', 'Sum', 'dotnet/Math.cs'],
  ['lua', 'fromLua', 'sum', 'lua/calc.lua'],
  ['go', 'FromGo', 'Sum', 'go/calc.go'],
  ['typescript', 'fromTS', 'sum', 'ts/math.ts', 'add'],
  ['javascript', 'fromJS', 'sum', 'js/math.js'],
  ['python', 'fromPython', 'sum', 'python/mathlib.py', 'add'],
  ['java', 'fromJava', 'sum', 'java/tools/Calc.java'],
];
function create() {
  for (const [name, text] of Object.entries(sample)) {
    const f = path.join(folder, name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  return folder;
}
module.exports = { cases, create, folder };

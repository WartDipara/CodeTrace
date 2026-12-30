import messages from './en.json' with { type: 'json' };
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript.js';
import 'prismjs/components/prism-json.js';
import 'prismjs/components/prism-go.js';
import 'prismjs/components/prism-c.js';
import 'prismjs/components/prism-cpp.js';
import 'prismjs/components/prism-csharp.js';
import 'prismjs/components/prism-python.js';
import 'prismjs/components/prism-lua.js';
import 'prismjs/components/prism-java.js';
import 'prismjs/components/prism-jsx.js';
import 'prismjs/components/prism-tsx.js';
import { executable } from './model.js';
import { el, $ } from './dom.js';

function tokenize(text, file, fileLanguages) {
  const key = /\.[tj]sx$/.test(file) ? file.slice(-3) : fileLanguages.get(file);
  const lang = Prism.languages[key] || Prism.languages.json;
  const rows = [[]];
  function flatten(value, cls = '') {
    if (typeof value === 'string') {
      const parts = value.split(/\r?\n/);
      parts.forEach((part, i) => {
        if (i) rows.push([]);
        if (part) rows[rows.length - 1].push({ text: part, cls });
      });
    } else if (Array.isArray(value)) for (const token of value) flatten(token, cls);
    else flatten(value.content, 'token ' + value.type);
  }
  try {
    flatten(text.length < 400000 ? Prism.tokenize(text, lang) : text);
  } catch {
    return text.split(/\r?\n/).map((text) => [{ text, cls: '' }]);
  }
  return rows;
}
export function renderText(file, text, { node, selected, fileLanguages, locationMap, evidence, currentRow }) {
  const tokens = tokenize(text, file, fileLanguages),
    n = node(selected),
    byLine = new Map();
  for (const i of locationMap.get(file) || []) {
    const { site: s } = evidence[i],
      ln = s.at || s.line;
    if (!byLine.has(ln)) byLine.set(ln, []);
    if (s.len) byLine.get(ln).push([s.col, s.col + s.len]);
  }
  const lines = el('div', 'lines');
  const body =
    n.file === file &&
    (executable.has(n.kind) ||
      ['component', 'node', 'class', 'struct', 'field', 'type', 'enum', 'interface', 'signature'].includes(
        n.kind,
      ));
  const ranges = Array.from({ length: tokens.length + 2 }, () => 0);
  for (const i of locationMap.get(file) || []) {
    const row = evidence[i],
      s = row.site;
    if (
      row.kind === 'related' &&
      s.end > s.line &&
      ['method', 'function', 'callback', 'interface', 'enum'].includes(node(row.other)?.kind)
    ) {
      ranges[s.line]++;
      ranges[s.end + 1]--;
    }
  }
  for (let j = 1; j < ranges.length; j++) ranges[j] += ranges[j - 1];
  // Keep a bounded window for very large saved tables. Recenter when jumping outside the window.
  const line = evidence[currentRow]?.site?.at || evidence[currentRow]?.site?.line || 1;
  const start = tokens.length > 5000 ? Math.max(0, line - 1500) : 0,
    end = tokens.length > 5000 ? Math.min(tokens.length, line + 1500) : tokens.length;
  if (start) lines.append(el('div', 'empty', messages.foldedBefore + ' (' + start + ')'));
  for (let i = start; i < end; i++) {
    const no = i + 1,
      marks = byLine.get(no) || [];
    const ln = el(
      'div',
      'ln' +
        ((body && no >= n.line && no <= n.end) || ranges[no] ? ' body' : '') +
        (byLine.has(no) ? ' ref' : ''),
    );
    ln.id = 'L' + no;
    const code = el('span', 'code');
    let offset = 0;
    for (const chunk of tokens[i]) {
      const next = offset + chunk.text.length;
      const bounds = [offset, ...marks.flat().filter((v) => v > offset && v < next), next].sort(
        (a, b) => a - b,
      );
      for (let j = 0; j < bounds.length - 1; j++) {
        const at = bounds[j];
        if (at === bounds[j + 1]) continue;
        const hit = marks.some(([a, b]) => at >= a && at < b);
        const part = chunk.text.slice(at - offset, bounds[j + 1] - offset);
        if (hit) {
          const mark = el('mark', '', part);
          mark.dataset.offset = at;
          code.append(mark);
        } else code.append(chunk.cls ? el('span', chunk.cls, part) : document.createTextNode(part));
      }
      offset = next;
    }
    ln.append(el('span', 'lineNo', String(no)), code);
    lines.append(ln);
  }
  if (end < tokens.length)
    lines.append(el('div', 'empty', messages.foldedAfter + ' (' + (tokens.length - end) + ')'));
  $('source').replaceChildren(lines);
}

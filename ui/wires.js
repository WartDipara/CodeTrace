import messages from './en.json' with { type: 'json' };
import * as Routes from './routes.js';
import { labels } from './model.js';
import { $ } from './dom.js';

function shape(tag, attrs, text) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return e;
}
export function paintWires(links, area, node, measureWidth) {
  const frag = document.createDocumentFragment(),
    notes = document.createDocumentFragment(),
    placed = [];
  const paths = Routes.route(links, area.groups),
    segments = [];
  for (const { points } of paths)
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1],
        [u, v] = points[i];
      if (x === u) segments.push([x, Math.min(y, v), Math.max(y, v)]);
      area.w = Math.max(area.w, Math.abs(x) * 2 + 10, Math.abs(u) * 2 + 10);
      area.h = Math.max(area.h, Math.abs(y) * 2 + 10, Math.abs(v) * 2 + 10);
    }
  for (const { link, d, arrow, points } of paths) {
    const p = link;
    const tone = p.loop ? '#fa89a6' : p.possible ? '#edb269' : p.k === 'contains' ? '#619bce' : '#75ace8';
    const group = shape('g', {
      class: 'wire',
      'data-from': p.a.id,
      'data-to': p.b.id,
      fill: 'none',
      stroke: tone,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'stroke-width': 1.8,
    });
    const path = shape('path', { d, 'stroke-dasharray': p.loop ? '2 5' : p.possible ? '6 5' : 'none' });
    const txt = p.note || labels[p.k] + (p.count > 1 ? ' \u00d7' + p.count : '');
    const description = [p.a.title || node(p.a.id)?.name, txt, p.b.title || node(p.b.id)?.name].join(
      ' \u2192 ',
    );
    group.append(
      shape(
        'title',
        {},
        description +
          (p.kinds?.size > 1 ? '\n' + [...p.kinds].map((k) => labels[k]).join(', ') : '') +
          (p.possible ? ' ' + messages.candidateSuffix : ''),
      ),
      path,
      shape('path', { d: arrow, 'stroke-width': 2 }),
    );
    p.wire = group;
    frag.append(group);
    if (p.k === 'contains' || p.extra || p.a.compact || p.b.compact) continue;
    // Place a label only on a free segment, away from junctions and adjacent cards.
    const w = measureWidth(txt) + 6;
    const options = [];
    for (let j = 1; j < points.length; j++) {
      const [x, y] = points[j - 1],
        [u, v] = points[j];
      if (y !== v) continue;
      const a = Math.min(x, u) + 13,
        b = Math.max(x, u) - 13;
      if (b - a >= w) options.push({ x: (a + b) / 2, y, length: b - a });
    }
    for (const o of options.sort((a, b) => b.length - a.length)) {
      const { x, y } = o;
      if (placed.some((t) => Math.abs(t.x - x) < (t.w + w) / 2 + 5 && Math.abs(t.y - y) < 23)) continue;
      if (segments.some(([u, low, high]) => Math.abs(u - x) < w / 2 + 4 && low < y + 12 && high > y - 12))
        continue;
      placed.push({ x, y, w });
      const badge = shape('g', { class: 'wire-note' });
      badge.append(
        shape('rect', { x: x - w / 2, y: y - 10, width: w, height: 20, rx: 4, fill: '#10151f' }),
        shape('text', { x, y: y + 4, 'text-anchor': 'middle', fill: tone, 'font-size': 11 }, txt),
      );
      notes.append(badge);
      p.badge = badge;
      break;
    }
  }
  $('wires').replaceChildren(frag, notes);
}

import { formatCount } from './text.js';
import messages from './en.json' with { type: 'json' };
import { signature, kinds, labels } from './model.js';
import * as Atlas from './atlas.js';
import { icon } from './Icon';
import { languages as languageNames } from './contracts';
import { $, el, style, position } from './dom.js';

// Shares the local viewport and inspector. The graph uses the same snapshot,
// while its selection, drill-down trail and zoom are independent of local depth.
export function createOverview(ctx) {
  const { node, measureWidth, inspect, wires, fit, closeOverview, newGraph, openOverview, signal } = ctx;
  function overviewControls(on) {
    $('workspace').classList.toggle('overview', on);
    $('overview').setAttribute('aria-pressed', String(on));
    $('overview').title = on ? messages.returnLocal : messages.toggleOverview;
    $('atlasTabs').hidden = !on;
    $('scope').disabled = on;
    if (!on) {
      $('atlasUp').hidden = $('atlasHome').hidden = true;
      $('hint').lastElementChild.textContent = messages.canvasHint;
    }
  }
  function upOverview(home = false) {
    const { overview } = ctx;
    if (!overview) return;
    if (!overview.trail.length) {
      closeOverview();
      return;
    }
    if (home) overview.trail.length = 0;
    else overview.trail.pop();
    drawOverview();
  }
  function relatedOverview(p, id) {
    const { overview, tree } = ctx;
    if (!overview) return;
    overview.highlight = p ? { order: p.order, id } : null;
    const visible = new Set(p ? [p] : []);
    const matches = (e) => e.a === p || e.b === p;
    for (const link of tree.links) {
      const relevant = !p || (matches(link) && (id === p.id || !link.ends || link.ends.has(id)));
      if (relevant) {
        visible.add(link.a);
        visible.add(link.b);
      }
      link.wire.classList.toggle('muted', !relevant);
      link.badge?.classList.toggle('muted', !relevant);
    }
    for (const box of tree.items) {
      box.card.classList.toggle('active', box === p);
      box.card.classList.toggle('faint', !!p && !visible.has(box));
      for (const row of box.card.querySelectorAll('.symbol-row'))
        row.classList.toggle('chosen', row.dataset.id === id);
    }
  }
  function drawOverview() {
    const { overview, model } = ctx;
    const { idx, kind, trail, opened } = overview;
    const level = trail.at(-1),
      deps = kind !== 'hierarchy';
    $('atlasUp').hidden = $('atlasHome').hidden = !level;
    $('dependencies').disabled = $('methodGraph').disabled = !idx.files.length;
    for (const tab of ['dependencies', 'methodGraph', 'hierarchy'])
      $(tab).classList.toggle('active', tab === kind);
    const view = deps
      ? Atlas.dependencies(idx, level?.files || idx.files, opened, kind === 'methodGraph')
      : Atlas.hierarchy(idx, level?.id || idx.root, (s) => measureWidth(s, true), level?.subset);
    ctx.tree = view;
    overview.highlight = null;
    const frag = document.createDocumentFragment();
    function wireEvents(element, p, id, drill = false) {
      element.tabIndex = 0;
      element.setAttribute('role', 'button');
      element.dataset.id = id;
      const select = () => {
        relatedOverview(p, id);
      };
      const open = () => {
        if (drill) {
          if (p !== view.items[0] || deps)
            trail.push({ id: p.id, title: p.title, files: p.files, subset: p.subset });
          drawOverview();
        } else {
          inspect(id);
          relatedOverview(p, id);
        }
      };
      element.onclick = (e) => {
        e.stopPropagation();
        select();
      };
      element.ondblclick = (e) => {
        e.stopPropagation();
        open();
      };
      element.oncontextmenu = (e) => {
        e.stopPropagation();
        e.preventDefault();
        newGraph(id);
      };
      element.onkeydown = (e) => {
        if (e.target !== element) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          open();
        }
        if (e.key === ' ') {
          e.preventDefault();
          select();
        }
      };
      element.title = [
        node(id).file || node(id).name,
        signature(node(id)),
        drill ? messages.drillHint : messages.inspectHint,
      ].join('\n');
    }
    for (const p of view.items) {
      const n = node(p.id),
        [symbol, color] = style[n.kind];
      const tile = el(
        'div',
        'atlas-card ' + (deps ? 'module-card' : 'hier-card') + (p.group ? ' bucket' : ''),
      );
      p.card = tile;
      tile.dataset.kind = n.kind;
      tile.style.setProperty('--tint', color);
      const drill = deps ? p.group : p !== view.items[0] && (!!p.children.length || !!p.folded);
      wireEvents(tile, p, p.id, drill);
      position(tile, p);
      const title = el('div', 'atlas-title');
      title.append(icon(symbol), el('span', 'ell', p.title));
      if (deps) {
        title.append(
          el('span', 'atlas-lang', p.group ? messages.folder : languageNames[n.lang] || kinds[n.kind]),
        );
        const path = p.group ? n.file || n.name : n.file.slice(0, -n.name.length - 1);
        const pathLine = el('div', 'atlas-path ell', path);
        pathLine.title = path;
        tile.append(title, pathLine);
        if (p.group) {
          const info = el('div', 'atlas-group');
          info.append(
            el('b', '', formatCount(p.files.length, messages.fileCount)),
            el('span', '', formatCount(p.internal, messages.internalRelations)),
            icon('chevrons-right'),
          );
          tile.append(info);
          tile.title +=
            ' \n' +
            p.files
              .slice(0, 12)
              .map((id) => node(id).name)
              .join('\n') +
            (p.files.length > 12 ? '\n\u2026' : '');
        } else {
          for (const id of p.shown) {
            const m = node(id),
              [ico, tint] = style[m.kind];
            const row = el('div', 'symbol-row');
            row.style.setProperty('--tint', tint);
            wireEvents(row, p, id);
            row.append(icon(ico), el('span', 'ell', signature(m)), el('small', '', kinds[m.kind]));
            tile.append(row);
          }
          if (p.more) {
            const show = el(
              'button',
              'atlas-more',
              messages.expandRemaining + ' (' + (p.all.length - p.shown.length) + ')',
            );
            show.onclick = (e) => {
              e.stopPropagation();
              opened.add(p.id);
              drawOverview();
            };
            show.ondblclick = (e) => e.stopPropagation();
            tile.append(show);
          }
        }
      } else {
        if (n.skip) tile.classList.add('skip');
        if (p.subset) tile.title = p.title + ' - ' + messages.groupHint;
        if (p.folded) title.append(el('span', 'atlas-lang', '+' + p.folded));
        tile.append(title);
      }
      frag.append(tile);
    }
    $('cards').replaceChildren(frag);
    $('frames').replaceChildren();
    const pins = new Set();
    for (const e of view.links) {
      if (deps) {
        e.note =
          (e.kinds.size > 1 ? messages.related : labels[e.k]) + (e.count > 1 ? ' \u00d7' + e.count : '');
        e.extra = view.links.length > 26;
        for (const end of ['a', 'b']) {
          const p = e[end],
            side = (end === 'a' ? e.b : e.a).x < p.x ? 'left' : 'right';
          const top = p.h / 2 + (end === 'a' ? e.ay : e.by);
          const key = p.order + '/' + side + '/' + top;
          if (pins.has(key)) continue;
          pins.add(key);
          const pin = el('span', 'atlas-pin ' + side);
          pin.style.top = top + 'px';
          p.card.append(pin);
        }
      }
    }
    wires(view.links, view.area);
    $('budget').hidden = true;
    const origin = level?.title || model.data.roots.map((r) => r.title).join(' + ');
    const caption = deps
      ? formatCount(view.files, messages.fileCount) +
        ' / ' +
        formatCount(view.total, view.grouped ? messages.groupLinks : messages.fileLinks)
      : formatCount(view.total, messages.nodes) +
        (view.total > view.items.length
          ? ' / ' + view.items.length + ' ' + messages.displayed + '. ' + messages.groupDrillHint
          : '');
    $('breadcrumb').textContent = messages.overviewHeading + '  ' + origin + '    \u00b7    ' + caption;
    $('breadcrumb').title = $('breadcrumb').textContent;
    $('hint').lastElementChild.textContent = messages.overviewHint;
    fit();
  }
  function mapViewport() {
    const { tree, tx, ty, scale, selected } = ctx;
    const canvas = $('minimap'),
      w = $('viewport').clientWidth,
      h = $('viewport').clientHeight;
    if (
      !tree?.area ||
      w < 530 ||
      h < 330 ||
      (tree.area.w * scale < w - 14 &&
        tree.area.h * scale < h - 14 &&
        Math.abs(tx - w / 2) < 25 &&
        Math.abs(ty - h / 2) < 25)
    ) {
      canvas.hidden = true;
      return;
    }
    canvas.hidden = false;
    const c = canvas.getContext('2d');
    const f = Math.min(314 / tree.area.w, 176 / tree.area.h);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, 340, 202);
    c.translate(170, 101);
    c.fillStyle = '#5082a8';
    for (const p of tree.items) {
      c.fillStyle = p.id === selected ? '#68e6d1' : '#608bae';
      c.fillRect((p.x - p.w / 2) * f, (p.y - p.h / 2) * f, Math.max(2, p.w * f), Math.max(2, p.h * f));
    }
    c.fillStyle = '#7de7d81a';
    c.strokeStyle = '#83e6d9';
    c.lineWidth = 2;
    const rect = [(-tx * f) / scale, (-ty * f) / scale, (w * f) / scale, (h * f) / scale];
    c.fillRect(...rect);
    c.strokeRect(...rect);
    canvas.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const r = canvas.getBoundingClientRect();
      const move = (ev) => {
        ctx.pan(
          w / 2 - ((((ev.clientX - r.left) * 340) / r.width - 170) * scale) / f,
          h / 2 - ((((ev.clientY - r.top) * 202) / r.height - 101) * scale) / f,
        );
      };
      canvas.setPointerCapture(e.pointerId);
      canvas.onpointermove = move;
      canvas.onlostpointercapture = () => (canvas.onpointermove = null);
      move(e);
    };
  }
  function setupOverview() {
    $('overview').onclick = openOverview;
    $('atlasUp').onclick = () => upOverview();
    $('atlasHome').onclick = () => upOverview(true);
    for (const kind of ['dependencies', 'methodGraph', 'hierarchy'])
      $(kind).onclick = () => {
        const { overview } = ctx;
        if (!overview || overview.kind === kind) return;
        overview.kind = kind;
        overview.trail = [];
        drawOverview();
      };
    $('viewport').addEventListener(
      'click',
      (e) => {
        if (ctx.overview && !e.target.closest('button,.atlas-card,#minimap')) relatedOverview(null, null);
      },
      { signal },
    );
  }
  return { overviewControls, upOverview, relatedOverview, drawOverview, mapViewport, setupOverview };
}

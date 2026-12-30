import { formatCount } from './text.js';
import messages from './en.json' with { type: 'json' };
import { Model, labels, kinds, alias, signature, executable } from './model.js';
import * as Atlas from './atlas.js';
import * as Blueprint from './layout.js';
import { createOverview } from './overview.js';
import { paintWires } from './wires.js';
import { renderText } from './source.js';
import { icon } from './Icon';
import { $, el, style, position } from './dom.js';
import { languages as languageNames } from './contracts';
import { isMac, modifier } from './transport';

// One controller per React workbench. Keep viewport and pointer updates off the React render path.
export function mountEditor({ run, onOutline, onTabs }) {
  const lifetime = new AbortController(),
    signal = lifetime.signal;
  const modified = (e) => (isMac ? e.metaKey : e.ctrlKey);
  const observer = new ResizeObserver(() => scheduleFit());
  let overview = null;
  const wires = (links, area) => paintWires(links, area, node, measureWidth);
  const { overviewControls, upOverview, relatedOverview, drawOverview, mapViewport, setupOverview } =
    createOverview({
      node: (id) => node(id),
      measureWidth,
      inspect,
      wires,
      fit,
      closeOverview,
      newGraph,
      openOverview,
      signal,
      get overview() {
        return overview;
      },
      get model() {
        return model;
      },
      get tree() {
        return tree;
      },
      set tree(value) {
        tree = value;
      },
      get tx() {
        return tx;
      },
      get ty() {
        return ty;
      },
      get scale() {
        return scale;
      },
      get selected() {
        return selected;
      },
      pan(x, y) {
        tx = x;
        ty = y;
        transform();
      },
    });
  const types = ['scene', 'prefab', 'script', 'event', 'go', 'proto', 'asset'];
  let fileNodes = new Map(),
    fileLanguages = new Map(),
    includedIds = null;
  let model,
    root,
    selected,
    tree,
    mode = 'flow',
    depth = 1,
    direction = 0,
    scale = 1,
    tx = 0,
    ty = 0;
  let back = [],
    forward = [],
    expanded = new Set(),
    changes = new Map(),
    searchLimit = 100;
  let evidence = [],
    currentRow = 0,
    sourceEpoch = 0,
    renderedFile = '',
    locationMap = new Map();
  let folderView = true,
    revision = 0,
    fitPending = false;
  let framesOn = true;
  const sizes = new Map(),
    measure = document.createElement('canvas').getContext('2d');
  function measureWidth(s, mono = false) {
    measure.font = mono ? '13px Consolas, Microsoft YaHei UI' : '600 14px Segoe UI, Microsoft YaHei UI';
    return Math.ceil(measure.measureText(s).width);
  }
  const node = (id) => model.nodes.get(id);
  const keyName = () => 'view-v1:' + model.data.root;
  const base = (f) => f?.split('/').pop() || '';
  function dialog(title, text = '') {
    $('modalTitle').textContent = title;
    $('dialogContent').textContent = text;
    if (!$('modal').open) $('modal').showModal();
    return $('dialogContent');
  }
  function remember() {
    if (!model || overview) return;
    try {
      localStorage.setItem(
        keyName(),
        JSON.stringify({
          root,
          mode,
          depth,
          direction,
          selected,
          hash: model.data.hash,
          changes: [...changes].slice(0, 600),
          inspector: !$('inspector').hidden,
        }),
      );
    } catch {}
  }

  let graphs = [],
    activeGraph = null,
    atlasPage = null,
    restoring = null;
  function camera() {
    const v = $('viewport');
    return { scale, x: (tx - v.clientWidth / 2) / scale, y: (ty - v.clientHeight / 2) / scale };
  }
  function restoreCamera(view) {
    if (!view) return;
    const v = $('viewport');
    restoring = { tree, width: v.clientWidth, height: v.clientHeight };
    scale = view.scale;
    tx = v.clientWidth / 2 + view.x * scale;
    ty = v.clientHeight / 2 + view.y * scale;
    transform();
  }
  function dock(name = 'codeDock', show = true) {
    for (const btn of $('dockTabs').querySelectorAll('[data-dock]')) {
      const selected = btn.dataset.dock === name;
      btn.setAttribute('aria-selected', String(selected));
      $(btn.dataset.dock).hidden = !selected;
    }
    if (show && $('inspector').hidden) pane(true);
  }
  function editorState() {
    return {
      camera: camera(),
      selected,
      inspector: !$('inspector').hidden,
      dock: $('dockTabs').querySelector('[aria-selected=true]').dataset.dock,
      row: currentRow,
      usage: !$('usages').hidden,
    };
  }
  function restoreEditor(data) {
    dock(data.dock, false);
    pane(data.inspector);
    if (node(data.selected)) {
      inspect(data.selected, false);
      if (data.row && data.row < evidence.length) jump(data.row);
      if (data.usage) tab(false);
    }
    restoreCamera(data.camera);
  }
  function saveGraph() {
    if (!activeGraph || overview) return;
    Object.assign(activeGraph, editorState(), {
      root,
      mode,
      depth,
      direction,
      framesOn,
      scope: $('scope').value,
      changes: new Map(changes),
      back: back.slice(),
      forward: forward.slice(),
      sizes: new Map(sizes),
    });
  }
  function resetTabs() {
    graphs = [{}];
    activeGraph = graphs[0];
    atlasPage = null;
    restoring = null;
    dock('codeDock', false);
  }

  function renderTabs() {
    if (!model || !activeGraph) return;
    onTabs(
      graphs
        .filter((p) => node(p.root))
        .map((page) => {
          const n = node(page.root);
          return {
            title: (n.file || n.name) + '\n' + signature(n),
            symbol: style[n.kind][0],
            label: alias(n) || signature(n),
            active: !overview && page === activeGraph,
            select: () => goGraph(page),
            close: () => removeGraph(page),
          };
        }),
    );
  }
  function storeAtlas() {
    if (!overview) return;
    atlasPage = {
      ...editorState(),
      kind: overview.kind,
      trail: overview.trail,
      opened: overview.opened,
      language: $('language').value,
      highlight: overview.highlight,
    };
  }
  function openOverview() {
    if (!model) return;
    if (overview) {
      closeOverview();
      return;
    }
    saveGraph();
    const idx = Atlas.index(model, includedIds);
    const page = atlasPage?.language === $('language').value ? atlasPage : null;
    overview = {
      idx,
      kind: page?.kind || (idx.files.length ? 'dependencies' : 'hierarchy'),
      trail: page?.trail || [],
      opened: page?.opened || new Set(),
    };
    $('scope').value = 'node';
    overviewControls(true);
    renderTabs();
    if (!page) pane(false);
    drawOverview();
    if (page) {
      restoreEditor(page);
      if (page.highlight) relatedOverview(tree.items[page.highlight.order], page.highlight.id);
    }
  }
  function closeOverview(restore = true) {
    if (!overview) return;
    if (restore) {
      goGraph(activeGraph);
      return;
    }
    storeAtlas();
    overview = null;
    overviewControls(false);
    $('scope').value = activeGraph?.scope || 'node';
    renderTabs();
  }
  function goGraph(page) {
    if (page === activeGraph && !overview) return;
    if (overview) closeOverview(false);
    else saveGraph();
    activeGraph = page;
    back = page.back.slice();
    forward = page.forward.slice();
    sizes.clear();
    for (const [id, dims] of page.sizes) sizes.set(id, dims);
    framesOn = page.framesOn;
    $('fileFrames').setAttribute('aria-pressed', String(framesOn));
    $('scope').value = page.scope;
    focus(page.root, false, page);
    restoreEditor(page);
  }
  function newGraph(id) {
    if (!model) return;
    if (!overview) saveGraph();
    const target = id || (overview ? selected : root) || model.data.rootId;
    const page = {
      ...activeGraph,
      root: target,
      back: [],
      forward: [],
      changes: new Map(),
      sizes: new Map(),
    };
    const fresh = id || overview;
    if (fresh)
      Object.assign(page, {
        selected: target,
        scope: 'node',
        camera: null,
        mode: null,
        direction: null,
        depth: 1,
        inspector: !$('inspector').hidden,
        dock: 'codeDock',
        row: 0,
        usage: false,
      });
    else Object.assign(page, { changes: new Map(changes), sizes: new Map(sizes) });
    graphs.push(page);
    goGraph(page);
  }
  function removeGraph(page) {
    if (graphs.length <= 1) return;
    const index = graphs.indexOf(page);
    if (index < 0) return;
    const next = graphs[index - 1] || graphs[index + 1];
    if (activeGraph === page) {
      if (!overview) goGraph(next);
      else activeGraph = next;
    }
    graphs.splice(index, 1);
    renderTabs();
  }
  function setupTabs() {
    $('newGraph').onclick = () => newGraph();
    $('toggleExplorer').onclick = () => {
      const hide = !$('explorer').hidden;
      $('explorer').hidden = $('leftSplit').hidden = hide;
      $('toggleExplorer').setAttribute('aria-expanded', String(!hide));
      clampPanels();
    };
    $('graphTabs').onwheel = (e) => {
      if (e.deltaY) {
        $('graphTabs').scrollLeft += e.deltaY;
        e.preventDefault();
      }
    };
    for (const button of $('dockTabs').querySelectorAll('[data-dock]'))
      button.onclick = () => dock(button.dataset.dock);
    window.addEventListener(
      'keydown',
      (e) => {
        if (
          !model ||
          !$('preview').hidden ||
          document.querySelector('dialog[open]') ||
          !modified(e) ||
          e.altKey
        )
          return;
        const key = e.key.toLowerCase();
        if (!['t', 'tab', 'w', 'b'].includes(key)) return;
        e.preventDefault();
        if (key === 'b') $('toggleExplorer').click();
        if (key === 't') newGraph();
        if (key === 'w') {
          if (overview) closeOverview();
          else removeGraph(activeGraph);
        }
        if (key === 'tab') {
          const n = graphs.length + 1,
            i = overview ? 0 : graphs.indexOf(activeGraph) + 1;
          const j = (i + (e.shiftKey ? -1 : 1) + n) % n;
          if (j) goGraph(graphs[j - 1]);
          else openOverview();
        }
      },
      { signal },
    );
  }

  function init(snapshot) {
    closeOverview(false);
    const next = new Model(snapshot);
    sizes.clear();
    resetTabs();
    const oldView = model?.data.root === snapshot.root;
    cache.clear();
    model = next;
    revision = snapshot.revision;
    const s = snapshot.stats;
    includedIds = null;
    fileNodes = new Map(
      snapshot.nodes
        .filter((n) => n.file && ['script', 'go', 'file', 'scene', 'prefab', 'asset'].includes(n.kind))
        .map((n) => [n.file, n.id]),
    );
    fileLanguages = new Map(snapshot.nodes.filter((n) => n.lang).map((n) => [n.file, n.lang]));
    $('language').replaceChildren(
      new Option(messages.allLanguages + ' (' + Object.keys(s.languages).length + ')', ''),
    );
    for (const lang of Object.keys(languageNames)) {
      const count = s.languages[lang];
      if (count)
        $('language').add(
          new Option(languageNames[lang] + ' \u00b7 ' + formatCount(count, messages.fileCount), lang),
        );
    }
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(keyName()));
    } catch {}
    // A serialized array slot can be reused. Do not carry node selections across snapshots.
    back = [];
    forward = [];
    renderedFile = '';
    sourceEpoch++;

    const view =
      oldView &&
      saved?.hash === snapshot.hash &&
      node(saved.root) &&
      ['flow', 'structure', 'all'].includes(saved.mode) &&
      [-1, 0, 1].includes(saved.direction) &&
      Number.isSafeInteger(saved.depth) &&
      saved.depth > 0 &&
      Array.isArray(saved.changes) &&
      saved.changes.length <= 600 &&
      saved.changes.every(
        (entry) =>
          Array.isArray(entry) &&
          entry.length === 2 &&
          typeof entry[0] === 'string' &&
          typeof entry[1] === 'boolean',
      )
        ? saved
        : null;
    const start = view?.root || snapshot.rootId;
    if (!view) {
      folderView = true;
      expanded = new Set([snapshot.rootId]);
      $('folders').classList.add('active');
      $('groups').classList.remove('active');
      $('query').value = '';
      $('clear').hidden = true;
      $('scope').value = 'node';
    }
    focus(start, false, view || {});
    if (!view || view.inspector === false) pane(false);
    if (view && node(view.selected) && view.selected !== start) inspect(view.selected, false);
  }
  function pane(show) {
    $('inspector').hidden = !show;
    $('rightSplit').hidden = !show;
    $('toggle').style.color = show ? 'var(--accent)' : '';
    clampPanels();
    if (model) {
      remember();
      scheduleFit();
    }
  }
  function autoMode(n) {
    if (executable.has(n.kind)) return 'flow';
    if (n.kind === 'component' || n.kind === 'node' || n.kind === 'field') return 'all';
    return 'structure';
  }
  function focus(id, record = true, view = {}) {
    if (!model || !node(id)) return;
    closeOverview(false);
    if (record && root && root !== id) {
      back.push(root);
      forward = [];
    }
    root = id;
    selected = id;
    mode = view.mode || autoMode(node(id));
    depth = Number.isInteger(view.depth) ? Math.max(view.depth, 1) : 1;
    direction =
      view.direction ??
      (['workspace', 'project', 'folder', 'go', 'prefab', 'scene', 'script', 'class'].includes(node(id).kind)
        ? 1
        : 0);
    changes = new Map(view.changes || []);
    $('direction').value = direction;
    $('back').disabled = !back.length;
    $('forward').disabled = !forward.length;
    const n = node(id);
    if (!$('query').value) {
      let parent = n;
      while (parent.owner) {
        expanded.add(parent.owner);
        parent = node(parent.owner);
      }
      if (types.includes(parent.kind)) expanded.add('g:' + parent.kind);
    }
    activeGraph.root = root;
    renderTabs();
    renderExplorer(true);
    draw(true);
    inspect(id, false);
    remember();
  }
  function navigate(list, opposite) {
    if (!list.length) return;
    opposite.push(root);
    focus(list.pop(), false);
  }

  function renderExplorer(reveal = false) {
    if (!model) return;
    const rows = [];
    const filter = $('query').value.trim();
    const append = (n, indent = 0, result = false, group = '') => {
      const id = group ? 'g:' + group : n.id;
      const children = (
        group
          ? model.data.nodes.filter((x) => x.kind === group).map((x) => x.id)
          : (model.children.get(id) || []).filter((x) => folderView || node(x).kind !== 'event')
      ).filter((x) => !includedIds || includedIds.has(x));
      if (group && includedIds && !children.length) return;
      const open = expanded.has(id);

      const kind = group || n.kind;
      const name = group
        ? {
            scene: messages.scene,
            prefab: messages.prefab,
            script: messages.script,
            event: messages.event,
            go: messages.goFile,
            proto: messages.protocol,
            asset: messages.otherAssets,
          }[group]
        : n.name;

      const details = result
        ? (n.lang ? languageNames[n.lang] + ' \u00b7 ' : '') +
          kinds[kind] +
          ' \u00b7 ' +
          (n.path || n.scope || n.file)
        : '';
      const title = group
        ? name
        : (n.path || n.scope || '') +
          '  ' +
          n.name +
          '\n' +
          (n.file || messages.virtualRoot) +
          (n.skip ? messages.skipSuffix : ':' + n.line);
      const select = (toggle, another) => {
        if (!group && (another || overview) && !toggle) {
          newGraph(id);
          if (result || executable.has(n.kind)) inspect(id);
          return;
        }
        if (group || (!result && children.length && toggle)) {
          if (open) expanded.delete(id);
          else expanded.add(id);
          renderExplorer();
        } else {
          dock('codeDock', false);
          focus(id);
          if (result || executable.has(n.kind) || ['go', 'script', 'component', 'node'].includes(n.kind))
            pane(true);
        }
      };

      rows.push({
        id,
        indent,
        name,
        kind,
        details,
        title,
        symbol: style[kind][0],
        color: style[kind][1],
        group: !!group,
        selected: id === root,
        count: children.length,
        open,
        muted: !!n?.skip,
        select,
        inspect: () => !group && inspect(id),
      });
      if (open && !result) for (const child of children) append(node(child), indent + 1);
    };
    if (filter) {
      const matches = model
        .search(filter)
        .filter((id) => !includedIds || node(id).lang === $('language').value);
      for (const id of matches.slice(0, searchLimit)) append(node(id), 0, true);

      onOutline({
        rows,
        reveal,
        count: matches.length,
        more:
          matches.length > searchLimit
            ? () => {
                searchLimit += 100;
                renderExplorer();
              }
            : undefined,
      });
    } else {
      if (folderView) append(node(model.data.rootId));
      else for (const group of types) append(null, 0, false, group);
      onOutline({ rows, reveal });
    }
  }
  function resizeGrip(box, key, find) {
    const grip = el('div', 'grip');
    grip.title = messages.resizeHint;
    box.append(grip);
    grip.onclick = (e) => e.stopPropagation();
    grip.ondblclick = (e) => {
      e.stopPropagation();
      sizes.delete(key);
      reflow();
    };
    grip.onpointerdown = (e) => {
      e.stopPropagation();
      e.preventDefault();
      const a = find(),
        x = e.clientX,
        y = e.clientY,
        w = a.w,
        h = a.h;
      let left = a.x - w / 2,
        top = a.y - h / 2;
      const move = (event) => {
        sizes.set(key, {
          w: Math.min(1100, Math.max(160, w + (event.clientX - x) / scale)),
          h: Math.min(900, Math.max(40, h + (event.clientY - y) / scale)),
        });
        reflow();
        const b = find();
        tx += (left - b.x + b.w / 2) * scale;
        ty += (top - b.y + b.h / 2) * scale;
        left = b.x - b.w / 2;
        top = b.y - b.h / 2;
        transform();
      };
      const end = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
        window.removeEventListener('blur', end);
        document.body.style.cursor = '';
      };
      document.body.style.cursor = 'nwse-resize';
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
      window.addEventListener('blur', end);
    };
  }
  function reflow() {
    const links = [],
      frames = document.createDocumentFragment();
    for (const p of tree.items) {
      const dims = sizes.get('node:' + p.id);
      p.w = Math.ceil(Math.max(p.compact ? 203 : 176, dims?.w || p.autoWidth));
      p.card.style.width = p.w + 'px';
      p.card.style.height = 'auto';
    }
    for (const p of tree.items)
      p.h = Math.max(Math.ceil(sizes.get('node:' + p.id)?.h || 0), p.card.offsetHeight, p.compact ? 40 : 84);
    tree.area = tree.compact ? Blueprint.directory(tree) : Blueprint.arrange(tree, framesOn, sizes);
    for (const g of tree.area.frames) {
      const frame = el('div', 'file-frame');
      const caption = el('div', 'file-title');
      caption.append(
        icon('file-code'),
        el('span', 'ell', base(g.file)),
        el('span', 'grow'),
        el('span', 'total', formatCount(g.items.length, messages.itemCount)),
      );
      caption.title = g.file;
      frame.append(caption);
      frame.dataset.file = g.file;
      position(frame, g);
      frames.append(frame);
      resizeGrip(frame, 'frame:' + g.file, () => tree.area.frames.find((x) => x.file === g.file));
    }
    for (const p of tree.items) {
      position(p.card, p);
      if (p.level) {
        const parent = p.parent.level ? p.parent : tree.items[0];
        const a = p.dir === 1 ? parent : p,
          b = p.dir === 1 ? p : parent;
        links.push({ a, b, k: p.k, count: p.count, loop: p.loop, possible: p.possible, trunk: parent });
      }
    }
    // Keep the third side of a call triangle visible inside a file even at depth one.
    const unique = new Map(),
      ambiguous = new Set(),
      shown = new Set();
    for (const p of tree.items) {
      if (unique.has(p.id)) ambiguous.add(p.id);
      unique.set(p.id, p);
      if (p.level) shown.add(JSON.stringify(p.dir === 1 ? [p.parent.id, p.id] : [p.id, p.parent.id]));
    }
    if (framesOn)
      for (const p of tree.items) {
        if (ambiguous.has(p.id) || !p.group) continue;
        for (const e of model.outgoing.get(p.id) || []) {
          const b = unique.get(e.b),
            key = JSON.stringify([p.id, e.b]);
          if (
            b &&
            b !== p &&
            b.group === p.group &&
            !ambiguous.has(b.id) &&
            !shown.has(key) &&
            mode !== 'structure' &&
            ['call', 'listen', 'emit', 'callback'].includes(e.k)
          ) {
            links.push({ a: p, b, k: e.k, possible: e.possible, extra: true });
            shown.add(key);
          }
        }
      }
    $('frames').replaceChildren(frames);
    wires(links, tree.area);
    tree.links = links;
  }
  function draw(reset = false) {
    if (!model) return;
    tree = model.tree(root, { mode, depth, direction, changes });
    tree.compact =
      tree.items.length > 8 &&
      direction === 1 &&
      tree.items.every((p) => p.level <= 1 && (!p.level || p.k === 'contains')) &&
      ['project', 'workspace', 'folder'].includes(node(root).kind);
    const frag = document.createDocumentFragment();
    for (const [idx, p] of tree.items.entries()) {
      const n = node(p.id);
      p.compact = tree.compact && !!p.level;
      p.flip = p.compact && idx <= Math.ceil((tree.items.length - 1) / 2);
      p.group =
        !tree.compact && !['folder', 'project', 'workspace', 'file', 'asset'].includes(n.kind)
          ? n.file
          : null;
      const card = el(
        'div',
        'card' +
          (!p.level ? ' root' : '') +
          (p.loop ? ' loop' : '') +
          (selected === p.id ? ' active' : '') +
          (p.compact ? ' compact' : ''),
      );
      p.card = card;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.dataset.id = p.id;
      card.dataset.file = n.file || '';
      card.dataset.kind = n.kind;
      card.style.setProperty('--tint', style[n.kind][1]);
      const cap = el('div', 'cap');
      const label = p.loop
        ? messages.backEdges
        : (!p.level ? messages.centerPrefix + ' ' : '') + kinds[n.kind];
      const meta =
        n.kind === 'project'
          ? n.scope
          : n.kind === 'workspace'
            ? model.data.roots.length + (' ' + messages.projectCount)
            : n.kind === 'folder'
              ? n.skip
                ? messages.skipped
                : formatCount(model.children.get(n.id)?.length || 0, messages.itemCount)
              : framesOn && p.group
                ? 'L' + n.line
                : base(n.file);
      cap.append(
        icon(p.loop ? 'repeat-2' : style[n.kind][0]),
        el('span', 'kindLabel', label),
        el('span', 'ell', meta),
      );
      const title = alias(n) || signature(n);
      const detail =
        n.kind === 'workspace'
          ? messages.commonParent
          : n.kind === 'project'
            ? messages.projectRoot
            : n.kind === 'folder'
              ? n.scope
              : alias(n)
                ? signature(n)
                : ['script', 'go', 'file', 'proto', 'scene', 'prefab', 'asset'].includes(n.kind)
                  ? (n.scope || n.file).split('/').slice(-2).join('/')
                  : n.scope || base(n.file);
      p.autoWidth = p.compact
        ? Math.min(365, Math.max(216, measureWidth(title) + 86))
        : Math.max(
            194,
            Math.min(310, measureWidth(title) + 44),
            Math.min(300, measureWidth(detail, true) + 45),
            Math.min(290, measureWidth(meta, true) + 116),
          );
      card.append(cap, el('div', 'name', title), el('div', 'sub', detail));
      card.title =
        (n.path || n.scope || '') +
        ' \u00b7 ' +
        signature(n) +
        '\n' +
        (n.file || messages.virtualRoot) +
        (p.loop ? '\n' + messages.recursionHint : '\n' + messages.openHint);
      if (tree.compact && !p.level) card.append(el('span', 'port left'));
      if (p.level) card.append(el('span', 'port ' + (p.dir === 1 && !p.flip ? 'left' : 'right')));
      for (const x of p.level ? [p] : tree.sides) {
        if (!x.total || x.loop) continue;
        const side = x.dir === 1 && !p.flip ? 'right' : 'left';
        if (!x.expanded || x.level) {
          const btn = el('button', 'branch ' + side);
          btn.append(icon(x.expanded ? 'minus' : 'plus'));
          if (!x.expanded) btn.append(document.createTextNode(String(x.total)));
          btn.title =
            (x.expanded ? messages.collapse : messages.expand) +
            (x.dir === 1 ? messages.outgoing : messages.incoming) +
            ' \u00b7 ' +
            x.total;
          btn.onclick = (ev) => {
            ev.stopPropagation();
            changes.set(x.key, !x.expanded);
            draw(false);
            const next = tree.items.find((v) => v.key === p.key);
            if (!next) return;
            const w = $('viewport').clientWidth,
              h = $('viewport').clientHeight;
            const point = next.children[0] || next;
            tx = w / 2 - ((next.x + point.x) * scale) / 2;
            ty = h / 2 - ((next.y + point.y) * scale) / 2;
            transform();
          };
          card.append(btn);
        } else card.append(el('span', 'port ' + side));
      }
      resizeGrip(card, 'node:' + p.id, () => p);
      const emphasize = (on) => {
        if (tree.items.length < 4) return;
        for (const e of tree.links) {
          const muted = on && e.a !== p && e.b !== p;
          e.wire.classList.toggle('muted', muted);
          e.badge?.classList.toggle('muted', muted);
        }
      };
      card.onpointerenter = () => emphasize(true);
      card.onpointerleave = () => emphasize(false);
      card.onclick = (e) => {
        if (modified(e)) newGraph(p.id);
        else highlight(p.id);
      };
      card.ondblclick = (ev) => {
        if (!ev.target.closest('.branch')) {
          if (['folder', 'workspace', 'project'].includes(n.kind)) {
            expanded.add(p.id);
            focus(p.id);
          } else inspect(p.id);
        }
      };
      card.oncontextmenu = (e) => {
        e.preventDefault();
        focus(p.id);
      };
      card.onkeydown = (e) => {
        if (e.key === 'Enter' && e.target === card) inspect(p.id);
      };
      frag.append(card);
    }
    $('cards').replaceChildren(frag);
    reflow();
    $('depth').textContent = formatCount(depth, messages.levels);
    $('less').disabled = depth <= 1;
    $('more').disabled = !tree.items.some((p) => p.level >= depth && p.total && !p.loop) || !!tree.omitted;
    $('breadcrumb').textContent =
      (node(root).scope ? node(root).scope + '  /  ' : '') +
      signature(node(root)) +
      '    \u00b7    ' +
      formatCount(tree.items.length, messages.itemCount);
    $('budget').hidden = !tree.omitted;
    $('budget').textContent = messages.limitHint;
    document
      .querySelectorAll('[data-mode]')
      .forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    if (reset) fit(true);
    else transform();
    if ($('scope').value === 'tree' && selected) inspect(selected, false);
    remember();
  }
  function highlight(id) {
    for (const card of $('cards').children) card.classList.toggle('active', card.dataset.id === id);
  }
  function transform() {
    $('world').style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')';
    $('percent').textContent = Math.round(scale * 100) + '%';
    $('viewport').style.backgroundPosition = tx + 'px ' + ty + 'px';
    mapViewport();
  }
  function fit() {
    if (!tree) return;
    const w = $('viewport').clientWidth,
      h = $('viewport').clientHeight;
    const floor = !overview && arguments[0] === true ? (tree.items.length < 15 ? 0.46 : 0.66) : 0.005;
    scale = Math.max(floor, Math.min(1.12, (w - 52) / tree.area.w, (h - 108) / tree.area.h));
    tx = w / 2;
    ty = h / 2 - 4;
    transform();
  }
  function scheduleFit() {
    if (fitPending) return;
    fitPending = true;
    requestAnimationFrame(() => {
      fitPending = false;
      const v = $('viewport');
      // A ResizeObserver notification from switching panels can arrive later
      // than the camera restore. Only refit a genuinely new viewport size.
      if (
        restoring &&
        restoring.tree === tree &&
        v.clientWidth === restoring.width &&
        v.clientHeight === restoring.height
      )
        return;
      restoring = null;
      fit(true);
    });
  }
  function zoom(s, x = $('viewport').clientWidth / 2, y = $('viewport').clientHeight / 2) {
    s = Math.max(Math.min(scale, 0.03), Math.min(2.6, s));
    tx = x + ((tx - x) * s) / scale;
    ty = y + ((ty - y) * s) / scale;
    scale = s;
    transform();
  }

  function tab(showCode) {
    $('source').hidden = $('sourceNav').hidden = !showCode;
    $('usages').hidden = showCode;
    $('codeTab').classList.toggle('active', showCode);
    $('usageTab').classList.toggle('active', !showCode);
  }
  const cache = new Map();
  async function source(file) {
    const k = revision + '#' + file;
    if (!cache.has(k)) {
      if (cache.size > 30) cache.delete(cache.keys().next().value);
      cache.set(k, run('source', { revision, file }));
    }

    const request = cache.get(k);
    const text = await request;
    if (text == null && cache.get(k) === request) cache.delete(k);
    return text;
  }
  function inspect(id, show = true) {
    const n = node(id);
    if (!n) return;
    selected = id;
    highlight(id);
    if (show) dock('codeDock');
    $('symbolTitle').textContent = alias(n) || signature(n);
    $('symbolTitle').title = n.path || signature(n);
    $('symbolInfo').textContent =
      (n.lang ? languageNames[n.lang] + ' \u00b7 ' : '') +
      (n.scope ? n.scope + ' \u00b7 ' : '') +
      (alias(n) ? signature(n) : kinds[n.kind]) +
      '  L' +
      n.line;
    $('symbolInfo').title = n.file;
    $('reroot').disabled = id === root;
    evidence = model.evidence(id, $('scope').value === 'tree' ? tree.items.map((p) => p.id) : []);
    currentRow = 0;
    locationMap = new Map();
    renderedFile = '';
    $('usageCount').textContent = evidence.length;
    $('files').replaceChildren();
    for (const [i, row] of evidence.entries()) {
      const file = row.site.file;
      if (!locationMap.has(file)) locationMap.set(file, []);
      locationMap.get(file).push(i);
    }
    const seen = new Set();
    for (const [file, rows] of locationMap) {
      const fileName = base(file);
      const label = (seen.has(fileName) ? file : fileName) + '  \u00b7  ' + rows.length;
      const opt = el('option', '', label);
      opt.value = file;
      opt.title = file;
      $('files').append(opt);
      seen.add(fileName);
    }
    renderUsage();
    jump(0);
    remember();
  }
  function renderUsage() {
    const frag = document.createDocumentFragment();
    for (const [i, r] of evidence.entries()) {
      const dest = node(r.other);
      const button = el('button', 'usage');
      const head = el('span', 'row');
      head.append(
        el(
          'span',
          'tag' + (r.possible ? ' maybe' : ''),
          labels[r.kind] + (r.possible ? ' ' + messages.candidateSuffix : ''),
        ),
        el('span', 'ell', base(r.site.file)),
        el('span', 'loc', 'L' + (r.site.at || r.site.line)),
      );
      const desc = el(
        'span',
        'excerpt',
        dest ? (dest.scope ? dest.scope + ' \u00b7 ' : '') + signature(dest) : '',
      );
      button.append(head, desc);
      button.title = r.site.file;
      button.onclick = () => jump(i);
      button.oncontextmenu = (e) => {
        e.preventDefault();
        if (dest) focus(dest.id);
      };
      frag.append(button);
    }
    $('usages').replaceChildren(frag);
  }
  async function jump(index) {
    tab(true);
    const token = ++sourceEpoch;
    if (!evidence.length) {
      renderedFile = '';
      $('hit').textContent = '';
      $('filePath').textContent = '';
      $('source').replaceChildren(el('div', 'empty', messages.virtualRootHint));
      return;
    }
    currentRow = (index + evidence.length) % evidence.length;
    const { site: s, kind } = evidence[currentRow];
    const file = s.file,
      no = s.at || s.line;
    $('files').value = file;
    $('files').title = file;
    $('filePath').textContent = file + '  \u00b7  ' + labels[kind] + ' L' + no;
    $('filePath').title = file;
    $('hit').textContent = currentRow + 1 + '/' + evidence.length;
    $('prev').disabled = $('next').disabled = evidence.length < 2;
    if (renderedFile !== file || !$('L' + no)) {
      const text = await source(file);
      if (token !== sourceEpoch) return;
      if (text == null) {
        renderedFile = '';
        $('source').replaceChildren(el('div', 'empty', messages.missingSource));
        return;
      }
      renderText(file, text, { node, selected, fileLanguages, locationMap, evidence, currentRow });
      renderedFile = file;
    }
    for (const a of $('source').querySelectorAll('.focus')) a.classList.remove('focus');
    const line = $('L' + no);
    if (line) {
      line.classList.add('focus');
      $('source').scrollTop = line.offsetTop - Math.min(108, $('source').clientHeight * 0.2);
      const mark = line.querySelector('mark[data-offset="' + s.col + '"]') || line.querySelector('mark');
      for (const m of $('source').querySelectorAll('mark.current')) m.classList.remove('current');
      mark?.classList.add('current');
      $('source').scrollLeft = 0;
      if (mark && mark.offsetLeft + mark.offsetWidth > $('source').clientWidth - 10)
        $('source').scrollLeft = mark.offsetLeft - 110;
    }
  }

  function jumpIssue(d) {
    const fileId = fileNodes.get(d.file);
    if (!fileId) return;
    inspect(fileId);
    const i = evidence.length;
    evidence.push({ site: { file: d.file, line: d.line }, kind: 'ref', other: fileId });
    locationMap.get(d.file).push(i);
    renderedFile = '';
    renderUsage();
    $('usageCount').textContent = evidence.length;
    jump(i);
  }
  function setDepth(d) {
    if (!model) return;
    depth = Math.max(1, d);
    changes.clear();
    draw(true);
  }
  function clampPanels(left = $('explorer').offsetWidth, right = $('inspector').offsetWidth) {
    if (!$('explorer').hidden) {
      left = Math.max(168, Math.min(innerWidth * 0.32, left));
      document.documentElement.style.setProperty('--left', left + 'px');
    }
    if (!$('inspector').hidden)
      document.documentElement.style.setProperty(
        '--right',
        Math.max(310, Math.min(innerWidth - left - 411, right)) + 'px',
      );
  }
  function setup() {
    setupOverview();
    setupTabs();
    const bind = (id, fn) => ($(id).onclick = fn);
    bind('goRoot', () => {
      if (model) focus(model.data.rootId);
    });
    for (const id of ['folders', 'groups'])
      bind(id, () => {
        folderView = id === 'folders';
        $('folders').classList.toggle('active', folderView);
        $('groups').classList.toggle('active', !folderView);
        $('clear').click();
        renderExplorer();
      });
    bind('dismiss', () => $('modal').close());
    bind('back', () => navigate(back, forward));
    bind('forward', () => navigate(forward, back));
    bind('collapse', () => {
      expanded.clear();
      renderExplorer();
    });
    $('language').onchange = () => {
      const lang = $('language').value;
      includedIds = lang ? new Set() : null;
      searchLimit = 100;
      if (lang)
        for (const n of model.data.nodes) {
          if (n.lang !== lang) continue;
          for (let p = n; p && !includedIds.has(p.id); p = node(p.owner)) {
            includedIds.add(p.id);
            if (['workspace', 'project', 'folder'].includes(p.kind)) expanded.add(p.id);
          }
        }
      renderExplorer();
      $('exploreList').scrollTop = 0;
      if (overview) {
        overview.idx = Atlas.index(model, includedIds);
        overview.trail = [];
        if (!overview.idx.files.length) overview.kind = 'hierarchy';
        drawOverview();
      }
    };
    bind('clear', () => {
      $('query').value = '';
      $('query').dispatchEvent(new Event('input'));
    });
    $('query').oninput = () => {
      $('clear').hidden = !$('query').value;
      searchLimit = 100;
      renderExplorer(!$('query').value);
      if ($('query').value) $('exploreList').scrollTop = 0;
    };
    $('query').onkeydown = (e) => {
      if (e.key === 'Enter') $('exploreList').querySelector('.result')?.click();
      if (e.key === 'Escape') $('clear').click();
    };
    bind('toggle', () => pane($('inspector').hidden));
    bind('closePanel', () => pane(false));
    bind('less', () => setDepth(depth - 1));
    bind('more', () => setDepth(depth + 1));
    bind('fileFrames', () => {
      framesOn = !framesOn;
      $('fileFrames').setAttribute('aria-pressed', String(framesOn));
      draw(true);
    });
    bind('wrap', () => {
      const on = $('source').classList.toggle('wrapped');
      $('wrap').setAttribute('aria-pressed', String(on));
      jump(currentRow);
    });
    bind('palette', () => {
      const box = dialog(messages.paletteHeading);
      const grid = el('div', 'palette');
      for (const k of [
        'class',
        'struct',
        'interface',
        'enum',
        'enumValue',
        'method',
        'function',
        'callback',
        'event',
        'field',
        'type',
        'node',
        'component',
        'folder',
        'prefab',
        'script',
        'go',
      ]) {
        const x = el('div', 'row');
        x.style.color = style[k][1];
        x.append(icon(style[k][0]), el('span', '', kinds[k]));
        grid.append(x);
      }
      box.append(grid, el('p', '', messages.paletteHint));
    });
    bind('in', () => zoom(scale * 1.2));
    bind('out', () => zoom(scale / 1.2));
    bind('percent', () => zoom(1));
    bind('fit', fit);
    bind('reroot', () => focus(selected));
    bind('prev', () => jump(currentRow - 1));
    bind('next', () => jump(currentRow + 1));
    bind('usageTab', () => tab(false));
    bind('codeTab', () => jump(currentRow));
    $('files').onchange = () => jump(locationMap.get($('files').value)[0]);
    $('scope').onchange = () => inspect(selected, false);
    $('direction').onchange = () => {
      direction = Number($('direction').value);
      changes.clear();
      draw(true);
    };
    document.querySelectorAll('[data-mode]').forEach(
      (b) =>
        (b.onclick = () => {
          mode = b.dataset.mode;
          changes.clear();
          draw(true);
        }),
    );
    async function help() {
      dialog(
        messages.helpHeading + ' ' + document.title + ' ' + (await run('version')),
        messages.helpText.replaceAll('Ctrl', modifier),
      );
    }
    const view = $('viewport');
    view.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = view.getBoundingClientRect();
        zoom(scale * Math.exp(-e.deltaY * 0.0012), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false, signal },
    );
    view.onpointerdown = (e) => {
      if (e.target.closest('button,.card,.atlas-card,#zoom,#legend,#minimap') || e.button !== 0) return;
      const x = e.clientX - tx,
        y = e.clientY - ty;
      view.setPointerCapture(e.pointerId);
      view.classList.add('dragging');
      view.onpointermove = (a) => {
        tx = a.clientX - x;
        ty = a.clientY - y;
        transform();
      };
    };
    view.onlostpointercapture = () => {
      view.onpointermove = null;
      view.classList.remove('dragging');
    };
    for (const split of document.querySelectorAll('.split')) {
      split.onpointerdown = (e) => {
        split.setPointerCapture(e.pointerId);
        split.onpointermove = (v) => {
          if (split.dataset.pane === 'left') clampPanels(v.clientX);
          else clampPanels(undefined, innerWidth - v.clientX);
        };
      };
      split.onlostpointercapture = () => (split.onpointermove = null);
    }
    window.addEventListener('resize', () => clampPanels(), { signal });
    observer.observe(view);
    window.addEventListener(
      'keydown',
      (e) => {
        if (document.querySelector('dialog[open]')) return;
        if (modified(e) && e.key.toLowerCase() === 'o') {
          $('open').click();
          return;
        }
        if (!model || !$('preview').hidden) return;
        if (modified(e) && e.key.toLowerCase() === 'k') {
          if ($('explorer').hidden) $('toggleExplorer').click();
          $('query').focus();
          $('query').select();
          e.preventDefault();
        }
        if (e.key === 'F5') {
          e.preventDefault();
          $('refresh').click();
        }
        if (e.key === 'F3') {
          e.preventDefault();
          dock('codeDock');
          jump(currentRow + (e.shiftKey ? -1 : 1));
        }
        if (e.target.tagName === 'INPUT') return;
        if (e.key === 'f') fit();
        if (!e.altKey && !modified(e) && e.key.toLowerCase() === 'g') {
          openOverview();
          return;
        }
        if (overview && (e.key === 'Escape' || (e.altKey && e.key === 'ArrowLeft'))) {
          upOverview();
          return;
        }
        if (e.altKey && e.key === 'ArrowLeft') $('back').click();
        if (e.altKey && e.key === 'ArrowRight') $('forward').click();
      },
      { signal },
    );

    return help;
  }
  const help = setup();
  return {
    init,
    help,
    jumpIssue,
    dock,
    dialog,
    dispose() {
      lifetime.abort();
      observer.disconnect();
      sourceEpoch++;
      cache.clear();
    },
  };
}

// Layout depends on measured node sizes, never on scale. Reflow leaves the semantic tree intact.
function columns(list, get) {
  const groups = new Map();
  for (const item of list) {
    const col = get(item);
    if (!groups.has(col)) groups.set(col, []);
    groups.get(col).push(item);
  }
  return [...groups].sort(([a], [b]) => a - b).map(([, rows]) => rows.sort((a, b) => a.order - b.order));
}
function pack(list, get, gap, pitch) {
  const cols = columns(list, get);
  let w = 0,
    h = 0;
  for (const col of cols) {
    const width = Math.max(...col.map((x) => x.w));
    const height = col.reduce((v, x) => v + x.h + pitch, -pitch);
    let y = -height / 2;
    for (const p of col) {
      p.colLeft = w;
      p.colRight = w + width;
      p.x = w + width / 2;
      p.y = y + p.h / 2;
      y += p.h + pitch;
    }
    w += width + gap;
    h = Math.max(h, height);
  }
  w -= gap;
  for (const p of list) {
    p.x -= w / 2;
    p.colLeft -= w / 2;
    p.colRight -= w / 2;
  }
  return { w, h };
}
function arrange(tree, framed, sizes) {
  const files = new Map();
  for (const p of tree.items) {
    p.order ??= p.y;
    p.col = p.level * p.dir;
    const key = framed && p.group ? p.group : '$' + p.key;
    if (!files.has(key))
      files.set(key, { key, file: framed ? p.group : null, items: [], col: p.col, order: p.order });
    const g = files.get(key);
    g.items.push(p);
    if (Math.abs(p.col) < Math.abs(g.col)) g.col = p.col;
    p.container = g;
  }
  const groups = [...files.values()];
  for (const g of groups) {
    // A file may contain both the original caller and a later subscriber.
    // Keep these on the border facing the center instead of hiding one behind the other.
    const area = pack(g.items, (p) => (g.col * p.col < 0 ? g.col : p.col), 90, 30);
    const min = sizes.get('frame:' + g.file);
    g.w = g.file ? Math.max(area.w + 46, min?.w || 0) : area.w;
    g.h = g.file ? Math.max(area.h + 62, min?.h || 0) : area.h;
  }
  const bounds = pack(groups, (g) => g.col, 112, 32);
  for (const g of groups) {
    for (const p of g.items) {
      p.x += g.x;
      p.colLeft += g.x;
      p.colRight += g.x;
      p.y += g.y + (g.file ? 12 : 0);
    }
  }
  return { groups, frames: groups.filter((g) => g.file), ...bounds };
}
function directory(tree) {
  const rows = tree.items.slice(1),
    left = Math.ceil(rows.length / 2);
  const pitch = Math.max(...rows.map((p) => p.h)) + 10;
  const width = Math.max(...rows.map((p) => p.w));
  const margin = (tree.items[0].w + width) / 2 + 138;
  rows.forEach((p, i) => {
    const reverse = i < left;
    p.x = reverse ? -margin : margin;
    p.colLeft = p.x - width / 2;
    p.colRight = p.x + width / 2;
    p.y = (i - (reverse ? 0 : left) - ((reverse ? left : rows.length - left) - 1) / 2) * pitch;
  });
  const origin = tree.items[0];
  return { groups: tree.items, frames: [], w: 2 * margin + width, h: Math.max(left * pitch, origin.h) };
}
export { arrange, directory, pack };

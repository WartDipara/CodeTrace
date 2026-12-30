// All coordinates are in the unscaled graph. A lane is the space between two
// columns, independent of the widths of any individual cards in those columns.
const left = (p) => p.x - p.w / 2,
  right = (p) => p.x + p.w / 2;
const lo = (p) => p.colLeft ?? left(p),
  hi = (p) => p.colRight ?? right(p);
const round = (n) => Math.round(n * 10) / 10;
function simplify(points) {
  const out = [];
  for (const [xx, yy] of points) {
    const x = round(xx),
      y = round(yy),
      b = out.at(-1),
      a = out.at(-2);
    if (b && b[0] === x && b[1] === y) continue;
    if (a && ((a[0] === b[0] && b[0] === x) || (a[1] === b[1] && b[1] === y))) out.pop();
    out.push([x, y]);
  }
  return out;
}
function curve(points, r = 10) {
  let d = 'M' + points[0];
  for (let i = 1; i + 1 < points.length; i++) {
    const [x, y] = points[i],
      [px, py] = points[i - 1],
      [nx, ny] = points[i + 1];
    const radius = Math.min(
      r,
      (Math.abs(px - x) + Math.abs(py - y)) / 2,
      (Math.abs(nx - x) + Math.abs(ny - y)) / 2,
    );
    const toward = (u, v) => [round(x + Math.sign(u - x) * radius), round(y + Math.sign(v - y) * radius)];
    d += ' L' + toward(px, py) + ' Q' + [x, y] + ' ' + toward(nx, ny);
  }
  return d + ' L' + points.at(-1);
}
function clearY(boxes, x, u, y, v) {
  const ranges = [];
  for (const g of boxes) {
    if (right(g) <= Math.min(x, u) || left(g) >= Math.max(x, u)) continue;
    ranges.push([g.y - g.h / 2 - 12, g.y + g.h / 2 + 12]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const span of ranges) {
    const last = merged.at(-1);
    if (last && last[1] >= span[0]) last[1] = Math.max(last[1], span[1]);
    else merged.push(span.slice());
  }
  const mid = (y + v) / 2;
  for (const [top, bottom] of merged)
    if (mid > top && mid < bottom) return mid - top <= bottom - mid ? top : bottom;
  return mid;
}
// If a terminal is inside a multi-column frame, leave that frame through
// a row gap before joining an outer lane.
function escape(p, container, sign, py, lane) {
  const start = sign === 1 ? right(p) : left(p);
  const path = [[start, py]];
  if (container !== p && container.items?.length > 1) {
    const inner = sign === 1 ? hi(p) + 27 : lo(p) - 27;
    if ((lane - inner) * sign > 20) {
      const rest = container.items.filter((x) => x !== p);
      const via = clearY(rest, inner, lane, py, py);
      if (via !== py) path.push([inner, py], [inner, via]);
    }
  }
  path.push([lane, path.at(-1)[1]]);
  return path;
}
function route(links, boxes) {
  const lanes = new Map();
  const paths = links.map((link) => {
    const { a, b } = link;
    const inside = a.container && a.container === b.container;
    const A = inside ? a : a.container || a,
      B = inside ? b : b.container || b;
    const blocks = inside ? a.container.items : boxes;
    const y = a.y + (link.ay || 0),
      v = b.y + (link.by || 0);
    const side = A.x <= B.x ? 1 : -1;
    const l = side === 1 ? hi(A) : lo(A),
      r = side === 1 ? lo(B) : hi(B);
    const span = (r - l) * side;
    const same = span <= 0;
    const obstacles =
      !same &&
      blocks.filter((g) => g !== A && g !== B && right(g) > Math.min(l, r) && left(g) < Math.max(l, r));
    // Frames in the destination column must never trigger a detour.
    const skip =
      !same &&
      obstacles.some((g) => g.y - g.h / 2 < Math.max(y, v) + 12 && g.y + g.h / 2 > Math.min(y, v) - 12);
    const trunk = link.trunk || a;
    const key = same ? 'v' + hi(A) : l + '|' + r;
    if (!lanes.has(key)) lanes.set(key, new Map());
    const lane = lanes.get(key);
    if (!lane.has(trunk)) lane.set(trunk, lane.size);
    return { link, A, B, side, l, r, span, y, v, same, skip, lane, index: lane.get(trunk), obstacles };
  });
  for (const p of paths) {
    const { link, A, B, side, l, r, span, y, v, same, skip, lane, index, obstacles } = p,
      { a, b } = link;
    let points;
    const offset =
      (index - (lane.size - 1) / 2) * Math.min(11, Math.max(0, span - 56) / Math.max(1, lane.size - 1));
    if (same) {
      const x = Math.max(hi(A), hi(B)) + 25 + (index % 4) * 7;
      points = [...escape(a, A, 1, y, x), ...escape(b, B, 1, v, x).reverse()];
    } else if (skip) {
      // Long links leave through the far half of the corridor, after
      // shorter branches have turned toward the adjacent column.
      const lead = Math.min(...obstacles.map((g) => Math.abs(l - (side === 1 ? lo(g) : hi(g)))));
      const tailGap = Math.min(...obstacles.map((g) => Math.abs(r - (side === 1 ? hi(g) : lo(g)))));
      const ax = l + side * Math.max(23, lead - 26 - (index % 3) * 7);
      const bx = r - side * Math.max(23, tailGap - 26 - (index % 3) * 7);
      const head = escape(a, A, side, y, ax),
        tail = escape(b, B, -side, v, bx);
      const via = clearY(obstacles, ax, bx, head.at(-1)[1], tail.at(-1)[1]);
      points = [...head, [ax, via], [bx, via], ...tail.reverse()];
    } else {
      const mid = (l + r) / 2 + offset;
      points = [...escape(a, A, side, y, mid), ...escape(b, B, -side, v, mid).reverse()];
    }
    p.points = simplify(points);
    p.d = curve(p.points);
    const [x, endY] = p.points.at(-1),
      dir = Math.sign(x - p.points.at(-2)[0]);
    p.arrow = 'M' + [x - 12 * dir, endY - 4] + ' l' + [7 * dir, 4] + ' ' + [-7 * dir, 4];
  }
  return paths;
}
export { route, curve };

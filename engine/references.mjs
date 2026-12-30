// Shared projection for the report and the file overview. Keep non-call uses
// without duplicating sites that already carry a more specific relation.
export function* additionalReferences({ edges, refs = [] }) {
  const key = (id, s) => JSON.stringify([id, s?.file, s?.at || s?.line, s?.col]);
  const seen = new Set();
  for (const e of edges) if (e.k !== 'contains') seen.add(key(e.b, e.site));
  for (const ref of refs) {
    const token = key(ref.target, ref.site);
    if (seen.has(token)) continue;
    seen.add(token);
    yield ref;
  }
}

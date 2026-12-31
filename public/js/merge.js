// Трёхстороннее слияние по строкам: правки двух людей сохраняются обе
function hunks(base, next) {
  const n = base.length, m = next.length;
  let p = 0, s = 0;
  while (p < n && p < m && base[p] === next[p]) p++;
  while (s < n - p && s < m - p && base[n - 1 - s] === next[m - 1 - s]) s++;
  const a = base.slice(p, n - s), b = next.slice(p, m - s);
  if (!a.length && !b.length) return [];
  if (a.length * b.length > 4e6) return [{ s: p, e: n - s, lines: b }];
  const t = Array.from({ length: a.length + 1 }, () => new Int32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = [];
  let i = 0, j = 0, h = null;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; h = null; continue; }
    if (!h) out.push((h = { s: p + i, e: p + i, lines: [] }));
    if (j >= b.length || (i < a.length && t[i + 1][j] >= t[i][j + 1])) h.e = p + ++i;
    else h.lines.push(b[j++]);
  }
  return out;
}

export function merge3(base, mine, theirs) {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const B = base.split('\n');
  const all = [...hunks(B, theirs.split('\n')), ...hunks(B, mine.split('\n')).map((h) => ({ ...h, mine: true }))]
    .sort((x, y) => x.s - y.s || Number(!!x.mine) - Number(!!y.mine));
  const out = [];
  let at = 0, prev = null;
  for (const h of all) {
    if (prev && h.s === prev.s && h.e === prev.e && h.lines.join('\n') === prev.lines.join('\n')) continue;
    out.push(...B.slice(at, h.s), ...h.lines); // при конфликте остаются оба варианта
    at = Math.max(at, h.e); prev = h;
  }
  out.push(...B.slice(at));
  return out.join('\n');
}

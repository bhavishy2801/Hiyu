// Decides whether two outputs count as the same, and shows where they first part ways.

export const COMPARE_MODES = ['lines', 'tokens', 'float', 'unordered', 'exact'];

const normalize = (s) => s.replace(/\r\n?/g, '\n');

function trimmedLines(s) {
  const lines = normalize(s).split('\n').map((l) => l.trimEnd());
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

function sameToken(x, y, tolerance) {
  if (x === y) return true;
  if (tolerance == null || !NUMBER.test(x) || !NUMBER.test(y)) return false;
  const a = Number(x);
  const b = Number(y);
  return Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));
}

function sameLine(x, y, mode, tolerance) {
  if (mode !== 'float') return x === y;
  const a = x.trim().split(/\s+/);
  const b = y.trim().split(/\s+/);
  return a.length === b.length && a.every((t, i) => sameToken(t, b[i], tolerance));
}

const CLIP = 400;
const clip = (s, from) => (s == null ? null : (from > 0 ? '…' : '') + s.slice(from, from + CLIP) + (s.length > from + CLIP ? '…' : ''));

function difference(la, lb, line, total) {
  const x = la[line];
  const y = lb[line];
  let column = 0;
  if (x != null && y != null) while (column < x.length && x[column] === y[column]) column++;
  // Very long lines are shown from just before the first differing character.
  const from = column > CLIP / 2 ? column - 40 : 0;
  const start = Math.max(0, line - 3);
  const rows = [];
  for (let i = start; i < Math.min(total, line + 5); i++) {
    const shift = i === line ? from : 0;
    rows.push({ line: i + 1, a: clip(la[i], shift), b: clip(lb[i], shift), differs: la[i] !== lb[i] });
  }
  return {
    line: line + 1,
    column: column + 1,
    mark: column - from + (from > 0 ? 1 : 0),
    linesA: la.length,
    linesB: lb.length,
    rows,
  };
}

/** @returns {{equal:true}|{equal:false, diff:object}} */
export function compareOutputs(a, b, { mode = 'lines', tolerance = 1e-6 } = {}) {
  if (a === b) return { equal: true };
  if (mode === 'exact') {
    const la = a.split('\n');
    const lb = b.split('\n');
    const total = Math.max(la.length, lb.length);
    let i = 0;
    while (i < total && la[i] === lb[i]) i++;
    return { equal: false, diff: difference(la, lb, i, total) };
  }

  let la = trimmedLines(a);
  let lb = trimmedLines(b);
  if (mode === 'tokens') {
    // Whitespace is ignored altogether, so "1 2" on one line matches "1" and "2" on two.
    const ta = la.join('\n').split(/\s+/).filter(Boolean);
    const tb = lb.join('\n').split(/\s+/).filter(Boolean);
    if (ta.length === tb.length && ta.every((t, i) => t === tb[i])) return { equal: true };
    la = ta;
    lb = tb;
  } else if (mode === 'unordered') {
    la = [...la].sort();
    lb = [...lb].sort();
  }
  const total = Math.max(la.length, lb.length);
  for (let i = 0; i < total; i++) {
    if (la[i] == null || lb[i] == null || !sameLine(la[i], lb[i], mode, tolerance)) {
      return { equal: false, diff: difference(la, lb, i, total) };
    }
  }
  return { equal: true };
}

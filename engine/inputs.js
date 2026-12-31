// Expands an input template such as "{{n}}\n{{ints n 1 1000}}" for a given n.
// Same template, n and seed always give the same input, so results can be repeated.
import { rng } from './stats.js';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_ITEMS = 10_000_000;

/** Numbers, n, or one operation between them: 5, -3, n, n*2, n-1, n/2 */
function number(expr, n) {
  const m = /^(-?)(n|\d+(?:\.\d+)?)(?:([-+*/])(n|\d+(?:\.\d+)?))?$/i.exec(expr);
  if (!m) throw new Error(`"${expr}" is not a number, n, or a simple expression such as n*2.`);
  const read = (t) => (t.toLowerCase() === 'n' ? n : Number(t));
  const x = (m[1] ? -1 : 1) * read(m[2]);
  if (!m[3]) return x;
  const y = read(m[4]);
  return m[3] === '+' ? x + y : m[3] === '-' ? x - y : m[3] === '*' ? x * y : x / y;
}

/** Arrangements of the same values. Many programs are quick on random data and slow on one of these. */
export const SHAPES = ['random', 'sorted', 'reversed', 'nearly', 'peak', 'few', 'same'];

function arrange(values, shape, rand, unique) {
  const len = values.length;
  if (shape === 'random' || len < 2) return values;
  if (shape === 'same') return unique ? values : values.map(() => values[0]);
  if (shape === 'few') {
    const pool = values.slice(0, 3);
    return unique ? values : values.map(() => pool[Math.floor(rand() * pool.length)]);
  }
  const up = [...values].sort((x, y) => (typeof x === 'string' ? (x < y ? -1 : x > y ? 1 : 0) : x - y));
  if (shape === 'reversed') return up.reverse();
  if (shape === 'peak') return [...up.filter((_, i) => i % 2 === 0), ...up.filter((_, i) => i % 2).reverse()];
  if (shape === 'nearly') {
    for (let k = Math.ceil(len / 100); k > 0; k--) {
      const i = Math.floor(rand() * len);
      const j = Math.floor(rand() * len);
      [up[i], up[j]] = [up[j], up[i]];
    }
  }
  return up;
}

/**
 * @param seed gives other random values for the same n
 * @param shape one of SHAPES, applied to every list in the template
 */
export function expandTemplate(template, n, seed = 0, shape = 'random') {
  const rand = rng(0x9e3779b9 ^ n ^ Math.imul(seed, 0x85ebca6b));
  const between = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const count = (expr) => {
    const c = Math.floor(number(expr, n));
    if (c < 0 || c > MAX_ITEMS) throw new Error(`Cannot generate ${c} items; the limit is ${MAX_ITEMS}.`);
    return c;
  };
  const list = (len, make) => Array.from({ length: len }, make);
  const shaped = (values, unique = false) => arrange(values, shape, rand, unique);
  const range = (lo, hi) => {
    const r = [Math.ceil(number(lo ?? '1', n)), Math.floor(number(hi ?? '1000000', n))];
    if (r[0] > r[1]) throw new Error(`The range ${r[0]} to ${r[1]} is empty.`);
    return r;
  };

  const make = {
    ints: (len, lo, hi) => {
      const [a, b] = range(lo, hi);
      return shaped(list(count(len), () => between(a, b))).join(' ');
    },
    lines: (len, lo, hi) => {
      const [a, b] = range(lo, hi);
      return shaped(list(count(len), () => between(a, b))).join('\n');
    },
    int: (lo, hi) => {
      const [a, b] = range(lo, hi);
      return String(between(a, b));
    },
    floats: (len, lo = '0', hi = '1') => {
      const a = number(lo, n);
      const b = number(hi, n);
      return shaped(list(count(len), () => a + rand() * (b - a))).map((x) => x.toFixed(6)).join(' ');
    },
    perm: (len) => {
      const p = list(count(len), (_, i) => i + 1);
      for (let i = p.length - 1; i > 0; i--) {
        const j = between(0, i);
        [p[i], p[j]] = [p[j], p[i]];
      }
      return shaped(p, true).join(' ');
    },
    string: (len, alphabet = 'abcdefghijklmnopqrstuvwxyz') =>
      shaped(list(count(len), () => alphabet[between(0, alphabet.length - 1)])).join(''),
    grid: (rows, cols, lo, hi) => {
      const [a, b] = range(lo, hi);
      const c = count(cols);
      if (count(rows) * c > MAX_ITEMS) throw new Error(`Cannot generate a grid that large; the limit is ${MAX_ITEMS} cells.`);
      const cells = shaped(list(count(rows) * c, () => between(a, b)));
      return list(count(rows), (_, i) => cells.slice(i * c, i * c + c).join(' ')).join('\n');
    },
  };

  const text = template.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (whole, body) => {
    const [name, ...args] = body.split(/\s+/);
    if (Object.hasOwn(make, name)) {
      const needed = name === 'int' ? 0 : name === 'grid' ? 2 : 1;
      if (args.length < needed) throw new Error(`${whole} is missing its size, for example {{${name} n${name === 'grid' ? ' n' : ''}}}.`);
      return make[name](...args);
    }
    if (args.length === 0) {
      try {
        return String(Math.floor(number(name, n)));
      } catch {
        // fall through to the clearer message below
      }
    }
    throw new Error(`Unknown generator ${whole}. Available: n, ${Object.keys(make).join(', ')}.`);
  });
  if (text.length > MAX_BYTES) throw new Error('The generated input is larger than 64 MB.');
  return text;
}

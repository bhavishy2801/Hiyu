// Which change made it faster? Splits the difference between two versions of a program into
// separate changes, builds every mix of them, and shares the speedup out between them.
import { rankBuilds } from './lab.js';
import { strip } from './metrics.js';
import { Failure } from './session.js';
import { median, rng, speedup, stdev } from './stats.js';

/** Every mix is built, so n changes take 2^n builds. */
export const MAX_CHANGES = { cloud: 3, local: 4 };
const MAX_CELLS = 16_000_000;
/**
 * Smaller effects are not credited to a change. Two builds of equal code can differ by a few
 * percent just by where things land in memory, and more rounds do not average that out.
 */
export const CREDIT = { cloud: 1.1, local: 1.05 };
const SHOWN = 60; // lines per side of one change

const COMMENT = /^(\/\/|\/\*|\*|#|--|;|%|\(\*|\{-?)/;
/** Lines that match by accident, such as a lone brace, do not separate two changes. */
const FILLER = /^[\s{}()[\];,]*$|^\s*(end|else|begin|done|fi)\s*;?\s*$/;

const linesOf = (code) => code.replace(/\r\n?/g, '\n').split('\n');

/** The differing stretches of two lists of lines: a[a0..a1) was replaced by b[b0..b1). */
export function diffLines(a, b) {
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let tail = 0;
  while (tail < a.length - top && tail < b.length - top && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - top - tail;
  const m = b.length - top - tail;
  if (!n && !m) return [];
  if ((n + 1) * (m + 1) > MAX_CELLS) throw new Failure('setup', 'The programs differ in too many lines to take the changes apart.');
  // Longest common subsequence, from the end so that it can be read from the start.
  const w = m + 1;
  const best = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i * w + j] = a[top + i] === b[top + j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
    }
  }
  const out = [];
  let open = null;
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[top + i] === b[top + j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (!open) out.push((open = { a0: top + i, a1: top + i, b0: top + j, b1: top + j }));
    if (j >= m || (i < n && best[(i + 1) * w + j] >= best[i * w + j + 1])) open.a1 = top + ++i;
    else open.b1 = top + ++j;
  }
  return out;
}

/** Changes as lists of stretches, at most `most` of them, plus the ones that only touch comments. */
export function splitChanges(codeA, codeB, language, most) {
  const a = linesOf(codeA);
  const b = linesOf(codeB);
  const bare = { a: linesOf(strip(a.join('\n'), language)), b: linesOf(strip(b.join('\n'), language)) };
  const idle = (raw, clean, from, to) => {
    for (let i = from; i < to; i++) if (raw[i].trim() && !(COMMENT.test(raw[i].trim()) && !clean[i]?.trim())) return false;
    return true;
  };
  const cosmetic = [];
  const groups = [];
  for (const d of diffLines(a, b)) {
    if (idle(a, bare.a, d.a0, d.a1) && idle(b, bare.b, d.b0, d.b1)) {
      cosmetic.push(d);
      continue;
    }
    const before = groups.at(-1)?.at(-1);
    if (before && a.slice(before.a1, d.a0).every((l) => FILLER.test(l))) groups.at(-1).push(d);
    else groups.push([d]);
  }
  // Too many to try every mix: join the closest neighbours.
  while (groups.length > most) {
    let at = 1;
    const gap = (i) => groups[i][0].a0 - groups[i - 1].at(-1).a1;
    for (let i = 2; i < groups.length; i++) if (gap(i) < gap(at)) at = i;
    groups[at - 1].push(...groups.splice(at, 1)[0]);
  }
  return { a, b, groups, cosmetic };
}

/** The reference with some of the changes made; comments always follow the candidate. */
export function mix({ a, b, groups, cosmetic }, mask) {
  const use = [...cosmetic, ...groups.filter((_, i) => mask & (1 << i)).flat()].sort((x, y) => x.a0 - y.a0 || x.b0 - y.b0);
  const out = [];
  let at = 0;
  for (const d of use) {
    out.push(...a.slice(at, d.a0), ...b.slice(d.b0, d.b1));
    at = d.a1;
  }
  return out.concat(a.slice(at)).join('\n');
}

/** Every way to put n things into groups, as lists of bit masks, the finest first. */
export function partitions(n) {
  let all = [[]];
  for (let i = 0; i < n; i++) all = all.flatMap((p) => [...p.map((_, k) => p.map((m, j) => (j === k ? m | (1 << i) : m))), [...p, 1 << i]]);
  return all.sort((x, y) => y.length - x.length);
}

const union = (blocks, pick) => blocks.reduce((m, block, i) => (pick & (1 << i) ? m | block : m), 0);
const every = (blocks) => Array.from({ length: 1 << blocks.length }, (_, pick) => union(blocks, pick));

/**
 * Each block's share of the speedup: how much it saves on average over all orders in which the
 * changes could have been made (its Shapley value, on a logarithmic scale). The shares multiply
 * to exactly the whole speedup.
 * @param {(mask: number) => number} time  how long each mix takes
 */
export function shares(blocks, time) {
  const m = blocks.length;
  const factorial = (x) => (x < 2 ? 1 : x * factorial(x - 1));
  const logs = Array.from({ length: 1 << m }, (_, pick) => Math.log(time(union(blocks, pick))));
  return blocks.map((_, i) => {
    let sum = 0;
    for (let pick = 0; pick < 1 << m; pick++) {
      if (pick & (1 << i)) continue;
      const size = pick.toString(2).replaceAll('0', '').length;
      sum += ((factorial(size) * factorial(m - size - 1)) / factorial(m)) * (logs[pick] - logs[pick | (1 << i)]);
    }
    return Math.exp(sum);
  });
}

/** Two-sided 99% points of Student's t, for 2, 3, 4... degrees of freedom. */
const T99 = [9.92, 5.84, 4.6, 4.03, 3.71, 3.5, 3.36, 3.25, 3.17, 3.11, 3.05, 3.01, 2.98];

/**
 * Shares of the median times, with 99% intervals: several changes are judged at once, often after
 * few rounds, and calling a harmless change slow is worse than calling a small effect unclear.
 * The spread comes from drawing whole rounds, as in speedup().
 */
export function credit(blocks, times, least) {
  const rounds = Math.min(...every(blocks).map((mask) => times.get(mask).length));
  const of = (picked) => shares(blocks, (mask) => median(picked.map((r) => times.get(mask)[r])));
  const all = Array.from({ length: rounds }, (_, r) => r);
  const rand = rng(42);
  const draws = Array.from({ length: 1000 }, () => of(all.map(() => Math.floor(rand() * rounds))));
  const wide = (T99[rounds - 3] ?? (rounds < 3 ? 9.92 : 2.8)) * Math.sqrt(rounds / Math.max(1, rounds - 1));
  return of(all).map((value, i) => {
    const reach = Math.exp(wide * stdev(draws.map((d) => Math.log(d[i]))));
    const low = value / reach;
    const high = value * reach;
    return { value, low, high, verdict: low > 1 && value > least ? 'faster' : high < 1 && value < 1 / least ? 'slower' : 'same' };
  });
}

export async function runBlame(request, emit, signal) {
  const { a, b } = request;
  if (!a?.code?.trim() || !b?.code?.trim()) throw new Failure('setup', 'Both programs need some code first.');
  if (a.language !== b.language) throw new Failure('setup', 'This works for two versions of one program, so both sides need the same language.');
  const place = request.cloud ? 'cloud' : 'local';
  const split = splitChanges(a.code, b.code, b.language, MAX_CHANGES[place]);
  const n = split.groups.length;
  if (!n) throw new Failure('setup', 'The two programs are the same, apart from comments and blank lines. Change the candidate first.');
  // The untouched reference and the finished candidate come first: they are needed in any case.
  const full = (1 << n) - 1;
  const masks = [0, full, ...Array.from({ length: full }, (_, i) => i).slice(1)];
  const variants = masks.map((mask) => ({ ...b, code: mask === full ? b.code : mix(split, mask) }));
  // A shared machine is too noisy for the few rounds of the quick setting.
  const settings = { ...request.settings, ...(request.cloud && request.settings?.effort === 'quick' ? { effort: 'standard' } : {}) };
  const ranked = await rankBuilds({ ...request, settings, which: 'b', variants }, 1 << MAX_CHANGES.local, emit, signal);

  const row = new Map(ranked.rows.map((r, i) => [masks[i], r]));
  for (const [mask, side, who] of [[0, 'a', 'reference'], [full, 'b', 'candidate']]) {
    const r = row.get(mask);
    if (r.status === 'ok') continue;
    if (r.status === 'differs') throw new Failure('setup', 'The two programs print different answers. Use Test to see where, and come back once they agree.');
    throw new Failure(r.status === 'compile' ? 'compile' : 'runtime', `The ${who} ${r.status === 'compile' ? 'did not compile' : 'failed'} with the candidate’s build settings. ${r.note}`, { side, log: r.log });
  }
  if (ranked.rows.some((r) => r.status === 'skipped')) throw new Failure('runtime', 'The cloud machine ran out of time before every mix was built. Try again, or use a smaller input.', { slow: true });

  // Some changes only work together. Use the finest grouping of which every mix is a working program.
  const works = (mask) => row.get(mask).status === 'ok';
  const blocks = partitions(n).find((p) => every(p).every(works));
  const times = new Map(masks.map((mask) => [mask, row.get(mask).times]));
  const parts = credit(blocks, times, CREDIT[place]).map((share, i) => {
    const members = split.groups.filter((_, g) => blocks[i] & (1 << g));
    const program = (mask) => row.get(mask).twin ?? masks.indexOf(mask);
    const others = every(blocks).filter((mask) => !(mask & blocks[i]));
    return {
      share,
      identical: others.every((mask) => program(mask) === program(mask | blocks[i])),
      joined: members.length,
      pieces: members.flat().sort((x, y) => x.b0 - y.b0).map((d) => ({
        lineA: d.a0 + 1,
        lineB: d.b0 + 1,
        removed: split.a.slice(d.a0, Math.min(d.a1, d.a0 + SHOWN)),
        added: split.b.slice(d.b0, Math.min(d.b1, d.b0 + SHOWN)),
        more: Math.max(0, d.a1 - d.a0 - SHOWN) + Math.max(0, d.b1 - d.b0 - SHOWN),
      })),
    };
  });

  // The candidate without the changes that bring nothing was measured too.
  const keep = blocks.reduce((m, block, i) => (parts[i].share.verdict === 'faster' ? m | block : m), 0);
  const lean = keep && keep !== full ? speedup(times.get(full), times.get(keep)) : null;
  return {
    id: ranked.id,
    cloud: ranked.cloud,
    rounds: ranked.rounds,
    inputs: ranked.inputs,
    builds: masks.length,
    total: speedup(times.get(0), times.get(full)),
    ms: { a: row.get(0).medianMs, b: row.get(full).medianMs },
    parts,
    broken: masks.filter((m) => !works(m)).length,
    credit: CREDIT[place],
    simpler: lean && lean.verdict !== 'slower' && lean.value > 1 / CREDIT.cloud ? { code: mix(split, keep), speed: speedup(times.get(0), times.get(keep)), drops: blocks.filter((block) => !(block & keep)).length } : null,
  };
}

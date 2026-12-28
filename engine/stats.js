// Statistics used to turn repeated runs into a claim.

export function quantile(values, q) {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export const median = (v) => quantile(v, 0.5);
export const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;

export function stdev(v) {
  if (v.length < 2) return 0;
  const m = mean(v);
  return Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1));
}

export function summarize(v) {
  const m = mean(v);
  return {
    n: v.length,
    median: median(v),
    mean: m,
    min: Math.min(...v),
    max: Math.max(...v),
    p95: quantile(v, 0.95),
    stdev: stdev(v),
    cv: m > 0 ? stdev(v) / m : 0,
  };
}

/** Small deterministic generator, so the same samples always give the same interval. */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Speedup of b over a (time a / time b), with a 95% bootstrap interval.
 * a[i] and b[i] were measured back to back, so rounds are resampled as pairs: anything
 * that slowed the whole machine during a round cancels out.
 * Optional startup samples are subtracted from both, and resampled as well.
 */
export function speedup(a, b, startup) {
  const estimate = (ia, sa, sb) => {
    const ta = median(ia.map((i) => a[i])) - (startup ? median(sa) * startup.perRound : 0);
    const tb = median(ia.map((i) => b[i])) - (startup ? median(sb) * startup.perRound : 0);
    return ta / tb;
  };
  const all = a.map((_, i) => i);
  const value = estimate(all, startup?.a, startup?.b);
  const rand = rng(42);
  const pick = (list) => list.map(() => list[Math.floor(rand() * list.length)]);
  const draws = [];
  for (let i = 0; i < 2000; i++) {
    const r = estimate(pick(all), startup && pick(startup.a), startup && pick(startup.b));
    if (Number.isFinite(r) && r > 0) draws.push(r);
  }
  const low = draws.length ? quantile(draws, 0.025) : value;
  const high = draws.length ? quantile(draws, 0.975) : value;
  // Under 1% is within what alignment and frequency scaling do to identical programs.
  const verdict = low > 1 && value > 1.01 ? 'faster' : high < 1 && value < 0.99 ? 'slower' : 'same';
  return { value, low, high, verdict };
}

/** Least-squares fit of log(time) against log(n): time grows like n^slope. */
export function growth(points) {
  const usable = points.filter((p) => p.n > 0 && p.ms > 0);
  if (new Set(usable.map((p) => p.n)).size < 3) return null;
  const xs = usable.map((p) => Math.log(p.n));
  const ys = usable.map((p) => Math.log(p.ms));
  const mx = mean(xs);
  const my = mean(ys);
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
  const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx;
  const sse = xs.reduce((s, x, i) => s + (ys[i] - (my + slope * (x - mx))) ** 2, 0);
  const sst = ys.reduce((s, y) => s + (y - my) ** 2, 0);
  return { exponent: slope, r2: sst > 0 ? 1 - sse / sst : 0, points: usable.length };
}

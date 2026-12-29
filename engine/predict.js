// Estimates run times beyond the sizes that were measured, from a scaling test.

/** @param {{points:object[], a:object|null, b:object|null}} scaling  @param {{a:number,b:number}} startup */
export function model(scaling, startup, side) {
  const fit = scaling[side];
  if (!fit) return null;
  const last = scaling.points.at(-1);
  const own = last[side] - startup[side];
  if (!(own > 0)) return null;
  // Anchored at the largest size, which is the least noisy one.
  return (n) => startup[side] + own * (n / last.n) ** fit.exponent;
}

/** The input size at which the two programs take equally long, if there is one nearby. */
export function crossover(scaling, startup) {
  const a = model(scaling, startup, 'a');
  const b = model(scaling, startup, 'b');
  if (!a || !b || Math.abs(scaling.a.exponent - scaling.b.exponent) < 0.15) return null;
  const gap = (x) => a(10 ** x) - b(10 ** x);
  const lo = Math.max(0, Math.log10(scaling.points[0].n) - 2);
  const hi = Math.log10(scaling.points.at(-1).n) + 2;
  const steps = 400;
  for (let i = 0; i < steps; i++) {
    let x = lo + ((hi - lo) * i) / steps;
    let y = lo + ((hi - lo) * (i + 1)) / steps;
    if (Math.sign(gap(x)) === Math.sign(gap(y)) || gap(x) === 0) continue;
    for (let k = 0; k < 40; k++) {
      const m = (x + y) / 2;
      if (Math.sign(gap(m)) === Math.sign(gap(x))) x = m;
      else y = m;
    }
    return { n: Math.round(10 ** x), fasterAbove: gap(hi) > 0 ? 'b' : 'a' };
  }
  return null;
}

/** What a measured exponent looks like in big-O terms. Timing cannot tell n from n log n. */
export function growthName(exponent) {
  if (exponent < 0.2) return 'nearly constant';
  if (exponent < 0.8) return 'less than linear';
  if (exponent <= 1.2) return 'like n or n log n';
  if (exponent < 1.8) return 'between n and n²';
  if (exponent <= 2.2) return 'like n²';
  if (exponent < 2.8) return 'between n² and n³';
  if (exponent <= 3.2) return 'like n³';
  return 'steeper than n³';
}

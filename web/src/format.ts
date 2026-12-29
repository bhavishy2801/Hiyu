import type { Result } from './types';

const sig = (v: number, digits = 3) => {
  if (v === 0) return '0';
  const decimals = Math.max(0, digits - 1 - Math.floor(Math.log10(Math.abs(v))));
  return v.toFixed(Math.min(decimals, 3));
};

export const ms = (v: number) => (v >= 999.5 ? `${sig(v / 1000)} s` : `${sig(v)} ms`);

/** For estimates, which can be far longer than anything measured. */
export function duration(v: number) {
  if (v < 120_000) return ms(v);
  for (const [size, name] of [[31_557_600_000, 'years'], [86_400_000, 'days'], [3_600_000, 'hours']] as const) if (v >= size * 1.5) return `${v / size >= 1e6 ? (v / size).toExponential(1).replace('e+', ' × 10^') : count(Number((v / size).toPrecision(3)))} ${name}`;
  return `${sig(v / 60_000)} minutes`;
}

export function bytes(v: number) {
  if (v < 1024) return `${Math.round(v)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    v /= 1024;
    i++;
  } while (v >= 999.5 && i < units.length - 1);
  return `${sig(v)} ${units[i]}`;
}

export function count(v: number) {
  if (v < 10_000) return Number.isInteger(v) ? v.toLocaleString('en-US') : sig(v);
  const units = ['K', 'M', 'B', 'T'];
  let i = -1;
  do {
    v /= 1000;
    i++;
  } while (v >= 999.5 && i < units.length - 1);
  return `${sig(v)}${units[i]}`;
}

export const times = (r: number) => `${r >= 1000 ? Math.round(r).toLocaleString('en-US') : r >= 100 ? Math.round(r) : r >= 10 ? r.toFixed(1) : r.toFixed(2)}×`;

export function value(v: number, unit: string) {
  if (unit === 'ms') return ms(v);
  if (unit === 'bytes') return bytes(v);
  if (unit === 'percent') return `${(v * 100).toFixed(1)}%`;
  if (unit === 'exponent') return `n^${v.toFixed(2)}`;
  if (unit === 'x') return v.toFixed(2);
  return count(v);
}

/** Every rated metric is "lower is better", so "less" and "more" always read correctly. */
export function change(ratio: number) {
  if (ratio > 0.98 && ratio < 1.02) return { tone: 'even' as const, text: 'about equal' };
  return ratio > 1 ? { tone: 'good' as const, text: `${times(ratio)} less` } : { tone: 'bad' as const, text: `${times(1 / ratio)} more` };
}

export const describeSide = (s: Result['sides']['a']) =>
  [s.languageLabel, s.toolchain, s.standard && !s.toolchain.startsWith(s.standard) ? s.standard : '', s.mode === 'Default' ? '' : s.mode, s.flags].filter(Boolean).join(' · ');

export function markdownReport(r: Result) {
  const t = r.speed.total;
  const head = t.verdict === 'same' ? 'No measurable difference' : t.verdict === 'faster' ? `Candidate is ${times(t.value)} faster` : `Candidate is ${times(1 / t.value)} slower`;
  const cell = (s: string) => s.replaceAll('|', '\\|');
  return [
    `# ${head}`,
    '',
    `Speedup ${times(t.value)}, 95% interval ${times(t.low)} to ${times(t.high)}, over ${r.settings.rounds} paired rounds. Outputs matched on ${r.checked} input${r.checked === 1 ? '' : 's'}.`,
    '',
    `- Reference: ${describeSide(r.sides.a)}`,
    `- Candidate: ${describeSide(r.sides.b)}`,
    `- Machine: ${r.system.cpu}, ${r.system.threads} threads, ${r.system.os}${r.cloud ? '. Shared cloud machine, compared by processor time' : ''}`,
    '',
    '| Metric | Reference | Candidate | Change |',
    '|---|---:|---:|---|',
    ...r.metrics.map((m) => `| ${cell(m.label)} | ${value(m.a, m.unit)} | ${value(m.b, m.unit)} | ${m.ratio ? change(m.ratio).text : ''} |`),
    ...(r.scaling ? ['', '| n | Reference | Candidate | Speedup |', '|---:|---:|---:|---:|', ...r.scaling.points.map((p) => `| ${p.n} | ${ms(p.a)} | ${ms(p.b)} | ${times(p.speedup)} |`)] : []),
    ...(r.insights.length ? ['', ...r.insights.map((i) => `- **${i.title}.** ${i.text}`)] : []),
    '',
  ].join('\n');
}

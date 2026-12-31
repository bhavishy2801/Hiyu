import { useState } from 'react';
import { crossover, growthName, model } from '../../engine/predict.js';
import { duration, times } from './format';
import type { Result } from './types';

export const parseCount = (t: string) => {
  const m = /^(\d+(?:\.\d+)?)(?:e(\d+)|([kmb]))?$/i.exec(t.replace(/[\s,_]/g, ''));
  const n = m ? Number(m[1]) * 10 ** (m[2] ? Number(m[2]) : m[3] ? { k: 3, m: 6, b: 9 }[m[3].toLowerCase()]! : 0) : NaN;
  return n >= 1 && n <= 1e12 ? Math.round(n) : null;
};

/** Carries the measured growth on to sizes that were not run. */
export function Predict({ result }: { result: Result }) {
  const scaling = result.scaling!;
  const largest = scaling.points.at(-1)!.n;
  const [text, setText] = useState((largest * 10).toLocaleString('en-US'));
  const at = { a: model(scaling, result.startup, 'a'), b: model(scaling, result.startup, 'b') };
  if (!at.a && !at.b) return null;
  const n = parseCount(text);
  const cross = crossover(scaling, result.startup);
  return (
    <div className="predict">
      <label className="field"><span>Estimate for n =</span><input value={text} inputMode="numeric" aria-invalid={n === null} onChange={(e) => setText(e.target.value)} /></label>
      <dl aria-live="polite">
        {(['a', 'b'] as const).map((s) => <div key={s}><dt><i className={`swatch ${s}`} />{s === 'a' ? 'Reference' : 'Candidate'}</dt><dd>{n && at[s] ? duration(at[s](n)) : '–'}</dd></div>)}
        <div><dt>Speedup</dt><dd>{n && at.a && at.b ? times(at.a(n) / at.b(n)) : '–'}</dd></div>
      </dl>
      <p className="hint">
        {n === null ? 'Enter a size such as 50,000, 2M or 1e9. ' : ''}
        {(['a', 'b'] as const).filter((s) => scaling[s]).map((s) => `The ${s === 'a' ? 'reference' : 'candidate'} grows ${growthName(scaling[s]!.exponent)}.`).join(' ')}
        {(['a', 'b'] as const).filter((s) => !at[s]).map((s) => ` The ${s === 'a' ? 'reference' : 'candidate'} finished too quickly to estimate; try larger sizes.`)}
        {cross && ` The two should take equally long near n = ${cross.n.toLocaleString('en-US')}; above that, the ${cross.fasterAbove === 'a' ? 'reference' : 'candidate'} is faster.`}
        {` This assumes the growth measured up to n = ${largest.toLocaleString('en-US')} continues, so trust it less the further you go.`}
      </p>
    </div>
  );
}

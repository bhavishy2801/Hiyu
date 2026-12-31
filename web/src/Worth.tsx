import { useState } from 'react';
import { duration } from './format';
import { parseCount } from './Predict';
import { loadWorth, saveWorth } from './store';
import type { Result } from './types';

const YEAR = 365.25;

/** What the measured difference adds up to when the program runs many times. */
export function Worth({ result }: { result: Result }) {
  const [text, setText] = useState(loadWorth);
  const saved = result.stats.a.median - result.stats.b.median;
  if (result.speed.total.verdict === 'same') return null;
  const change = (p: Partial<typeof text>) => {
    const next = { ...text, ...p };
    setText(next);
    saveWorth(next);
  };
  const runs = parseCount(text.runs);
  const hours = /^\d+(\.\d+)?$/.test(text.hours.trim()) ? Number(text.hours) : null;
  const yearly = runs ? Math.abs(saved) * runs * YEAR : null;
  const days = runs && hours !== null && saved > 0 ? (hours * 3_600_000) / (saved * runs) : null;
  const unit = result.cloud ? 'processor time' : 'running time';
  return (
    <section>
      <h3>Is it worth it?</h3>
      <div className="predict worth">
        <div className="field-row">
          <label className="field"><span>Runs per day</span><input value={text.runs} inputMode="numeric" aria-invalid={!runs} onChange={(e) => change({ runs: e.target.value })} /></label>
          <label className="field"><span>Hours it took you</span><input value={text.hours} inputMode="decimal" aria-invalid={hours === null} onChange={(e) => change({ hours: e.target.value })} /></label>
        </div>
        <dl aria-live="polite">
          <div><dt>{saved > 0 ? 'Saves per year' : 'Costs per year'}</dt><dd>{yearly ? duration(yearly) : '–'}</dd></div>
          {saved > 0 && <div><dt>Pays back after</dt><dd>{days === null ? '–' : days < 1 ? 'less than a day' : days < 60 ? `${Math.round(days)} ${Math.round(days) === 1 ? 'day' : 'days'}` : days < 2 * YEAR ? `${Math.round(days / 30.44)} months` : `${Math.round(days / YEAR).toLocaleString('en-US')} years`}</dd></div>}
        </dl>
        <p className="hint">Total {unit} at the sizes tested here. {!runs ? 'Enter a number of runs such as 5,000 or 2M. ' : ''}{saved > 0 && 'It pays back once it has saved as much time as you spent on it.'}</p>
      </div>
    </section>
  );
}

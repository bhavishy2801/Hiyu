import { Fragment, useState } from 'react';
import { Legend, Race, RoundsChart, ScalingChart } from './charts';
import { bytes, change, describeSide, markdownReport, ms, times, value } from './format';
import { drawCard } from './card';
import { Predict } from './Predict';
import { Worth } from './Worth';
import { loadWeights, saveWeights, type Weights } from './store';
import type { Metric, Result } from './types';
import { download, Icon, Segmented } from './ui';

function Scorecard({ metrics }: { metrics: Metric[] }) {
  const span = Math.max(1, ...metrics.map((m) => (m.ratio ? Math.abs(Math.log2(m.ratio)) : 0)));
  let group = '';
  return (
    <table className="scorecard">
      <thead>
        <tr><th scope="col">Measure</th><th scope="col">Reference</th><th scope="col">Candidate</th><th scope="col" className="bar-head"><span>worse</span><span>better</span></th><th scope="col">Candidate uses</th></tr>
      </thead>
      <tbody>
        {metrics.map((m) => {
          const c = m.ratio ? change(m.ratio) : null;
          const size = m.ratio ? (Math.abs(Math.log2(m.ratio)) / span) * 50 : 0;
          const header = m.group !== group;
          group = m.group;
          return (
            <Fragment key={m.key}>
              {header && <tr className="group"><th colSpan={5} scope="colgroup">{m.group}</th></tr>}
              <tr>
                <th scope="row" title={m.note}>{m.label}</th>
                <td>{value(m.a, m.unit)}</td>
                <td>{value(m.b, m.unit)}</td>
                <td className="bar">{c && <span><i className={c.tone} style={m.ratio! > 1 ? { left: '50%', width: `${size}%` } : { right: '50%', width: `${size}%` }} /></span>}</td>
                <td className={`change ${c?.tone ?? ''}`}>{c?.text ?? '–'}</td>
              </tr>
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

const PARTS = [['time', 'Time'], ['cpu', 'CPU'], ['memory', 'Memory']] as const;

const partsOf = (r: Result) => PARTS.filter(([k]) => k !== 'cpu' || !r.cloud); // in the cloud, time already is CPU time

function Overall({ result, basis }: { result: Result; basis: 'total' | 'compute' }) {
  const [weights, setWeights] = useState<Weights>(loadWeights);
  const ratios: Record<keyof Weights, number | null> = { time: basis === 'compute' ? result.score.compute : result.score.time, cpu: result.score.cpu, memory: result.score.memory };
  const parts = partsOf(result);
  const used = parts.filter(([k]) => ratios[k] && weights[k] > 0);
  const sum = used.reduce((s, [k]) => s + weights[k], 0);
  const score = sum ? Math.exp(used.reduce((s, [k]) => s + weights[k] * Math.log(ratios[k]!), 0) / sum) : null;
  const even = score !== null && score > 0.98 && score < 1.02;
  return (
    <section>
      <h3>Overall optimization</h3>
      <p className="overall">
        <strong>{score === null ? '–' : times(score >= 1 ? score : 1 / score)}</strong>
        <span>{score === null ? 'Give at least one part some weight.' : even ? 'about equal overall' : score > 1 ? 'better overall' : 'worse overall'}</span>
      </p>
      <div className="weights">
        {parts.map(([k, label]) => (
          <label key={k}>
            <span>{label}</span>
            <input type="range" min={0} max={100} step={5} value={weights[k]} onChange={(e) => {
              const next = { ...weights, [k]: Number(e.target.value) };
              setWeights(next);
              saveWeights(next);
            }} />
            <output>{sum && weights[k] && ratios[k] ? `${Math.round((weights[k] / sum) * 100)}%` : '0%'}</output>
            <b>{ratios[k] ? times(ratios[k]!) : '–'}</b>
          </label>
        ))}
      </div>
      <p className="hint">The weighted average of the improvements in {result.cloud ? 'processor time' : 'time, CPU time'} and peak memory. Move the sliders to match what matters to you.</p>
    </section>
  );
}

export function Results({ result, stale, onExplain }: { result: Result; stale: boolean; onExplain?: () => void }) {
  const [basis, setBasis] = useState<'total' | 'compute'>('total');
  const [copied, setCopied] = useState(false);
  const use = basis === 'compute' && result.speed.compute ? 'compute' : 'total';
  const r = use === 'compute' ? result.speed.compute! : result.speed.total;
  const n = result.cases.length;
  const off = (s: 'a' | 'b') => (use === 'compute' ? result.startup[s] * n : 0);
  const shown = { a: result.rounds.a.map((v) => Math.max(0, v - off('a'))), b: result.rounds.b.map((v) => Math.max(0, v - off('b'))) };
  const time = { a: result.stats.a.median - off('a'), b: result.stats.b.median - off('b') };
  const unit = result.cloud ? 'processor time' : 'time';
  const slower = r.verdict === 'slower';
  const shownRatio = slower ? 1 / r.value : r.value;
  const saved = Math.abs(1 - 1 / r.value) * 100;

  return (
    <div className="results">
      {stale && <p className="stale"><Icon name="info" />The code or inputs have changed since this test.</p>}
      <div className="hero">
        <div className="verdict">
          <p className={`big ${r.verdict}`}>
            {r.verdict === 'same' ? <>No clear<br />difference</> : <><span className="figure">{times(shownRatio)}</span> {r.verdict}</>}
          </p>
          <p className="lead">
            {r.verdict === 'same'
              ? `Measured ratio ${times(r.value)}, which is within the noise.`
              : slower
                ? r.value <= 0.5
                  ? `The candidate takes ${times(1 / r.value)} the ${unit} of the reference.`
                  : `The candidate takes ${saved.toFixed(0)}% more ${unit} than the reference.`
                : `The candidate takes ${saved.toFixed(saved > 99 ? 2 : saved > 90 ? 1 : 0)}% less ${unit} than the reference.`}
          </p>
          <dl>
            <div><dt>95% interval</dt><dd>{slower ? `${times(1 / r.high)} to ${times(1 / r.low)}` : `${times(r.low)} to ${times(r.high)}`}</dd></div>
            <div><dt>Rounds won</dt><dd>{result.wins} of {result.settings.rounds}</dd></div>
            <div><dt>Outputs</dt><dd>match on {result.checked === 1 ? '1 input' : `all ${result.checked} inputs`}{result.expected ? ', as expected' : ''}</dd></div>
          </dl>
          {onExplain && r.verdict !== 'same' && <button type="button" className="text-button outlined" onClick={onExplain}><Icon name="search" size={14} />Which change did this?</button>}
        </div>
        <div className="hero-race">
          <Segmented label="What to time" value={use} onChange={setBasis} options={[
            { value: 'total', label: 'Whole program', title: 'Everything the process does, from start to exit' },
            { value: 'compute', label: 'Without startup', disabled: !result.speed.compute, title: result.speed.compute ? 'Minus the time an empty program takes' : 'The programs finish too quickly to separate from startup' },
          ]} />
          <Race key={result.id + use} a={time.a} b={time.b} labelA={describeSide(result.sides.a)} labelB={describeSide(result.sides.b)} rounds={shown} />
          {result.cloud && <p className="hint">These are processor times: the work each program does, without the time it waits for the shared cloud machine.</p>}
        </div>
      </div>

      <div className="columns">
        <div>
          <section>
            <h3>Side by side</h3>
            <Scorecard metrics={result.metrics} />
          </section>
          {n > 1 && (
            <section>
              <h3>By input</h3>
              <table className="plain">
                <thead><tr><th scope="col">Input</th><th scope="col">Size</th><th scope="col">Reference</th><th scope="col">Candidate</th><th scope="col">Speedup</th></tr></thead>
                <tbody>{result.cases.map((c, i) => <tr key={i}><th scope="row">{c.name}</th><td>{bytes(c.inputBytes)}</td><td>{ms(c.a)}</td><td>{ms(c.b)}</td><td>{times(c.speedup)}</td></tr>)}</tbody>
              </table>
            </section>
          )}
        </div>
        <div>
          <Overall result={result} basis={use} />
          <Worth result={result} />
          {result.insights.length > 0 && (
            <section>
              <h3>What stands out</h3>
              <ul className="insights">{result.insights.map((i) => <li key={i.title} className={i.tone}><Icon name={i.tone === 'good' ? 'check' : i.tone} /><div><strong>{i.title}</strong><p>{i.text}</p></div></li>)}</ul>
            </section>
          )}
          {result.scaling && (
            <section>
              <div className="chart-head"><h3>Time as inputs grow</h3><Legend /></div>
              <ScalingChart scaling={result.scaling} />
              <p className="hint">
                Input size n across, time up, both logarithmic.{' '}
                {result.scaling.a || result.scaling.b
                  ? (['a', 'b'] as const).map((s) => `${s === 'a' ? 'Reference' : 'Candidate'}: ${result.scaling![s] ? `about n^${result.scaling![s]!.exponent.toFixed(2)}` : 'too quick to fit'}`).join('. ') + '.'
                  : 'Too few sizes ran long enough to estimate a growth rate.'}
              </p>
              <Predict result={result} />
              <table className="plain">
                <thead><tr><th scope="col">n</th><th scope="col">Reference</th><th scope="col">Candidate</th><th scope="col">Speedup</th></tr></thead>
                <tbody>{result.scaling.points.map((p) => <tr key={p.n}><th scope="row">{p.n.toLocaleString('en-US')}</th><td>{ms(p.a)}</td><td>{ms(p.b)}</td><td>{times(p.speedup)}</td></tr>)}</tbody>
              </table>
            </section>
          )}
          <section>
            <div className="chart-head"><h3>Every round</h3><Legend /></div>
            <RoundsChart rounds={result.rounds} />
          </section>
        </div>
      </div>

      <footer className="results-foot">
        <span>{result.cloud && 'Cloud machine: '}{result.system.cpu}, {result.system.threads} threads. {result.system.os}. {result.settings.rounds} rounds in {(result.durationMs / 1000).toFixed(0)} s.</span>
        <button type="button" className="text-button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(markdownReport(result));
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            download('hiyu-report.md', markdownReport(result), 'text/markdown');
          }
        }}><Icon name={copied ? 'check' : 'copy'} size={14} />{copied ? 'Report copied' : 'Copy report'}</button>
        <button type="button" className="text-button" onClick={async () => download('hiyu-result.png', await drawCard(result))}><Icon name="image" size={14} />Save picture</button>
        <button type="button" className="text-button" onClick={() => download('hiyu-result.json', JSON.stringify(result, null, 2), 'application/json')}><Icon name="save" size={14} />Save data</button>
      </footer>
    </div>
  );
}

import { Template } from './Inputs';
import { SIDE_NAME } from './Pane';
import { DiffView, FailureView } from './Progress';
import { bytes, count } from './format';
import type { FailureEvent, HuntResult, HuntSettings, Job, Place, SideId } from './types';
import { Icon, Num } from './ui';

type Props = {
  settings: HuntSettings;
  place: Place;
  job: Job | null;
  outcome: { result?: HuntResult; failure?: FailureEvent; key: string } | null;
  stale: boolean;
  ready: boolean;
  full: boolean;
  onChange: (p: Partial<HuntSettings>) => void;
  onStart: () => void;
  onKeep: (r: NonNullable<HuntResult['found']>) => void;
  onGo: (side: SideId, line: number, column: number) => void;
};

function Found({ found, full, onKeep }: { found: NonNullable<HuntResult['found']>; full: boolean; onKeep: Props['onKeep'] }) {
  return (
    <>
      <section className="found-input">
        <h4>The input, n = {found.n.toLocaleString('en-US')}</h4>
        <pre>{found.stdin || <em>Empty.</em>}{found.stdinBytes > found.stdin.length && <em>{'\n'}The first part of {bytes(found.stdinBytes)}.</em>}</pre>
        <button type="button" className="text-button outlined" disabled={full} title={full ? 'A test takes at most 50 inputs' : undefined} onClick={() => onKeep(found)}><Icon name="plus" size={14} />Add to the inputs</button>
      </section>
      {found.kind === 'mismatch' && found.diff ? <DiffView diff={found.diff} /> : found.sides.map((s) => (
        <section key={s.side}>
          <h4><i className={`swatch ${s.side}`} />{SIDE_NAME[s.side]}</h4>
          {s.problem ? <p className="error">It failed: {s.problem}.</p> : <pre>{s.stdout || <em>Printed nothing.</em>}</pre>}
          {s.stderr && <pre>{s.stderr}</pre>}
        </section>
      ))}
    </>
  );
}

export function Hunt({ settings: h, place, job, outcome, stale, ready, full, onChange, onStart, onKeep, onGo }: Props) {
  const r = outcome?.result;
  const longest = place === 'cloud' ? 40 : 300;
  const times = [10, 20, 40, 120, 300].filter((s) => s <= longest);
  return (
    <div className="lab">
      <section className="lab-setup">
        <p>Runs both programs on many small random inputs until they disagree or one of them fails.</p>
        <Template label="Input for each size" value={h.template} onChange={(template) => onChange({ template })} />
        <div className="field-row">
          <label className="field"><span>Smallest n</span><Num key={`lo${h.min}`} value={h.min} min={0} max={100000} onChange={(min) => onChange({ min, max: Math.max(min, h.max) })} lazy /></label>
          <label className="field"><span>Largest n</span><Num key={`hi${h.max}`} value={h.max} min={0} max={100000} onChange={(max) => onChange({ max, min: Math.min(max, h.min) })} lazy /></label>
          <label className="field"><span>Search for</span>
            <select className="select" value={times.findLast((t) => t <= h.seconds) ?? times[0]} onChange={(e) => onChange({ seconds: Number(e.target.value) })}>{times.map((t) => <option key={t} value={t}>{t < 60 ? `${t} s` : `${t / 60} min`}</option>)}</select>
          </label>
        </div>
        <button type="button" className="primary" disabled={!ready || Boolean(job)} onClick={onStart}><Icon name="search" size={14} />Search</button>
      </section>
      <div className="lab-result" aria-live="polite">
        {job ? (
          <div className="lab-busy">
            <strong className="tally">{count(job.stage === 'shrink' ? job.found ?? 0 : job.done ?? 0)}</strong>
            <p>{job.stage === 'hunt' ? `inputs tried, now at n = ${(job.n ?? 0).toLocaleString('en-US')}` : job.stage === 'shrink' ? 'inputs tried, and one breaks it. Looking for a smaller one.' : job.stage === 'build' ? 'Building both programs.' : 'Waiting for a cloud machine.'}</p>
          </div>
        ) : outcome?.failure ? <FailureView failure={outcome.failure} onGo={onGo} /> : r ? (
          <>
            {stale && <p className="stale"><Icon name="info" />The code has changed since this search.</p>}
            {r.found ? (
              <>
                <h3>{r.found.kind === 'mismatch' ? 'Found an input where they disagree' : `Found an input where ${r.found.sides.every((s) => s.problem) ? 'both fail' : `the ${r.found.sides[0].problem ? 'reference' : 'candidate'} fails`}`}</h3>
                <p className="hint">It turned up after {r.tried.toLocaleString('en-US')} {r.tried === 1 ? 'input' : 'inputs'}. {r.found.kind === 'mismatch' ? 'Hiyu cannot know which answer is right, but the input should be small enough to work out by hand.' : r.found.sides.every((s) => s.problem) ? 'When both fail, check first that the template matches what the programs read.' : ''}</p>
                <Found found={r.found} full={full} onKeep={onKeep} />
              </>
            ) : (
              <>
                <h3>No difference found</h3>
                <p>Both programs agreed on {r.random ? `${r.tried.toLocaleString('en-US')} random inputs` : `all ${r.tried.toLocaleString('en-US')} sizes tried`} up to n = {r.largest.toLocaleString('en-US')}, in {r.seconds.toFixed(0)} s. That is good evidence, not proof.</p>
                {!r.random && <p className="hint">The template contains nothing random, so each size gives only one input.</p>}
                {r.unsteady > 0 && <p className="error">{r.unsteady === 1 ? 'Once, the outputs differed' : `${r.unsteady} times, the outputs differed`}, but not again on the same input. At least one program does not always print the same thing.</p>}
              </>
            )}
          </>
        ) : <p className="empty">Small values make corner cases such as duplicates, zeros and negatives show up sooner. Try a range like −10 to 10 before a large one.</p>}
      </div>
    </div>
  );
}

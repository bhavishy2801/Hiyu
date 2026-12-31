import { ms, times } from './format';
import { Template } from './Inputs';
import { SIDE_NAME } from './Pane';
import { FailureView } from './Progress';
import type { Job, LabOutcome, Place, ProbeSettings, ReachResult, ReachSide, SideId } from './types';
import { Icon } from './ui';

type Props = {
  settings: ProbeSettings;
  place: Place;
  job: Job | null;
  outcome: LabOutcome<ReachResult>;
  stale: boolean;
  ready: boolean;
  onChange: (p: Partial<ProbeSettings>) => void;
  onStart: () => void;
  onGo: (side: SideId, line: number, column: number) => void;
};
const num = (n: number) => n.toLocaleString('en-US');

function reason(s: ReachSide) {
  const next = s.next === null ? '' : num(s.next);
  if (!s.n) return s.why === 'time' ? `Even n = ${next} takes too long.` : s.note ? `It fails at n = ${next}: ${s.note}.` : 'It could not be measured.';
  if (s.why === 'time') return `n = ${next} takes too long.`;
  if (s.why === 'crash') return `Not time, but a failure stops it: at n = ${next}, ${s.note}.`;
  if (s.why === 'input') return 'Probably more. The input itself gets too large to try.';
  if (s.why === 'cap') return 'Probably more. Hiyu tries no larger sizes.';
  return 'Probably more. The time on the cloud machine ran out.';
}

export function Reach({ settings: p, place, job, outcome, stale, ready, onChange, onStart, onGo }: Props) {
  const r = outcome?.result;
  const choices = place === 'cloud' ? [0.5, 1, 2, 3] : [0.5, 1, 2, 5, 10];
  const seconds = choices.findLast((s) => s <= p.seconds) ?? choices[0];
  const ratio = r && r.a.n && r.b.n ? r.b.n / r.a.n : null;
  const span = r ? Math.log(Math.max(r.a.n, r.b.n, 11)) : 1;
  const most = r && (r.b.n >= r.a.n ? 'b' : 'a');
  const open = r && most && !r[most].exact;
  return (
    <div className="lab">
      <section className="lab-setup">
        <p>Runs both programs on larger and larger inputs to find the biggest n each one finishes in time.</p>
        <Template label="Input for each size" value={p.template} onChange={(template) => onChange({ template })} />
        <label className="field"><span>Time limit</span><select className="select" value={seconds} onChange={(e) => onChange({ seconds: Number(e.target.value) })}>{choices.map((s) => <option key={s} value={s}>{s === 1 ? '1 second' : `${s} seconds`}</option>)}</select></label>
        <button type="button" className="primary" disabled={!ready || Boolean(job)} onClick={onStart}><Icon name="play" size={14} />Find the biggest n</button>
      </section>
      <div className="lab-result" aria-live="polite">
        {job ? (
          <div className="lab-busy">
            <strong className="tally">{job.n ? num(job.n) : '…'}</strong>
            <p>{job.stage === 'reach' ? `is the size the ${job.side === 'a' ? 'reference' : 'candidate'} is trying now` : job.stage === 'build' ? 'Building both programs.' : 'Waiting for a cloud machine.'}</p>
          </div>
        ) : outcome?.failure ? <FailureView failure={outcome.failure} onGo={onGo} /> : r ? (
          <>
            {stale && <p className="stale"><Icon name="info" />The code or settings have changed since this was measured.</p>}
            <h3>{ratio === null ? `In ${r.seconds} s` : ratio > 0.92 && ratio < 1.09 ? `Both handle about the same size in ${r.seconds} s` : `The ${most === 'b' ? 'candidate' : 'reference'} handles ${open ? 'at least ' : ''}${times(Math.max(ratio, 1 / ratio))} more in ${r.seconds} s`}</h3>
            <div className="reach">
              {(['a', 'b'] as const).map((s) => (
                <section key={s}>
                  <h4><i className={`swatch ${s}`} />{SIDE_NAME[s]}</h4>
                  <p className="reach-n">{r[s].n ? <>{!r[s].exact && <small>at least </small>}{num(r[s].n)}</> : 'None'}</p>
                  <div className="share-bar" aria-hidden="true"><i className={s} style={{ width: `${r[s].n ? (Math.log(r[s].n) / span) * 100 : 0}%` }} /></div>
                  <p className="hint">{r[s].ms !== null && `It took ${ms(r[s].ms)}. `}{reason(r[s])}</p>
                </section>
              ))}
            </div>
            {r.agree === false && <p className="error">At n = {num(r.shared)} the programs print different answers, so do not trust this comparison yet. Find a mismatch can look for a small case.</p>}
            <p className="hint">{r.agree && `Both printed the same answer at n = ${num(r.shared)}. `}Bar lengths are logarithmic. {r.cloud ? 'Limits count processor time on a shared cloud machine. ' : ''}The search assumes that larger inputs take longer.</p>
          </>
        ) : <p className="empty">“Three times faster” is hard to picture. “It now handles 5 million rows instead of 40,000” is not.</p>}
      </div>
    </div>
  );
}

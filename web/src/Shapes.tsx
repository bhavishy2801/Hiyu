import { ms, times } from './format';
import { Template } from './Inputs';
import { FailureView } from './Progress';
import type { Job, LabOutcome, ProbeSettings, ShapesResult, SideId } from './types';
import { Icon, Num } from './ui';

/** Name, explanation, and how to say it after "when the input". */
const SHAPE: Record<string, [string, string, string]> = {
  random: ['Random', 'the values in no order', 'is random'],
  sorted: ['Sorted', 'smallest first', 'is sorted'],
  reversed: ['Reversed', 'largest first', 'is reversed'],
  nearly: ['Nearly sorted', 'sorted, with a few values out of place', 'is nearly sorted'],
  peak: ['Rise and fall', 'rising to the middle, then falling', 'rises and falls'],
  few: ['Few values', 'only three different values', 'has few different values'],
  same: ['All equal', 'one value, repeated', 'is one repeated value'],
};
export const PROBLEM: Record<string, string> = { crash: 'Failed', differs: 'Different answers', skipped: 'Not measured' };

type Props = {
  settings: ProbeSettings;
  job: Job | null;
  outcome: LabOutcome<ShapesResult>;
  stale: boolean;
  ready: boolean;
  onChange: (p: Partial<ProbeSettings>) => void;
  onStart: () => void;
  onKeep: (shape: string, r: ShapesResult) => void;
  full: boolean;
  onGo: (side: SideId, line: number, column: number) => void;
};

function headline(r: ShapesResult) {
  const when = (shape: string) => `when the input ${SHAPE[shape][2]}`;
  const broken = r.rows.find((x) => x.status === 'crash');
  if (broken) return `${broken.failed.length === 2 ? 'Both programs fail' : `The ${broken.failed[0] === 'a' ? 'reference' : 'candidate'} fails`} ${when(broken.shape)}`;
  const differs = r.rows.find((x) => x.status === 'differs');
  if (differs) return `The answers differ ${when(differs.shape)}`;
  const all = r.rows.flatMap((x) => (x.slowdown ? (['a', 'b'] as const).map((side) => ({ side, shape: x.shape, by: x.slowdown![side] })) : []));
  // Among equally bad ones, the first in the list is the most common in practice.
  const worst = all.find((x) => x.by >= 0.95 * Math.max(...all.map((y) => y.by)))!;
  if (worst.by >= 1.5) return `The ${worst.side === 'a' ? 'reference' : 'candidate'} is ${times(worst.by)} slower ${when(worst.shape)}`;
  return 'Neither program has a weak spot here';
}

export function Shapes({ settings: p, job, outcome, stale, ready, full, onChange, onStart, onKeep, onGo }: Props) {
  const r = outcome?.result;
  const longest = r ? Math.max(...r.rows.flatMap((x) => [x.a ?? 0, x.b ?? 0])) : 1;
  const flips = r?.rows.filter((x) => x.speed?.verdict === 'slower') ?? [];
  const wins = r?.rows.some((x) => x.speed?.verdict === 'faster');
  return (
    <div className="lab">
      <section className="lab-setup">
        <p>Gives both programs the same kind of values sorted, reversed, all equal and more. Fast code often has one arrangement it cannot handle.</p>
        <Template label="Input" value={p.template} onChange={(template) => onChange({ template })} />
        <label className="field"><span>Size, n</span><Num key={p.n} value={p.n} min={1} max={1_000_000} onChange={(n) => onChange({ n })} lazy /></label>
        <button type="button" className="primary" disabled={!ready || Boolean(job)} onClick={onStart}><Icon name="play" size={14} />Find the worst case</button>
      </section>
      <div className="lab-result" aria-live="polite">
        {job ? (
          <div className="lab-busy">
            <strong className="tally">{job.total ? `${(job.done ?? 0) + 1}/${job.total}` : '…'}</strong>
            <p>{job.stage === 'measure' ? 'rounds. Both programs run on every arrangement.' : job.stage === 'shapes' ? 'arrangements tried once.' : job.stage === 'build' ? 'Building both programs.' : 'Waiting for a cloud machine.'}</p>
          </div>
        ) : outcome?.failure ? <FailureView failure={outcome.failure} onGo={onGo} /> : r ? (
          <>
            {stale && <p className="stale"><Icon name="info" />The code or settings have changed since this was measured.</p>}
            <h3>{headline(r)}</h3>
            {flips.length > 0 && wins && <p>The winner depends on the input: the candidate loses on {flips.length} of these {r.rows.length} arrangements and wins on others.</p>}
            <div className="table-scroll">
              <table className="ranking shapes">
                <thead><tr><th scope="col">Input</th><th scope="col" /><th scope="col">Reference</th><th scope="col">Candidate</th><th scope="col">Candidate is</th><th scope="col"><span className="sr">Keep</span></th></tr></thead>
                <tbody>
                  {r.rows.map((x) => (
                    <tr key={x.shape}>
                      <th scope="row">{SHAPE[x.shape][0]}<small>{SHAPE[x.shape][1]}</small></th>
                      {x.speed && x.slowdown ? (
                        <>
                          <td className="rank-bar"><span><i className="a" style={{ width: `${(x.a! / longest) * 100}%` }} /></span><span><i className="b" style={{ width: `${(x.b! / longest) * 100}%` }} /></span></td>
                          {(['a', 'b'] as const).map((s) => <td key={s}>{ms(x[s]!)}{x.slowdown![s] >= 1.5 && <small className="bad">{times(x.slowdown![s])} slower than random</small>}</td>)}
                          <td className={x.speed.verdict === 'faster' ? 'good' : x.speed.verdict === 'slower' ? 'bad' : ''}>{x.speed.verdict === 'same' ? 'about equal' : `${times(x.speed.verdict === 'slower' ? 1 / x.speed.value : x.speed.value)} ${x.speed.verdict}`}</td>
                        </>
                      ) : <td colSpan={4} className="rank-note"><strong>{PROBLEM[x.status]}</strong> {x.note}</td>}
                      <td><button type="button" className="text-button small" disabled={full} title={full ? 'A test takes at most 50 inputs' : 'Add this input to the test'} onClick={() => onKeep(x.shape, r)}>Add</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hint">{r.cloud ? 'Processor time, median' : 'Median'} of {r.rounds} rounds at n = {r.n.toLocaleString('en-US')}. {r.rows.length < 7 ? 'Arrangements that give the same input are listed once. ' : ''}Whether an arrangement can really occur depends on your data.</p>
          </>
        ) : <p className="empty">A quicksort that wins on random numbers can be hundreds of times slower on sorted ones. Try it with “Sorting” under Examples.</p>}
      </div>
    </div>
  );
}
export const shapeName = (shape: string) => SHAPE[shape][0];

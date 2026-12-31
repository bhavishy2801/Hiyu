import { ms, times } from './format';
import { FailureView } from './Progress';
import type { BlameResult, FailureEvent, Job, LabOutcome, SideId, Workspace } from './types';
import { Icon } from './ui';

type Props = {
  workspace: Workspace;
  job: Job | null;
  outcome: LabOutcome<BlameResult>;
  stale: boolean;
  ready: boolean;
  onStart: () => void;
  onUse: (code: string) => void;
  onGo: (side: SideId, line: number, column: number) => void;
};
type Part = BlameResult['parts'][number];

const effect = ({ share: s, identical }: Part) => identical ? 'No effect' : (s.verdict === 'same' ? 'No clear effect' : `${times(s.verdict === 'slower' ? 1 / s.value : s.value)} ${s.verdict}`);

function headline(r: BlameResult) {
  if (r.total.verdict === 'same') return 'There is no clear speedup to explain';
  if (r.total.verdict === 'slower') return `Together, the changes make it ${times(1 / r.total.value)} slower`;
  if (r.parts.length === 1) return r.parts[0].joined > 1 ? `These changes only work together: ${times(r.total.value)} faster` : `One change makes it ${times(r.total.value)} faster`;
  if (r.parts.some((p) => p.share.verdict === 'slower')) return `${times(r.total.value)} faster, although not every change helps`;
  const top = Math.max(...r.parts.map((p) => p.share.value));
  const weight = Math.log(top) / Math.log(r.total.value);
  if (weight > 0.85) return `One change does nearly all of the ${times(r.total.value)}`;
  return `Where the ${times(r.total.value)} comes from`;
}

function Change({ part, scale, onGo }: { part: Part; scale: number; onGo: Props['onGo'] }) {
  const { share, pieces, joined } = part;
  const width = share.verdict === 'same' ? 0 : Math.min(100, (Math.abs(Math.log(share.value)) / scale) * 100);
  return (
    <li className="change-card">
      <header>
        <strong className={share.verdict === 'faster' ? 'good' : share.verdict === 'slower' ? 'bad' : ''} title={part.identical ? undefined : `99% interval ${times(share.low)} to ${times(share.high)}`}>{effect(part)}</strong>
        {part.identical && <small>The compiler makes exactly the same program with or without it.</small>}
        {joined > 1 && <small>{joined} places that only work together</small>}
        <button type="button" className="text-button small" onClick={() => onGo('b', pieces[0].lineB, 1)}>Line {pieces[0].lineB}</button>
      </header>
      <div className="share-bar" aria-hidden="true"><i className={share.verdict} style={{ width: `${width}%` }} /></div>
      {pieces.map((p) => (
        <pre key={`${p.lineA}-${p.lineB}`} className="patch">
          {p.removed.map((l, i) => <del key={`r${i}`}>{`- ${l}\n`}</del>)}
          {p.added.map((l, i) => <ins key={`a${i}`}>{`+ ${l}\n`}</ins>)}
          {p.more > 0 && <em>{p.more} more lines</em>}
        </pre>
      ))}
    </li>
  );
}

export function Explain({ workspace: w, job, outcome, stale, ready, onStart, onUse, onGo }: Props) {
  const r = outcome?.result;
  const mixed = w.a.language !== w.b.language;
  const scale = r ? Math.max(0.05, ...r.parts.map((p) => Math.abs(Math.log(p.share.value)))) : 1;
  return (
    <div className="lab">
      <section className="lab-setup">
        <p>Takes the candidate’s changes apart, builds every mix of them, and measures how much of the speedup each one brings.</p>
        <button type="button" className="primary" disabled={!ready || Boolean(job) || mixed} onClick={onStart}><Icon name="play" size={14} />Explain the speedup</button>
        <p className="hint">{mixed ? 'Both sides need the same language, because parts of one program are put into the other.' : 'Works best when the candidate is an edited copy of the reference. Every mix uses the candidate’s build settings.'}</p>
      </section>
      <div className="lab-result" aria-live="polite">
        {job ? (
          <div className="lab-busy">
            <strong className="tally">{job.total ? `${(job.done ?? 0) + 1}/${job.total}` : '…'}</strong>
            <p>{job.stage === 'measure' ? 'rounds. Every mix runs once per round.' : job.stage === 'build' ? 'mixes built. Each one must still print the right answer.' : 'Waiting for a cloud machine.'}</p>
          </div>
        ) : outcome?.failure ? <FailureView failure={outcome.failure as FailureEvent} onGo={onGo} /> : r ? (
          <>
            {stale && <p className="stale"><Icon name="info" />The code or inputs have changed since this was measured.</p>}
            <h3>{headline(r)}</h3>
            {r.simpler && (
              <div className="simpler">
                <p><strong>You can drop {r.simpler.drops === 1 ? 'one change' : `${r.simpler.drops} changes`}.</strong> Without {r.simpler.drops === 1 ? 'it' : 'them'} the program is {times(r.simpler.speed.value)} faster than the reference and prints the same answers.</p>
                <button type="button" className="text-button outlined" disabled={stale} title={stale ? 'The code has changed since. Measure again first.' : undefined} onClick={() => onUse(r.simpler!.code)}>Keep only what helps</button>
              </div>
            )}
            <ul className="changes">{[...r.parts].sort((x, y) => y.share.value - x.share.value).map((p) => <Change key={p.pieces[0].lineB + ':' + p.pieces[0].lineA} part={p} scale={scale} onGo={onGo} />)}</ul>
            <p className="hint">
              From {ms(r.ms.a)} to {ms(r.ms.b)}{r.cloud ? ' of processor time' : ''}, median of {r.rounds} rounds over {r.builds} builds.
              {r.parts.length > 1 && ' The parts multiply to the whole. Where changes overlap, the gain they share is split evenly between them.'}
              {` Effects under ${Math.round((r.credit - 1) * 100)}% are not counted, because equal code can differ that much by chance.`}
              {r.broken > 0 && ` ${r.broken === 1 ? 'One mix' : `${r.broken} mixes`} did not work, so the changes that depend on each other are shown as one.`}
            </p>
          </>
        ) : <p className="empty">Changed several things at once? See which one made it faster, and which ones you can take out again. “Three tweaks” under Examples shows how.</p>}
      </div>
    </div>
  );
}

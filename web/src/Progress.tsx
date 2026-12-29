import type { ReactNode } from 'react';
import type { Diff, FailureEvent, Place, SideId, Stage } from './types';
import { ms } from './format';
import { SIDE_NAME } from './Pane';
import { Icon } from './ui';

export type Live = { stage: Stage; done?: number; total?: number; samples: { a: number; b: number }[]; scaling: boolean; place: Place; retry?: boolean };
const STAGES: [Stage, string][] = [['queue', 'Get a cloud machine'], ['build', 'Build'], ['check', 'Compare outputs'], ['warmup', 'Warm up'], ['measure', 'Measure'], ['scale', 'Try larger inputs']];

export function Progress({ live }: { live: Live }) {
  const stages = STAGES.filter(([s]) => (s !== 'scale' || live.scaling) && (s !== 'queue' || live.place === 'cloud'));
  const at = live.stage === 'analyze' ? stages.length : stages.findIndex(([s]) => s === live.stage);
  const max = Math.max(...live.samples.flatMap((s) => [s.a, s.b]), 0);
  return (
    <div className="progress">
      <ol>
        {stages.map(([s, label], i) => {
          const state = i < at ? 'done' : i === at ? 'now' : 'next';
          return (
            <li key={s} className={state} aria-current={state === 'now' ? 'step' : undefined}>
              <span className="mark">{state === 'done' && <Icon name="check" size={13} />}</span>
              {label}
              {state === 'now' && live.total && live.total > 1 ? <small>{Math.min(live.total, (live.done ?? 0) + 1)} of {live.total}</small> : null}
            </li>
          );
        })}
      </ol>
      {(['a', 'b'] as const).map((s) => (
        <div className="lane" key={s}>
          <div className="lane-label"><span><i className={`swatch ${s}`} />{SIDE_NAME[s]}</span><strong>{live.samples.length ? ms(live.samples[live.samples.length - 1][s]) : ''}</strong></div>
          <div className="track">{live.samples.map((x, i) => <i key={i} className={`dot live ${s}`} style={{ left: `${(x[s] / max) * 100}%` }} />)}</div>
        </div>
      ))}
      <p className="hint">{live.retry && 'The cloud machine was too slow on the first try, so Hiyu is trying once more. '}Each mark is one round. {live.place === 'cloud' ? 'Both programs are built and run in turns on the same cloud machine, not on your computer. A test usually takes 10 to 90 seconds.' : 'Leave the computer alone for the steadiest numbers.'}</p>
    </div>
  );
}

export function DiffView({ diff, names = [<><i className="swatch a" />Reference</>, <><i className="swatch b" />Candidate</>] }: { diff: Diff; names?: [ReactNode, ReactNode] }) {
  const cell = (text: string | null, at: boolean, side: SideId) => (
    <td className={at ? `hit ${side}` : ''}>
      {text === null ? <em>no line here</em> : at ? <>{text.slice(0, diff.mark)}<mark>{text.slice(diff.mark, diff.mark + 1) || '↵'}</mark>{text.slice(diff.mark + 1)}</> : text}
    </td>
  );
  return (
    <table className="diff">
      <thead><tr><th scope="col">Line</th><th scope="col">{names[0]}</th><th scope="col">{names[1]}</th></tr></thead>
      <tbody>{diff.rows.map((r) => <tr key={r.line}><th scope="row">{r.line}</th>{cell(r.a, r.line === diff.line, 'a')}{cell(r.b, r.line === diff.line, 'b')}</tr>)}</tbody>
    </table>
  );
}

export function FailureView({ failure, onGo, onHunt }: { failure: FailureEvent; onGo: (side: SideId, line: number, column: number) => void; onHunt?: () => void }) {
  const { detail } = failure;
  const parts = detail.sides ?? (detail.log || detail.diagnostics?.length ? [detail] : []);
  return (
    <div className="failure">
      <h3><Icon name="warn" />{failure.message}</h3>
      {failure.kind === 'mismatch' && detail.diff && (
        <>
          <p>
            The first difference is on line {detail.diff.line}, character {detail.diff.column}. {detail.passed ? `${detail.passed} of ${detail.total} inputs matched before this one. ` : ''}
            Speed is only measured once both programs give the same answer. If the difference is harmless, such as rounding or order, change how outputs are compared in Test settings.
          </p>
          <DiffView diff={detail.diff} />
          {onHunt && <p><button type="button" className="text-button outlined" onClick={onHunt}><Icon name="search" size={14} />Look for a smaller input that shows this</button></p>}
        </>
      )}
      {failure.kind === 'wrong' && detail.diff && (
        <>
          <p>
            Compared with the expected answer you entered, the first difference is on line {detail.diff.line}, character {detail.diff.column}.
            {detail.wrong?.length === 2 && ' The table shows the reference; the candidate is wrong too.'}
          </p>
          <DiffView diff={detail.diff} names={['Expected', <><i className={`swatch ${detail.wrong![0]}`} />{SIDE_NAME[detail.wrong![0]]}</>]} />
        </>
      )}
      {detail.stdin && <details><summary>Show the input</summary><pre>{detail.stdin}</pre></details>}
      {parts.map((p, i) => (
        <div key={i} className="problem">
          {p.side && <h4><i className={`swatch ${p.side}`} />{SIDE_NAME[p.side]}</h4>}
          {p.side && p.diagnostics?.length ? (
            <ul>{p.diagnostics.slice(0, 12).map((d, j) => <li key={j}><button type="button" onClick={() => onGo(p.side!, d.line, d.column)}>Line {d.line}</button><span>{d.message}</span></li>)}</ul>
          ) : null}
          {p.log && <pre>{p.log}</pre>}
        </div>
      ))}
    </div>
  );
}

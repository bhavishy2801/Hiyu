import { SIDE_NAME } from './Pane';
import { FailureView } from './Progress';
import { bytes, ms, times } from './format';
import { draftOf, settle } from './store';
import type { Draft, Environment, FailureEvent, Job, Place, RankResult, RankRow, SideId, Workspace } from './types';
import { Icon, Segmented } from './ui';

export type Axis = 'mode' | 'toolchain' | 'standard';
export type RankPlan = { which: SideId; axis: Axis; picks: Record<string, string[]> };
const AXES: [Axis, string][] = [['mode', 'Optimization levels'], ['toolchain', 'Compiler versions'], ['standard', 'Language standards']];

/** The choices along one axis, and the builds that the ticked ones stand for. */
export function rankChoices(plan: RankPlan, w: Workspace, env: Environment | null, place: Place) {
  const { language } = w[plan.which];
  const draft = draftOf(w[plan.which]);
  const known = env?.languages.find((l) => l.id === language)?.toolchains ?? [];
  const toolchain = known.find((t) => t.id === draft.toolchain);
  const optionsOf = (axis: Axis) => (axis === 'toolchain' ? known.map((t) => ({ value: t.id, label: t.name })) : (axis === 'mode' ? toolchain?.modes : toolchain?.standards) ?? []);
  const axes = AXES.filter(([a]) => optionsOf(a).length > 1);
  const axis = axes.some(([a]) => a === plan.axis) ? plan.axis : (axes[0]?.[0] ?? 'mode');
  const options = optionsOf(axis);
  const most = place === 'cloud' ? 8 : 12;
  const key = `${language} ${axis} ${axis === 'toolchain' ? '' : draft.toolchain}`;
  const own = draft[axis];
  const first = options.filter((o) => o.value !== own).slice(0, axis === 'toolchain' || place === 'cloud' ? 3 : 5).map((o) => o.value);
  // The current build is always there: it is what the others are compared with.
  const picked = [own, ...(plan.picks[key] ?? first).filter((v) => v !== own && options.some((o) => o.value === v))].slice(0, most);
  const drafts: Draft[] = picked.map((value) => {
    if (axis !== 'toolchain' || value === own) return { ...draft, [axis]: value };
    // The same standard can have another name in another version, such as c++2b and c++23.
    const label = toolchain?.standards.find((s) => s.value === draft.standard)?.label;
    const next = known.find((t) => t.id === value)!;
    return settle({ ...draft, toolchain: value, standard: next.standards.find((s) => s.label === label)?.value ?? draft.standard }, language, env!);
  });
  return { language, axes, axis, options, most, key, own, picked, drafts };
}

const STATUS = { compile: 'Did not compile', crash: 'Failed', differs: 'Different answer', skipped: 'Not measured', ok: '' };

function Row({ row, twin, longest, which, base, onUse }: { row: RankRow; twin?: RankRow; longest: number; which: SideId; base: boolean; onUse: () => void }) {
  const name = [row.toolchain, row.standard && !row.toolchain.startsWith(row.standard) ? row.standard : '', row.mode === 'Default' ? '' : row.mode].filter(Boolean).join(' · ');
  const s = row.speed;
  return (
    <tr>
      <th scope="row">{name}{row.index === 0 ? <small>your current build</small> : base && <small>the others are compared with this one</small>}{twin && row.medianMs !== null && <small>exactly the same program as {[twin.standard, twin.mode].filter((x) => x && x !== 'Default').join(' · ')}</small>}</th>
      {row.medianMs !== null && s ? (
        <>
          <td className="rank-bar"><span><i className={which} style={{ width: `${(row.medianMs / longest) * 100}%` }} /></span></td>
          <td>{ms(row.medianMs)}</td>
          <td className={base || s.verdict === 'same' ? '' : s.verdict === 'faster' ? 'good' : 'bad'} title={base ? undefined : `95% interval ${times(s.low)} to ${times(s.high)}`}>{base ? '–' : s.verdict === 'same' ? 'about equal' : `${times(s.verdict === 'slower' ? 1 / s.value : s.value)} ${s.verdict}`}</td>
          <td>{bytes(row.peakBytes)}</td>
          <td>{row.artifactBytes === null ? '–' : bytes(row.artifactBytes)}</td>
          <td>{row.compileMs === null ? '–' : ms(row.compileMs)}</td>
          <td>{row.index > 0 && <button type="button" className="text-button small" onClick={onUse}>Use</button>}</td>
        </>
      ) : <td colSpan={7} className="rank-note"><strong>{STATUS[row.status]}</strong> {row.note}{row.log && <details><summary>Details</summary><pre>{row.log}</pre></details>}</td>}
    </tr>
  );
}

type Props = {
  plan: RankPlan;
  workspace: Workspace;
  env: Environment | null;
  place: Place;
  job: Job | null;
  outcome: { result?: RankResult; failure?: FailureEvent; drafts: Draft[]; language: string; key: string } | null;
  stale: boolean;
  busy: boolean;
  onPlan: (p: RankPlan) => void;
  onStart: () => void;
  onUse: (which: SideId, language: string, draft: Draft) => void;
  onGo: (side: SideId, line: number, column: number) => void;
};

export function Ranking({ plan, workspace, env, place, job, outcome, stale, busy, onPlan, onStart, onUse, onGo }: Props) {
  const c = rankChoices(plan, workspace, env, place);
  const r = outcome?.result;
  const longest = r ? Math.max(...r.rows.map((x) => x.medianMs ?? 0)) : 0;
  const rows = r ? [...r.rows].sort((x, y) => (x.medianMs ?? Infinity) - (y.medianMs ?? Infinity)) : [];
  const toggle = (v: string) => onPlan({ ...plan, picks: { ...plan.picks, [c.key]: c.picked.includes(v) ? c.picked.filter((x) => x !== v) : [...c.picked, v] } });
  const best = rows.filter((x) => x.speed?.verdict === 'faster').sort((x, y) => y.speed!.value - x.speed!.value)[0];
  return (
    <div className="lab">
      <section className="lab-setup">
        <p>Builds one program in several ways, checks that every build prints the same, and times them in turns.</p>
        <Segmented label="Program" value={plan.which} onChange={(which) => onPlan({ ...plan, which })} options={[{ value: 'a', label: SIDE_NAME.a }, { value: 'b', label: SIDE_NAME.b }]} />
        {!c.axes.length ? <p className="hint">{env ? 'This language has only one build here. Choose another language, or run in the cloud for more versions.' : 'Finding languages…'}</p> : (
          <>
            <label className="field"><span>Compare</span><select className="select" value={c.axis} onChange={(e) => onPlan({ ...plan, axis: e.target.value as Axis })}>{c.axes.map(([a, label]) => <option key={a} value={a}>{label}</option>)}</select></label>
            <div className="ticks" role="group" aria-label="Builds">
              {c.options.map((o) => {
                const on = c.picked.includes(o.value);
                return <label key={o.value}><input type="checkbox" checked={on} disabled={o.value === c.own || (!on && c.picked.length >= c.most)} onChange={() => toggle(o.value)} />{o.label}</label>;
              })}
            </div>
            <button type="button" className="primary" disabled={busy || c.picked.length < 2} onClick={onStart}><Icon name="play" size={14} />Rank {c.picked.length} builds</button>
          </>
        )}
      </section>
      <div className="lab-result" aria-live="polite">
        {job ? (
          <div className="lab-busy">
            <strong className="tally">{job.total ? `${(job.done ?? 0) + 1}/${job.total}` : '…'}</strong>
            <p>{job.stage === 'measure' ? 'rounds. Every build runs once per round.' : job.stage === 'build' ? 'builds. Each one is also checked for the same answer.' : 'Waiting for a cloud machine.'}</p>
          </div>
        ) : outcome?.failure ? <FailureView failure={outcome.failure} onGo={onGo} /> : r ? (
          <>
            {stale && <p className="stale"><Icon name="info" />The code, inputs or choices have changed since this ranking.</p>}
            <h3>{rows.filter((x) => x.medianMs !== null).length < 2 ? 'Nothing left to compare' : r.baseline !== 0 ? 'Your current build could not be measured' : best ? `${times(best.speed!.value)} faster than your current build` : rows.every((x) => x.index === 0 || x.speed?.verdict !== 'same') ? 'Your current build is the fastest here' : 'No build is clearly faster than yours'}</h3>
            <div className="table-scroll">
              <table className="ranking">
                <thead><tr><th scope="col">Build</th><th scope="col" /><th scope="col">{r.cloud ? 'Processor time' : 'Time'}</th><th scope="col">Speed</th><th scope="col">Memory</th><th scope="col">Size</th><th scope="col">Compile</th><th scope="col"><span className="sr">Use</span></th></tr></thead>
                <tbody>{rows.map((x) => <Row key={x.index} row={x} twin={r.rows.find((y) => y.index === x.twin)} longest={longest} which={r.which} base={x.index === r.baseline} onUse={() => onUse(r.which, outcome.language, outcome.drafts[x.index])} />)}</tbody>
              </table>
            </div>
            {r.rows.some((x) => x.status === 'differs') && <p className="hint">When the same code prints different answers in different builds, it often relies on behavior the language does not define.</p>}
            <p className="hint">Median of {r.rounds} rounds over {r.inputs === 1 ? 'one input' : `${r.inputs} inputs`}, measured with the {r.which === 'a' ? 'reference' : 'candidate'}.</p>
          </>
        ) : <p className="empty">Find out whether −O3 beats −O2 for this code, or what a newer version of the language brings.</p>}
      </div>
    </div>
  );
}

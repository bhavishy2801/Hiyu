import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api';
import { expandTemplate } from '../../engine/inputs.js';
import { CodeDiff } from './CodeDiff';
import { Explain } from './Explain';
import { Reach } from './Reach';
import { Shapes, shapeName } from './Shapes';
import { EXAMPLES } from './examples';
import { bytes, ms, times } from './format';
import { Hunt } from './Hunt';
import { Inputs } from './Inputs';
import { Palette, type Command } from './Palette';
import { Pane, SIDE_NAME } from './Pane';
import { FailureView, Progress, type Live } from './Progress';
import { rankChoices, Ranking, type RankPlan } from './Ranking';
import { Results } from './Results';
import { isShareLink, makeFile, makeLink, readFile, readLink } from './share';
import { addHistory, applyExample, clearHistory, draftOf, dropAside, loadAside, putAside, contentOf, loadHistory, HOSTED, loadPlace, loadWorkspace, newId, savePlace, saveWorkspace, settleWorkspace, type HistoryEntry } from './store';
import { applyTheme, DOWNLOAD, loadTheme, onSystemTheme, resolveTheme, saveTheme, themeColor, THEMES, type ThemeChoice } from './themes';
import type { BlameResult, Diagnostic, Draft, Environment, FailureEvent, HuntResult, Job, LabOutcome, Place, RankResult, ReachResult, Result, ShapesResult, RunOutput, Settings, SideId, Workspace } from './types';
import { Dialog, download, Icon, IconButton, Logo, Menu, Num, Segmented } from './ui';

declare global {
  interface Window {
    hiyuDesktop?: { platform: string; setColors: (background: string, symbols: string) => void };
  }
}

type Tab = 'inputs' | 'results' | 'output' | Job['kind'];
const TABS: [Tab, string][] = [['inputs', 'Inputs'], ['results', 'Results'], ['output', 'Output'], ['blame', 'Explain'], ['shapes', 'Worst case'], ['reach', 'Biggest n'], ['hunt', 'Find a mismatch'], ['rank', 'Rank builds']];
type Outcome = { kind: 'result'; result: Result; key: string } | { kind: 'failure'; failure: FailureEvent } | null;
type Output = Partial<Record<SideId, RunOutput>> & { input?: string };

const sideRequest = (w: Workspace, s: SideId) => {
  const { toolchain, standard, mode, flags, code } = draftOf(w[s]);
  return { language: w[s].language, toolchain, standard, mode, flags, code };
};
const testRequest = (w: Workspace) => ({
  a: sideRequest(w, 'a'),
  b: sideRequest(w, 'b'),
  cases: w.cases.map(({ name, stdin, expected }) => ({ name, stdin, ...(expected?.trim() ? { expected } : {}) })),
  scaling: { enabled: w.scaling.enabled, template: w.scaling.template, sizes: w.scaling.sizes.split(/[\s,;]+/).filter(Boolean).map((x) => Number(x.replaceAll('_', ''))) },
  settings: w.settings,
});
const huntRequest = (w: Workspace) => ({ a: sideRequest(w, 'a'), b: sideRequest(w, 'b'), hunt: w.hunt, settings: w.settings });
const blameRequest = (w: Workspace) => ({ a: sideRequest(w, 'a'), b: sideRequest(w, 'b'), cases: testRequest(w).cases, settings: w.settings });
const shapesRequest = (w: Workspace) => ({ a: sideRequest(w, 'a'), b: sideRequest(w, 'b'), probe: { template: w.probe.template, n: w.probe.n }, settings: w.settings });
const reachRequest = (w: Workspace) => ({ a: sideRequest(w, 'a'), b: sideRequest(w, 'b'), probe: { template: w.probe.template, seconds: w.probe.seconds }, settings: w.settings });
const REQUESTS = { blame: blameRequest, shapes: shapesRequest, reach: reachRequest };
type Labs = { blame: LabOutcome<BlameResult>; shapes: LabOutcome<ShapesResult>; reach: LabOutcome<ReachResult> };
const NO_LABS: Labs = { blame: null, shapes: null, reach: null };
const NONE: Diagnostic[] = [];
const MOD = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';

function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(loadTheme);
  const [id, setId] = useState(() => resolveTheme(choice));
  // The page is repainted before React updates, so the editors read the new colors.
  const show = (c: ThemeChoice) => {
    applyTheme(c);
    setId(resolveTheme(c));
  };
  useEffect(() => (choice === 'system' ? onSystemTheme(() => show('system')) : undefined), [choice]);
  useEffect(() => window.hiyuDesktop?.setColors(themeColor('bg'), themeColor('text')), [id]);
  const choose = (c: ThemeChoice) => {
    saveTheme(c);
    setChoice(c);
    show(c);
  };
  return { choice, id, choose };
}

function ThemeMenu({ choice, onChange }: { choice: ThemeChoice; onChange: (c: ThemeChoice) => void }) {
  return (
    <Menu label="Theme" icon="palette" compact>
      {() => (
        <div className="themes">
          {THEMES.map((t) => (
            <button key={t.id} type="button" aria-pressed={choice === t.id} onClick={() => onChange(t.id)}><i className="theme-chip" data-theme={t.id} aria-hidden="true"><b /><b /></i>{t.name}</button>
          ))}
          <button type="button" aria-pressed={choice === 'system'} onClick={() => onChange('system')}><i className="theme-chip split" aria-hidden="true"><span data-theme="daylight"><b /></span><span data-theme="midnight"><b /></span></i>Same as device</button>
        </div>
      )}
    </Menu>
  );
}

/** Newest first; C++98 and C99 belong to the last century. */
const era = (label: string) => {
  const n = Number(/(\d+)(?:\.(\d+))?\D*$/.exec(label)?.slice(1, 3).map((x) => (x ?? '').padStart(2, '0')).join('') ?? 0);
  return /^C(\+\+)?(89|9\d)$/.test(label) ? n - 10000 : n;
};

function Toolchains({ place, env, onEnv, onClose }: { place: Place; env: Environment; onEnv: (e: Environment) => void; onClose: () => void }) {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (work: () => Promise<Environment>) => {
    setBusy(true);
    setError('');
    try {
      onEnv(await work());
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (place === 'cloud') {
    return (
      <Dialog title="Languages in the cloud" onClose={onClose}>
        <p className="hint">All of these are ready to use. Nothing needs to be installed on your computer.</p>
        <ul className="toolchains">
          {env.languages.filter((l) => l.toolchains.length).map((l) => (
            <li key={l.id}>
              <strong>{l.label}</strong>
              <div>
                <p>{l.toolchains.map((t) => t.name).join(', ')}</p>
                {l.toolchains[0].standards.length > 1 && <p className="hint">With {[...new Set(l.toolchains.flatMap((t) => t.standards.map((s) => s.label)))].filter((x) => !x.startsWith('GNU')).sort((x, y) => era(y) - era(x)).join(', ')}</p>}
              </div>
            </li>
          ))}
        </ul>
      </Dialog>
    );
  }
  return (
    <Dialog title="Languages on this computer" onClose={onClose}>
      <ul className="toolchains">
        {[...env.languages].sort((x, y) => Number(y.toolchains.length > 0) - Number(x.toolchains.length > 0)).map((l) => (
          <li key={l.id} className={l.toolchains.length ? '' : 'missing'}>
            <strong>{l.label}</strong>
            <div>
              {l.toolchains.map((t) => <p key={t.id}>{t.name}{t.standards.length > 1 && <span> with {t.standards.map((s) => s.label).join(', ')}</span>}<code>{t.path}</code></p>)}
              {(!l.toolchains.length || l.id === 'python') && <p className="hint">{l.hint}</p>}
            </div>
          </li>
        ))}
      </ul>
      <h3>Folders to search as well</h3>
      <p className="hint">Hiyu looks in PATH and the usual install locations. Add the folder of a compiler or interpreter it missed.</p>
      <ul className="paths">
        {env.config.paths.map((p) => <li key={p}><code>{p}</code><IconButton icon="close" label={`Remove ${p}`} disabled={busy} onClick={() => act(() => api.savePaths(env.config.paths.filter((x) => x !== p)))} /></li>)}
      </ul>
      <form className="field-row" onSubmit={async (e) => {
        e.preventDefault();
        if (path.trim() && (await act(() => api.savePaths([...env.config.paths, path])))) setPath('');
      }}>
        <input aria-label="Folder" placeholder="Full path of a folder" spellCheck={false} value={path} onChange={(e) => setPath(e.target.value)} />
        <button type="submit" className="text-button outlined" disabled={busy || !path.trim()}>Add folder</button>
        <button type="button" className="text-button outlined" disabled={busy} onClick={() => act(api.rescan)}>{busy ? 'Scanning…' : 'Scan again'}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  );
}

/** Where the programs are built and run. */
function PlaceMenu({ place, disabled, onChange, onLanguages }: { place: Place; disabled: boolean; onChange: (p: Place) => void; onLanguages: () => void }) {
  return (
    <Menu label={place === 'cloud' ? 'Cloud' : 'This computer'} icon={place === 'cloud' ? 'cloud' : 'computer'} wide>
      {(close) => (
        <>
          {([
            ['cloud', 'Run in the cloud', 'Nothing to install, and your computer does none of the work. Your code and inputs are sent to wandbox.org, a free public service, so leave out anything secret.'],
            ['local', 'Run on this computer', 'Uses the languages you have installed. Steadier numbers and longer tests, and your code stays here.'],
          ] as const).filter(([id]) => id === 'cloud' || !HOSTED).map(([id, name, about]) => (
            <button key={id} type="button" className="menu-item" aria-pressed={place === id} disabled={disabled} onClick={() => {
              onChange(id);
              close();
            }}><strong>{name}{place === id && <Icon name="check" size={13} />}</strong><span>{about}</span></button>
          ))}
          {HOSTED && <a className="menu-item" href={DOWNLOAD}><strong>Run on your own computer</strong><span>Get the Windows app. It can also use the languages you have installed, for steadier numbers and longer tests.</span></a>}
          <button type="button" className="menu-item quiet" onClick={() => {
            onLanguages();
            close();
          }}>Show all languages and versions</button>
        </>
      )}
    </Menu>
  );
}

function SettingsPanel({ settings: s, place, onChange }: { settings: Settings; place: Place; onChange: (p: Partial<Settings>) => void }) {
  const most = place === 'cloud' ? { seconds: 20, memory: 1200 } : { seconds: 120, memory: 65536 };
  return (
    <div className="settings">
      <label className="field effort"><span>How thoroughly to measure</span>
        <select className="select" value={s.effort} onChange={(e) => onChange({ effort: e.target.value as Settings['effort'] })}>
          <option value="quick">Quick, up to 8 rounds</option>
          <option value="standard">Standard, up to 15 rounds</option>
          <option value="thorough">Thorough, up to 40 rounds</option>
        </select>
      </label>
      <label className="field"><span>Outputs match when</span>
        <select className="select" value={s.compare} onChange={(e) => onChange({ compare: e.target.value })}>
          <option value="lines">Lines are equal, ignoring trailing spaces</option>
          <option value="tokens">Words are equal, ignoring all spacing</option>
          <option value="float">Numbers are close enough</option>
          <option value="unordered">Lines are equal in any order</option>
          <option value="exact">Every character is equal</option>
        </select>
      </label>
      {s.compare === 'float' && (
        <label className="field"><span>Allowed difference</span>
          <select className="select" value={String(s.tolerance)} onChange={(e) => onChange({ tolerance: Number(e.target.value) })}>
            {[1e-3, 1e-4, 1e-6, 1e-9, 1e-12].map((t) => <option key={t} value={String(t)}>{t.toExponential().replace('e', ' × 10^').replace('1 × ', '')}</option>)}
          </select>
        </label>
      )}
      <label className="field"><span>Time limit per run, in seconds</span><Num key={`t${place}`} value={Math.min(s.timeoutSeconds, most.seconds)} min={1} max={most.seconds} onChange={(timeoutSeconds) => onChange({ timeoutSeconds })} /></label>
      <label className="field"><span>Memory limit, in MB</span><Num key={`m${place}`} value={Math.min(s.memoryMB, most.memory)} min={64} max={most.memory} onChange={(memoryMB) => onChange({ memoryMB })} /></label>
      {place === 'cloud' && <p className="hint">A cloud machine allows at most {most.seconds} seconds of processor time and {most.memory} MB per run, and about 70 seconds for a whole test.</p>}
    </div>
  );
}

function OutputView({ output, result }: { output: Output; result: Result | null }) {
  const fromTest = !output.a && !output.b ? result?.outputs[0] : undefined;
  if (!output.a && !output.b && !fromTest) return <p className="empty">Press Run above either editor to see what that program prints for the selected input.</p>;
  return (
    <div className="outputs">
      {(['a', 'b'] as const).map((s) => {
        const o = output[s];
        return (
          <section key={s}>
            <h3><i className={`swatch ${s}`} />{SIDE_NAME[s]}<small>{o ? `${o.cloud ? `${ms(o.cpuMs)} processor time` : ms(o.wallMs)}, ${bytes(o.peakBytes)}` : fromTest ? `from the last test, “${fromTest.name}”` : ''}</small></h3>
            {o?.problem && <p className="error">It did not finish normally: {o.problem}.</p>}
            {o || fromTest ? <pre>{(o ? o.stdout : fromTest![s]) || <em>Printed nothing.</em>}{o && o.stdoutBytes > (o.cloud ? 64 : 256) * 1024 && <em>{'\n'}Only the first {o.cloud ? 64 : 256} KB of {bytes(o.stdoutBytes)} are shown.</em>}</pre> : <p className="hint">Not run yet.</p>}
            {o?.stderr && <><h4>Error output</h4><pre>{o.stderr}</pre></>}
          </section>
        );
      })}
    </div>
  );
}

function ShareMenu({ onCopy, onSave, onOpen, onFile }: { onCopy: () => void; onSave: () => void; onOpen: (text: string) => void; onFile: (f: File) => void }) {
  const [text, setText] = useState('');
  const file = useRef<HTMLInputElement>(null);
  return (
    <Menu label="Share" icon="share" wide>
      {(close) => (
        <>
          <button type="button" className="menu-item" onClick={() => {
            onCopy();
            close();
          }}><strong>Copy a link to this comparison</strong><span>Holds both programs, the inputs and the settings. Nothing is uploaded: everything is inside the link itself, so anyone who has it can read your code.</span></button>
          <button type="button" className="menu-item" onClick={() => {
            onSave();
            close();
          }}><strong>Save the comparison</strong><span>A file with everything in it, for large inputs or for chat apps that cut long links.</span></button>
          <form className="menu-form" onSubmit={(e) => {
            e.preventDefault();
            onOpen(text);
            close();
          }}>
            <label className="field"><span>Open a link you were given</span><input value={text} spellCheck={false} placeholder="https://hiyu.bhavishy.dev/app/#share=…" onChange={(e) => setText(e.target.value)} /></label>
            <button type="submit" className="text-button outlined" disabled={!text.trim()}>Open</button>
          </form>
          <button type="button" className="menu-item quiet" onClick={() => file.current?.click()}>Open a file you were given</button>
          <input ref={file} type="file" accept=".hiyu,.json" hidden aria-label="Comparison file" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) onFile(f);
            close();
          }} />
        </>
      )}
    </Menu>
  );
}

/** The home page links to examples as /app/?example=name. The address is cleaned so a reload keeps later edits. */
function openWorkspace() {
  const saved = loadWorkspace();
  const example = EXAMPLES.find((e) => e.id === new URLSearchParams(location.search).get('example'));
  if (location.search) window.history.replaceState(null, '', location.pathname);
  return example ? { workspace: applyExample(saved.workspace, example), fresh: false } : saved;
}

export function App() {
  const theme = useTheme();
  const [initial] = useState(openWorkspace);
  const [workspace, setWorkspace] = useState<Workspace>(initial.workspace);
  const [place, setPlace] = useState<Place>(loadPlace);
  const [env, setEnv] = useState<Environment | null>(null);
  const [fatal, setFatal] = useState('');
  const [tab, setTab] = useState<Tab>('inputs');
  const [selected, setSelected] = useState(0);
  const [live, setLive] = useState<Live | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [output, setOutput] = useState<Output>({});
  const [marks, setMarks] = useState<Record<SideId, Diagnostic[]>>({ a: NONE, b: NONE });
  const [reveal, setReveal] = useState<{ side: SideId; at: { line: number; column: number } } | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<'languages' | 'diff' | 'commands' | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [hunted, setHunted] = useState<{ result?: HuntResult; failure?: FailureEvent; key: string } | null>(null);
  const [ranked, setRanked] = useState<{ result?: RankResult; failure?: FailureEvent; drafts: Draft[]; language: string; key: string } | null>(null);
  const [labs, setLabs] = useState<Labs>(NO_LABS);
  const [plan, setPlan] = useState<RankPlan>({ which: 'b', axis: 'mode', picks: {} });
  const [aside, setAside] = useState(loadAside);
  const [dock, setDock] = useState(0.36);
  const [split, setSplit] = useState(0.5);
  const work = useRef<HTMLDivElement>(null);
  const panes = useRef<HTMLDivElement>(null);
  const now = useRef({ workspace, running, env, place, plan });
  now.current = { workspace, running, env, place, plan };

  const connect = useCallback(async () => {
    setFatal('');
    setEnv(null);
    try {
      const e = await api.getEnvironment(place);
      if (now.current.place !== place) return; // switched while waiting
      setEnv(e);
      setWorkspace((w) => {
        // On a first visit, open with an example that can actually run here.
        const usable = (id: string) => e.languages.some((l) => l.id === id && l.toolchains.length);
        const example = initial.fresh ? EXAMPLES.find((x) => usable(x.a.language) && usable(x.b.language)) : undefined;
        return settleWorkspace(example ? applyExample(w, example) : w, e);
      });
    } catch (e) {
      if (now.current.place === place) setFatal((e as Error).message);
    }
  }, [initial, place]);
  useEffect(() => void connect(), [connect]);

  useEffect(() => {
    const t = setTimeout(() => saveWorkspace(workspace), 400);
    return () => clearTimeout(t);
  }, [workspace]);
  useEffect(() => {
    const flush = () => saveWorkspace(now.current.workspace);
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const patch = useCallback((p: Partial<Workspace>) => setWorkspace((w) => ({ ...w, ...p })), []);
  const key = useMemo(() => JSON.stringify(testRequest(workspace)), [workspace]);

  const markFailure = (f: FailureEvent) => {
    const next = { a: NONE, b: NONE };
    for (const p of f.detail.sides ?? [f.detail]) if (p.side && p.diagnostics) next[p.side] = p.diagnostics;
    setMarks(next);
  };

  const test = useCallback(async () => {
    const { workspace: w, running: busy, env: e, place: where } = now.current;
    if (busy || !e) return;
    const id = newId();
    const body = testRequest(w);
    now.current.running = id;
    setRunning(id);
    setOutcome(null);
    setMarks({ a: NONE, b: NONE });
    setOutput({});
    setTab('results');
    setDock((d) => Math.max(d, 0.36));
    setLive({ stage: where === 'cloud' ? 'queue' : 'build', samples: [], scaling: w.scaling.enabled, place: where });
    try {
      await api.runTest(where, { id, ...body }, (event) => {
        if (event.type === 'stage') setLive((l) => l && { ...l, stage: event.stage, done: event.done, total: event.total, retry: event.retry ?? l.retry });
        else if (event.type === 'sample') setLive((l) => l && { ...l, samples: [...l.samples, { a: event.a, b: event.b }] });
        else if (event.type === 'result') {
          setOutcome({ kind: 'result', result: event.result, key: JSON.stringify(body) });
          setHistory((h) => addHistory(h, { result: event.result, workspace: w }));
          setDock((d) => Math.max(d, 0.66));
        } else if (event.type === 'failure') {
          setOutcome({ kind: 'failure', failure: event });
          markFailure(event);
          setDock((d) => Math.max(d, 0.46));
        } else setNotice('Test stopped.');
      });
    } catch (err) {
      setOutcome({ kind: 'failure', failure: { type: 'failure', kind: 'internal', message: (err as Error).message, detail: {} } });
    } finally {
      setLive(null);
      setRunning(null);
    }
  }, []);

  const run = async (side: SideId) => {
    const { workspace: w, running: busy } = now.current;
    if (busy) return;
    const id = newId();
    now.current.running = id;
    setRunning(id);
    setTab('output');
    const input = w.cases[selected] ?? w.cases[0];
    const fail = (failure: FailureEvent) => {
      setOutcome({ kind: 'failure', failure });
      markFailure(failure);
      setTab('results');
    };
    try {
      const r = await api.runOne(place, { id, which: side, side: sideRequest(w, side), stdin: input.stdin, settings: w.settings });
      if (r.type === 'output') {
        setOutput((o) => ({ ...o, [side]: r }));
        setMarks((m) => ({ ...m, [side]: r.diagnostics }));
      } else if (r.type === 'failure') fail(r);
      else setNotice('Run stopped.');
    } catch (err) {
      fail({ type: 'failure', kind: 'internal', message: (err as Error).message, detail: {} });
    } finally {
      setRunning(null);
    }
  };

  /** Runs one of the experiments and reports how it went. */
  const experiment = async <T,>(kind: Job['kind'], body: Omit<Parameters<typeof api.runJob>[2], 'id'>, done: (o: { result?: T; failure?: FailureEvent }) => void) => {
    const { running: busy, env: e, place: where } = now.current;
    if (busy || !e) return;
    const id = newId();
    now.current.running = id;
    setRunning(id);
    setTab(kind);
    setDock((d) => Math.max(d, 0.5));
    setJob({ kind, stage: where === 'cloud' ? 'queue' : 'build' });
    try {
      await api.runJob<T>(where, kind, { id, ...body }, (event) => {
        if (event.type === 'stage') setJob((j) => j && { ...j, ...event, kind, found: event.stage === 'hunt' ? event.done : j.found });
        else if (event.type === 'result') done({ result: event.result });
        else if (event.type === 'failure') {
          done({ failure: event });
          markFailure(event);
        } else setNotice('Stopped.');
      });
    } catch (err) {
      done({ failure: { type: 'failure', kind: 'internal', message: (err as Error).message, detail: {} } });
    } finally {
      setJob(null);
      setRunning(null);
    }
  };
  const startHunt = () => {
    const body = huntRequest(now.current.workspace);
    setHunted(null);
    return experiment<HuntResult>('hunt', body, (o) => setHunted({ ...o, key: JSON.stringify(body) }));
  };
  const startLab = (kind: keyof Labs) => {
    const body = REQUESTS[kind](now.current.workspace);
    setLabs((l) => ({ ...l, [kind]: null }));
    return experiment(kind, body, (o) => setLabs((l) => ({ ...l, [kind]: { ...o, key: JSON.stringify(body) } })));
  };
  const lab = (kind: keyof Labs) => ({ job: job?.kind === kind ? job : null, stale: labs[kind] !== null && labs[kind]!.key !== JSON.stringify(REQUESTS[kind](workspace)), ready: Boolean(ready) && !busy, onStart: () => startLab(kind), onGo: go });
  const changeProbe = (p: Partial<Workspace['probe']>) => setWorkspace((w) => ({ ...w, probe: { ...w.probe, ...p } }));
  const rankRequest = (w: Workspace, p: RankPlan, e: Environment | null, where: Place) => {
    const c = rankChoices(p, w, e, where);
    return { drafts: c.drafts, language: c.language, body: { which: p.which, variants: c.drafts.map((d) => ({ language: c.language, ...d })), cases: testRequest(w).cases, settings: w.settings } };
  };
  const startRank = () => {
    const { workspace: w, plan: p, env: e, place: where } = now.current;
    const { drafts, language, body } = rankRequest(w, p, e, where);
    if (drafts.length < 2) return setTab('rank');
    setRanked(null);
    return experiment<RankResult>('rank', body, (o) => setRanked({ ...o, drafts, language, key: JSON.stringify(body) }));
  };

  const stop = () => running && api.cancel(running).catch((e: Error) => setNotice(e.message));

  const openShared = useCallback(async (read: Promise<Workspace>) => {
    try {
      const w = await read;
      if (now.current.running) return setNotice('Wait for the current run to finish, then open it again.');
      const mine = now.current.workspace;
      const own = !initial.fresh || contentOf(mine) !== contentOf(initial.workspace); // not just the untouched first-visit example
      initial.fresh = false; // keeps the first-visit example from replacing it
      const stored = !own || putAside(mine);
      setAside((held) => held ?? loadAside() ?? (own ? mine : null));
      if (!stored) setNotice('Your own work is too large for this browser to store. Go back to it before you close this page, or it will be lost.');
      // Someone else's code starts out in the cloud's sandbox, never directly on this computer.
      setPlace('cloud');
      const e = now.current.place === 'cloud' ? now.current.env : null;
      setWorkspace(e ? settleWorkspace(w, e) : w);
      setSelected(0);
      setMarks({ a: NONE, b: NONE });
      setOutput({});
      setOutcome(null);
      setHunted(null);
      setRanked(null);
      setLabs(NO_LABS);
      setTab('inputs');
    } catch (e) {
      setNotice((e as Error).message);
    }
  }, [initial]);
  useEffect(() => {
    const check = () => {
      if (!isShareLink(location.hash)) return;
      const link = location.hash;
      window.history.replaceState(null, '', location.pathname); // a reload keeps later edits
      openShared(readLink(link));
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [openShared]);
  const copyLink = async () => {
    let link;
    try {
      link = await makeLink(now.current.workspace);
    } catch (e) {
      return setNotice((e as Error).message);
    }
    try {
      await navigator.clipboard.writeText(link);
      setNotice(link.length > 6000 ? `Link copied. It is long, ${link.length.toLocaleString('en-US')} characters, and chat apps may cut it off. “Save the comparison” in the Share menu is safer there.` : 'Link copied.');
    } catch {
      setNotice('The browser did not allow copying. Click the page and try again.');
    }
  };

  const saveFile = () => download('comparison.hiyu', makeFile(now.current.workspace));

  useEffect(() => {
    // Captured before the editors, which use these keys for something else.
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        e.stopPropagation();
        return setDialog('commands');
      }
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) test();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [test]);

  const drag = (axis: 'x' | 'y', box: React.RefObject<HTMLDivElement | null>, set: (v: number) => void) => (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = box.current!.getBoundingClientRect();
      set(axis === 'x' ? Math.min(0.8, Math.max(0.2, (ev.clientX - r.left) / r.width)) : Math.min(0.92, Math.max(0.1, (r.bottom - ev.clientY) / r.height)));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('lostpointercapture', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('lostpointercapture', up);
  };

  const replace = (w: Workspace) => {
    setWorkspace(env ? settleWorkspace(w, env) : w);
    setSelected(0);
    setMarks({ a: NONE, b: NONE });
    setOutput({});
  };
  const go = (side: SideId, line: number, column: number) => {
    setReveal({ side, at: { line, column } });
    setDock((d) => Math.min(d, 0.46));
  };
  const ready = env && (['a', 'b'] as const).every((s) => draftOf(workspace[s]).toolchain);
  const swap = () => {
    setWorkspace((w) => ({ ...w, a: w.b, b: w.a }));
    setMarks((m) => ({ a: m.b, b: m.a }));
    setOutput((o) => ({ ...o, a: o.b, b: o.a }));
  };
  const openExample = (e: (typeof EXAMPLES)[number]) => {
    replace(applyExample(workspace, e));
    setOutcome(null);
    setHunted(null);
    setRanked(null);
    setLabs(NO_LABS);
    setTab('inputs');
    setDock(0.36);
  };
  const missingFor = (e: (typeof EXAMPLES)[number]) => [e.a, e.b].map((x) => env?.languages.find((l) => l.id === x.language)).find((l) => l && !l.toolchains.length);
  const show = (t: Tab) => {
    setTab(t);
    setDock((d) => Math.max(d, t === 'inputs' || t === 'output' || t === 'results' ? 0.3 : 0.5));
  };
  const busy = Boolean(running);
  const commands: Command[] = dialog !== 'commands' ? [] : [
    { group: 'Run', name: 'Test both programs', keys: `${MOD} Enter`, run: test, disabled: busy || !ready },
    { group: 'Run', name: 'Run only the reference', run: () => run('a'), disabled: busy || !ready },
    { group: 'Run', name: 'Run only the candidate', run: () => run('b'), disabled: busy || !ready },
    { group: 'Run', name: 'Explain which change made it faster', run: () => startLab('blame'), disabled: busy || !ready || workspace.a.language !== workspace.b.language },
    { group: 'Run', name: 'Find the worst-case input', run: () => startLab('shapes'), disabled: busy || !ready },
    { group: 'Run', name: 'Find the biggest n within the time limit', run: () => startLab('reach'), disabled: busy || !ready },
    { group: 'Run', name: 'Search for a mismatch now', run: startHunt, disabled: busy || !ready },
    { group: 'Run', name: 'Rank builds now', run: startRank, disabled: busy || !ready },
    { group: 'Run', name: 'Stop', run: stop, disabled: !busy },
    { group: 'Code', name: 'Show what changed between the programs', run: () => setDialog('diff') },
    { group: 'Code', name: 'Swap reference and candidate', run: swap, disabled: busy },
    { group: 'Share', name: 'Copy a link to this comparison', run: copyLink },
    { group: 'Share', name: 'Save this comparison as a file', run: saveFile },
    ...TABS.map(([id, name]) => ({ group: 'Show', name, run: () => show(id) })),
    { group: 'Show', name: 'All languages and versions', run: () => setDialog('languages') },
    ...EXAMPLES.map((e) => ({ group: 'Example', name: e.name, run: () => openExample(e), disabled: busy || Boolean(missingFor(e)) })),
    ...THEMES.map((t) => ({ group: 'Theme', name: t.name, run: () => theme.choose(t.id) })),
    { group: 'Theme', name: 'Same as device', run: () => theme.choose('system') },
    ...(['quick', 'standard', 'thorough'] as const).map((effort) => ({ group: 'Measure', name: `${effort[0].toUpperCase()}${effort.slice(1)}`, run: () => patch({ settings: { ...workspace.settings, effort } }) })),
  ];
  const shownResult = outcome?.kind === 'result' ? outcome.result : null;
  const big = dock > 0.85;

  return (
    <div className={`app${window.hiyuDesktop ? ` desktop ${window.hiyuDesktop.platform}` : ''}`}>
      <header className="topbar">
        <h1>{window.hiyuDesktop ? <span className="brand"><Logo />Hiyu</span> : <a className="brand" href="/" title="Hiyu home page"><Logo />Hiyu</a>}</h1>
        <Menu label="Examples" wide>
          {(close) => EXAMPLES.map((e) => {
            const missing = missingFor(e);
            return (
              <button key={e.name} type="button" className="menu-item" disabled={Boolean(missing) || Boolean(running)} onClick={() => {
                openExample(e);
                close();
              }}><strong>{e.name}</strong><span>{missing ? `Needs ${missing.label}, which is not available here.` : e.about}</span></button>
            );
          })}
        </Menu>
        <Menu label="History" wide>
          {(close) => history.length === 0 ? <p className="hint">Finished tests are kept here, together with their code.</p> : (
            <>
              {history.map((h) => {
                const t = h.result.speed.total;
                return (
                  <button key={h.result.id} type="button" className="menu-item" disabled={Boolean(running)} onClick={() => {
                    const w = env ? settleWorkspace(h.workspace, env) : h.workspace;
                    replace({ ...w, a: { ...w.a, drafts: { ...workspace.a.drafts, ...w.a.drafts } }, b: { ...w.b, drafts: { ...workspace.b.drafts, ...w.b.drafts } } });
                    setOutcome({ kind: 'result', result: h.result, key: JSON.stringify(testRequest(h.workspace)) });
                    setTab('results');
                    setDock((d) => Math.max(d, 0.66));
                    close();
                  }}>
                    <strong>{t.verdict === 'same' ? 'No clear difference' : `${times(t.verdict === 'slower' ? 1 / t.value : t.value)} ${t.verdict}`}</strong>
                    <span>{h.result.sides.a.toolchain} and {h.result.sides.b.toolchain}, {new Date(h.result.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                  </button>
                );
              })}
              <button type="button" className="menu-item quiet" onClick={() => {
                clearHistory();
                setHistory([]);
                close();
              }}>Clear history</button>
            </>
          )}
        </Menu>
        <ShareMenu onCopy={copyLink} onSave={saveFile} onFile={(f) => openShared(readFile(f))} onOpen={(text) => (isShareLink(text) ? openShared(readLink(text)) : setNotice('That is not a Hiyu share link.'))} />
        <PlaceMenu place={place} disabled={Boolean(running)} onLanguages={() => setDialog('languages')} onChange={(p) => {
          savePlace(p);
          setPlace(p);
        }} />
        <span className="spacer" />
        <Segmented label="How thoroughly to measure" value={workspace.settings.effort} onChange={(effort) => patch({ settings: { ...workspace.settings, effort } })} options={[
          { value: 'quick', label: 'Quick', title: 'Up to 8 rounds' },
          { value: 'standard', label: 'Standard', title: 'Up to 15 rounds' },
          { value: 'thorough', label: 'Thorough', title: 'Up to 40 rounds' },
        ]} />
        <IconButton icon="search" label={`Commands (${MOD}+K)`} onClick={() => setDialog('commands')} />
        <Menu label="Test settings" icon="gear" compact>{() => <SettingsPanel place={place} settings={workspace.settings} onChange={(p) => setWorkspace((w) => ({ ...w, settings: { ...w.settings, ...p } }))} />}</Menu>
        <ThemeMenu choice={theme.choice} onChange={theme.choose} />
        {running
          ? <button type="button" className="primary stop" onClick={stop}><Icon name="stop" size={14} />Stop</button>
          : <button type="button" className="primary" onClick={test} disabled={!ready} title="Ctrl+Enter"><Icon name="play" size={14} />Test<kbd>{MOD} Enter</kbd></button>}
        {(live || job) && <div className="lanes" aria-hidden="true"><i className="a" /><i className="b" /></div>}
      </header>

      {fatal && <div className="banner" role="alert"><Icon name="warn" />{fatal}<button type="button" className="text-button outlined" onClick={connect}>Try again</button></div>}

      {aside && (
        <div className="banner shared" role="status">
          <Icon name="share" />
          <span>You opened a shared comparison.{place === 'local' ? ' It would run directly on this computer, so read the code first.' : ''} Your own work is kept.</span>
          <button type="button" className="text-button outlined" disabled={busy} onClick={() => {
            replace(aside);
            setOutcome(null);
            dropAside();
            setAside(null);
          }}>Back to my work</button>
          <button type="button" className="text-button" onClick={() => {
            dropAside();
            setAside(null);
          }}>Discard my old work</button>
        </div>
      )}

      <main className={big ? 'work big' : 'work'} ref={work} style={{ '--dock': `${dock * 100}%` } as React.CSSProperties}>
        <div className="panes" ref={panes} style={{ '--split': `${split * 100}%` } as React.CSSProperties}>
          {(['a', 'b'] as const).map((s) => (
            <Pane key={s} side={s} state={workspace[s]} env={env} diagnostics={marks[s]} theme={theme.id} busy={Boolean(running)} reveal={reveal?.side === s ? reveal.at : null}
              onChange={(v) => setWorkspace((w) => ({ ...w, [s]: v }))} onRun={() => run(s)} onNotice={setNotice} />
          ))}
          <div className={big ? 'divider away' : 'divider'} onPointerDown={drag('x', panes, setSplit)} onDoubleClick={() => setSplit(0.5)}>
            <IconButton icon="diff" label="Show what changed between the programs" onClick={() => setDialog('diff')} />
            <IconButton icon="swap" label="Swap reference and candidate" onClick={swap} />
          </div>
        </div>
        <section className="dock" aria-label="Inputs and results">
          <header className="dock-head" onPointerDown={drag('y', work, setDock)}>
            <div role="tablist">
              {TABS.map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => show(id)}>{label}</button>
              ))}
            </div>
            <span className="spacer" />
            <IconButton icon={big ? 'down' : 'up'} label={big ? 'Make this panel smaller' : 'Make this panel larger'} onClick={() => setDock(big ? 0.4 : 0.92)} />
          </header>
          <div className="dock-body" role="tabpanel" aria-live={live ? 'off' : 'polite'}>
            {tab === 'inputs' && <Inputs workspace={workspace} selected={selected} onSelect={setSelected} onChange={patch} />}
            {tab === 'output' && (running && !live && !job ? <p className="empty">{place === 'cloud' ? 'Running in the cloud. This usually takes 5 to 20 seconds.' : 'Running…'}</p> : <OutputView output={output} result={shownResult} />)}
            {tab === 'blame' && <Explain {...lab('blame')} workspace={workspace} outcome={labs.blame} onUse={(code) => {
              setWorkspace((w) => ({ ...w, b: { ...w.b, drafts: { ...w.b.drafts, [w.b.language]: { ...draftOf(w.b), code } } } }));
              setNotice('The candidate keeps only the changes that help. Ctrl+Z in the editor brings the rest back.');
            }} />}
            {tab === 'shapes' && <Shapes {...lab('shapes')} settings={workspace.probe} outcome={labs.shapes} full={workspace.cases.length >= 50} onChange={changeProbe} onKeep={(shape, r) => {
              const gen = { template: r.template, n: r.n, seed: 0, shape };
              patch({ cases: [...workspace.cases, { id: newId(), name: `${shapeName(shape)}, n = ${r.n.toLocaleString('en-US')}`, stdin: expandTemplate(r.template, r.n, 0, shape), gen }] });
              setSelected(workspace.cases.length);
              setTab('inputs');
            }} />}
            {tab === 'reach' && <Reach {...lab('reach')} settings={workspace.probe} place={place} outcome={labs.reach} onChange={changeProbe} />}
            {tab === 'hunt' && <Hunt settings={workspace.hunt} place={place} job={job?.kind === 'hunt' ? job : null} outcome={hunted} stale={hunted !== null && hunted.key !== JSON.stringify(huntRequest(workspace))} ready={Boolean(ready) && !busy} full={workspace.cases.length >= 50}
              onChange={(p) => setWorkspace((w) => ({ ...w, hunt: { ...w.hunt, ...p } }))} onStart={startHunt} onGo={go} onKeep={(f) => {
                const gen = { template: f.template, n: f.n, seed: f.seed };
                patch({ cases: [...workspace.cases, { id: newId(), name: `Found, n = ${f.n}`, stdin: expandTemplate(f.template, f.n, f.seed), gen }] });
                setSelected(workspace.cases.length);
                setTab('inputs');
              }} />}
            {tab === 'rank' && <Ranking plan={plan} workspace={workspace} env={env} place={place} job={job?.kind === 'rank' ? job : null} outcome={ranked} busy={busy} stale={ranked !== null && ranked.key !== JSON.stringify(rankRequest(workspace, plan, env, place).body)}
              onPlan={setPlan} onStart={startRank} onGo={go} onUse={(which, language, draft) => {
                setWorkspace((w) => ({ ...w, [which]: { language, drafts: { ...w[which].drafts, [language]: { ...draft, code: draftOf({ ...w[which], language }).code } } } }));
                setNotice(`The ${which === 'a' ? 'reference' : 'candidate'} now uses this build.`);
              }} />}
            {tab === 'results' && (live ? <Progress live={live} />
              : outcome?.kind === 'result' ? <Results key={outcome.result.id} result={outcome.result} stale={outcome.key !== key} onExplain={workspace.a.language === workspace.b.language && outcome.key === key ? () => { show('blame'); startLab('blame'); } : undefined} />
              : outcome?.kind === 'failure' ? <FailureView failure={outcome.failure} onGo={go} onHunt={() => show('hunt')} />
              : <div className="waiting">
                  <div className="waiting-lanes" aria-hidden="true"><i className="a" /><i className="b" /></div>
                  <h3>Nothing measured yet</h3>
                  <p>Test checks that both programs print the same answers, then times them in turns and shows how they compare.</p>
                  <button type="button" className="primary" onClick={test} disabled={!ready}><Icon name="play" size={14} />Test</button>
                </div>)}
          </div>
        </section>
      </main>
      {notice && <div className="notice" role="status">{notice}</div>}
      {dialog === 'diff' && <CodeDiff workspace={workspace} onClose={() => setDialog(null)} />}
      {dialog === 'commands' && <Palette commands={commands} onClose={() => setDialog((d) => (d === 'commands' ? null : d))} />}
      {dialog === 'languages' && env && <Toolchains place={place} env={env} onClose={() => setDialog(null)} onEnv={(e) => {
        setEnv(e);
        setWorkspace((w) => settleWorkspace(w, e));
      }} />}
    </div>
  );
}

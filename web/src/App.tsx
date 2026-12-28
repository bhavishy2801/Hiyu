import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api';
import { EXAMPLES } from './examples';
import { bytes, ms, times } from './format';
import { Inputs } from './Inputs';
import { Pane, SIDE_NAME } from './Pane';
import { FailureView, Progress, type Live } from './Progress';
import { Results } from './Results';
import { addHistory, applyExample, clearHistory, draftOf, loadHistory, HOSTED, loadPlace, loadWorkspace, newId, savePlace, saveWorkspace, settleWorkspace, type HistoryEntry } from './store';
import { applyTheme, DOWNLOAD, loadTheme, onSystemTheme, resolveTheme, saveTheme, themeColor, THEMES, type ThemeChoice } from './themes';
import type { Diagnostic, Environment, FailureEvent, Place, Result, RunOutput, Settings, SideId, Workspace } from './types';
import { Dialog, Icon, IconButton, Logo, Menu, Segmented } from './ui';

declare global {
  interface Window {
    hiyuDesktop?: { platform: string; setColors: (background: string, symbols: string) => void };
  }
}

type Tab = 'inputs' | 'results' | 'output';
type Outcome = { kind: 'result'; result: Result; key: string } | { kind: 'failure'; failure: FailureEvent } | null;
type Output = Partial<Record<SideId, RunOutput>> & { input?: string };

const sideRequest = (w: Workspace, s: SideId) => {
  const { toolchain, standard, mode, flags, code } = draftOf(w[s]);
  return { language: w[s].language, toolchain, standard, mode, flags, code };
};
const testRequest = (w: Workspace) => ({
  a: sideRequest(w, 'a'),
  b: sideRequest(w, 'b'),
  cases: w.cases.map(({ name, stdin }) => ({ name, stdin })),
  scaling: { enabled: w.scaling.enabled, template: w.scaling.template, sizes: w.scaling.sizes.split(/[\s,;]+/).filter(Boolean).map((x) => Number(x.replaceAll('_', ''))) },
  settings: w.settings,
});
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

/** Lets you type freely; the value is brought into range when you leave the field. */
function Num({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const v = Math.min(max, Math.max(min, Math.round(Number(text)) || value));
    setText(String(v));
    onChange(v);
  };
  return <input inputMode="numeric" value={text} onChange={(e) => {
    setText(e.target.value);
    const v = Number(e.target.value);
    if (Number.isInteger(v) && v >= min && v <= max) onChange(v);
  }} onBlur={commit} />;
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
  const [dialog, setDialog] = useState(false);
  const [dock, setDock] = useState(0.36);
  const [split, setSplit] = useState(0.5);
  const work = useRef<HTMLDivElement>(null);
  const panes = useRef<HTMLDivElement>(null);
  const now = useRef({ workspace, running, env, place });
  now.current = { workspace, running, env, place };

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

  const stop = () => running && api.cancel(running).catch((e: Error) => setNotice(e.message));

  useEffect(() => {
    // Captured before the editors, which use Ctrl+Enter for something else.
    const onKey = (e: KeyboardEvent) => {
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
  const shownResult = outcome?.kind === 'result' ? outcome.result : null;
  const big = dock > 0.85;

  return (
    <div className={`app${window.hiyuDesktop ? ` desktop ${window.hiyuDesktop.platform}` : ''}`}>
      <header className="topbar">
        <h1>{window.hiyuDesktop ? <span className="brand"><Logo />Hiyu</span> : <a className="brand" href="/" title="Hiyu home page"><Logo />Hiyu</a>}</h1>
        <Menu label="Examples" wide>
          {(close) => EXAMPLES.map((e) => {
            const missing = [e.a, e.b].map((x) => env?.languages.find((l) => l.id === x.language)).find((l) => l && !l.toolchains.length);
            return (
              <button key={e.name} type="button" className="menu-item" disabled={Boolean(missing) || Boolean(running)} onClick={() => {
                replace(applyExample(workspace, e));
                setOutcome(null);
                setTab('inputs');
                setDock(0.36);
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
        <PlaceMenu place={place} disabled={Boolean(running)} onLanguages={() => setDialog(true)} onChange={(p) => {
          savePlace(p);
          setPlace(p);
        }} />
        <span className="spacer" />
        <Segmented label="How thoroughly to measure" value={workspace.settings.effort} onChange={(effort) => patch({ settings: { ...workspace.settings, effort } })} options={[
          { value: 'quick', label: 'Quick', title: 'Up to 8 rounds' },
          { value: 'standard', label: 'Standard', title: 'Up to 15 rounds' },
          { value: 'thorough', label: 'Thorough', title: 'Up to 40 rounds' },
        ]} />
        <Menu label="Test settings" icon="gear" compact>{() => <SettingsPanel place={place} settings={workspace.settings} onChange={(p) => setWorkspace((w) => ({ ...w, settings: { ...w.settings, ...p } }))} />}</Menu>
        <ThemeMenu choice={theme.choice} onChange={theme.choose} />
        {running
          ? <button type="button" className="primary stop" onClick={stop}><Icon name="stop" size={14} />Stop</button>
          : <button type="button" className="primary" onClick={test} disabled={!ready} title="Ctrl+Enter"><Icon name="play" size={14} />Test<kbd>{MOD} Enter</kbd></button>}
        {live && <div className="lanes" aria-hidden="true"><i className="a" /><i className="b" /></div>}
      </header>

      {fatal && <div className="banner" role="alert"><Icon name="warn" />{fatal}<button type="button" className="text-button outlined" onClick={connect}>Try again</button></div>}

      <main className={big ? 'work big' : 'work'} ref={work} style={{ '--dock': `${dock * 100}%` } as React.CSSProperties}>
        <div className="panes" ref={panes} style={{ '--split': `${split * 100}%` } as React.CSSProperties}>
          {(['a', 'b'] as const).map((s) => (
            <Pane key={s} side={s} state={workspace[s]} env={env} diagnostics={marks[s]} theme={theme.id} busy={Boolean(running)} reveal={reveal?.side === s ? reveal.at : null}
              onChange={(v) => setWorkspace((w) => ({ ...w, [s]: v }))} onRun={() => run(s)} onNotice={setNotice} />
          ))}
          <div className={big ? 'divider away' : 'divider'} onPointerDown={drag('x', panes, setSplit)} onDoubleClick={() => setSplit(0.5)}>
            <IconButton icon="swap" label="Swap reference and candidate" onClick={() => {
              setWorkspace((w) => ({ ...w, a: w.b, b: w.a }));
              setMarks((m) => ({ a: m.b, b: m.a }));
              setOutput((o) => ({ ...o, a: o.b, b: o.a }));
            }} />
          </div>
        </div>
        <section className="dock" aria-label="Inputs and results">
          <header className="dock-head" onPointerDown={drag('y', work, setDock)}>
            <div role="tablist">
              {([['inputs', 'Inputs'], ['results', 'Results'], ['output', 'Output']] as const).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => {
                  setTab(id);
                  setDock((d) => Math.max(d, 0.3));
                }}>{label}</button>
              ))}
            </div>
            <span className="spacer" />
            <IconButton icon={big ? 'down' : 'up'} label={big ? 'Make this panel smaller' : 'Make this panel larger'} onClick={() => setDock(big ? 0.4 : 0.92)} />
          </header>
          <div className="dock-body" role="tabpanel" aria-live={live ? 'off' : 'polite'}>
            {tab === 'inputs' && <Inputs workspace={workspace} selected={selected} onSelect={setSelected} onChange={patch} />}
            {tab === 'output' && (running && !live ? <p className="empty">{place === 'cloud' ? 'Running in the cloud. This usually takes 5 to 20 seconds.' : 'Running…'}</p> : <OutputView output={output} result={shownResult} />)}
            {tab === 'results' && (live ? <Progress live={live} />
              : outcome?.kind === 'result' ? <Results key={outcome.result.id} result={outcome.result} stale={outcome.key !== key} />
              : outcome?.kind === 'failure' ? <FailureView failure={outcome.failure} onGo={go} />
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
      {dialog && env && <Toolchains place={place} env={env} onClose={() => setDialog(false)} onEnv={(e) => {
        setEnv(e);
        setWorkspace((w) => settleWorkspace(w, e));
      }} />}
    </div>
  );
}

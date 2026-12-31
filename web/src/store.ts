import { expandTemplate } from '../../engine/inputs.js';
import { EXAMPLES, type Example } from './examples';
import { STARTERS } from './starters.js';
import type { Draft, Environment, Place, Result, SideState, Workspace } from './types';

const read = <T,>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};
const write = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
    return true;
  } catch {
    return false; // storage full or blocked; the session still works
  }
};

let serial = 0;
export const newId = () => `${Date.now().toString(36)}-${serial++}-${Math.random().toString(36).slice(2, 8)}`;

export const emptyDraft = (language: string): Draft => ({ toolchain: '', standard: '', mode: '', flags: '', code: STARTERS[language] ?? '' });
export const draftOf = (s: SideState): Draft => s.drafts[s.language] ?? emptyDraft(s.language);

/** Make a draft valid for what is installed now: unknown choices fall back to defaults. */
export function settle(draft: Draft, language: string, env: Environment): Draft {
  const known = env.languages.find((l) => l.id === language)?.toolchains ?? [];
  const t = known.find((x) => x.id === draft.toolchain);
  const use = t ?? known[0];
  if (!use) return { ...draft, toolchain: '' };
  const standard = use.standards.some((s) => s.value === draft.standard) && (t || draft.standard) ? draft.standard : use.defaultStandard;
  const mode = (t || draft.mode) && use.modes.some((m) => m.value === draft.mode) ? draft.mode : use.defaultMode;
  return { ...draft, toolchain: use.id, standard, mode };
}

export function settleWorkspace(w: Workspace, env: Environment): Workspace {
  const fix = (s: SideState): SideState => ({ ...s, drafts: { ...s.drafts, [s.language]: settle(draftOf(s), s.language, env) } });
  return { ...w, a: fix(w.a), b: fix(w.b) };
}

export function applyExample(w: Workspace, e: Example): Workspace {
  const put = (s: SideState, x: Example['a']): SideState => ({
    language: x.language,
    drafts: { ...s.drafts, [x.language]: { ...(s.drafts[x.language] ?? emptyDraft(x.language)), flags: '', code: x.code } },
  });
  return {
    ...w,
    a: put(w.a, e.a),
    b: put(w.b, e.b),
    cases: e.cases.map((c) => ({ id: newId(), name: c.name, stdin: c.size ? expandTemplate(c.stdin, c.size) : c.stdin, ...(c.size ? { gen: { template: c.stdin, n: c.size, seed: 0 } } : {}) })),
    scaling: e.scaling ? { enabled: true, ...e.scaling } : { ...w.scaling, enabled: false },
    hunt: { ...w.hunt, ...e.hunt },
    probe: { ...w.probe, template: e.scaling?.template ?? e.hunt.template, n: e.cases[0].size ?? 1000 },
  };
}

export const BLANK: Workspace = {
  a: { language: 'cpp', drafts: {} },
  b: { language: 'cpp', drafts: {} },
  cases: [{ id: 'first', name: 'Input 1', stdin: '' }],
  scaling: { enabled: false, template: '{{n}}\n{{ints n 1 1000}}\n', sizes: '1000, 2000, 4000, 8000' },
  hunt: { template: '{{n}}\n{{ints n -10 10}}\n', min: 1, max: 30, seconds: 20 },
  probe: { template: '{{n}}\n{{ints n 1 1000}}\n', n: 10000, seconds: 1 },
  settings: { effort: 'standard', timeoutSeconds: 10, memoryMB: 2048, compare: 'lines', tolerance: 1e-6 },
};

export function loadWorkspace(): { workspace: Workspace; fresh: boolean } {
  const saved = read<Workspace>('hiyu.workspace');
  if (saved?.a?.drafts && saved.b?.drafts && Array.isArray(saved.cases) && saved.cases.length) {
    return { workspace: { ...BLANK, ...saved, scaling: { ...BLANK.scaling, ...saved.scaling }, hunt: { ...BLANK.hunt, ...saved.hunt }, probe: { ...BLANK.probe, ...saved.probe }, settings: { ...BLANK.settings, ...saved.settings } }, fresh: false };
  }
  return { workspace: applyExample(BLANK, EXAMPLES[0]), fresh: true };
}
export const saveWorkspace = (w: Workspace) => write('hiyu.workspace', w);

/** What a person can write themselves, without the build settings that Hiyu fills in. */
export const contentOf = (w: Workspace) => JSON.stringify([w.a, w.b].map((s) => [s.language, draftOf(s).code, draftOf(s).flags]).concat(w.cases.map((c) => [c.name, c.stdin, c.expected ?? ''])));

/** Opening a shared link replaces what is on screen, so the visitor's own work is put aside first. */
export const loadAside = () => read<Workspace>('hiyu.aside');
export const putAside = (w: Workspace) => (loadAside() ? true : write('hiyu.aside', w));
export const dropAside = () => write('hiyu.aside', null);

export type HistoryEntry = { result: Result; workspace: Workspace };
export const loadHistory = (): HistoryEntry[] => read<HistoryEntry[]>('hiyu.history') ?? [];

/** Newest first. When storage is full, older entries make room. */
export function addHistory(list: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  const slim = (s: SideState): SideState => ({ language: s.language, drafts: { [s.language]: draftOf(s) } });
  const e = { ...entry, workspace: { ...entry.workspace, a: slim(entry.workspace.a), b: slim(entry.workspace.b) } };
  let next = [e, ...list].slice(0, 20);
  while (next.length && !write('hiyu.history', next)) next = next.slice(0, -1);
  return next.length ? next : [e];
}
export const clearHistory = () => write('hiyu.history', []);

/** A public website has no engine of its own, so only the cloud can run programs there. */
export const HOSTED = import.meta.env.MODE === 'hosted';
export const loadPlace = (): Place => (!HOSTED && read<Place>('hiyu.place') === 'local' ? 'local' : 'cloud');
export const savePlace = (p: Place) => write('hiyu.place', p);

export const loadWorth = () => ({ runs: '1,000', hours: '2', ...read<{ runs: string; hours: string }>('hiyu.worth') });
export const saveWorth = (w: { runs: string; hours: string }) => write('hiyu.worth', w);

export type Weights = { time: number; cpu: number; memory: number };
export const loadWeights = (): Weights => ({ time: 60, cpu: 15, memory: 25, ...read<Weights>('hiyu.weights') });
export const saveWeights = (w: Weights) => write('hiyu.weights', w);

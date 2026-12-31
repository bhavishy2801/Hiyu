// A comparison packed into a link, or into a file when it is too large for one.
// Links: Everything sits after the # of the address, which browsers
// never send to a server, so sharing needs no account and stores nothing anywhere.
import { expandTemplate, SHAPES } from '../../engine/inputs.js';
import { EXAMPLES } from './examples';
import { STARTERS } from './starters.js';
import { BLANK, draftOf, HOSTED, newId } from './store';
import type { Case, SideState, Workspace } from './types';

const HOME = 'https://hiyu.bhavishy.dev';
const MARK = '#share=';
/** Measured in Edge: 435,000 characters open, 868,000 never do. */
const MAX_LINK = 400_000;
const MAX_TEXT = 8 * 1024 * 1024;
export const MAX_FILE = 64 * 1024 * 1024;

const toText = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};

async function deflate(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return toText(new Uint8Array(await new Response(stream).arrayBuffer()));
}

/** Stops early, so that a small link cannot unfold into gigabytes. */
async function inflate(data: string) {
  const bytes = Uint8Array.from(atob(data.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_TEXT) {
      reader.cancel();
      throw new Error('too large');
    }
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Blob(parts).text();
}

type Recipe = NonNullable<Case['gen']>;
const gives = (gen: Recipe, stdin: string) => {
  try {
    return expandTemplate(gen.template, gen.n, gen.seed, gen.shape) === stdin;
  } catch {
    return false;
  }
};

/**
 * The recipe behind an input that has lost it: one that was pasted back, or saved by a version
 * that kept no recipes. Only an exact match counts.
 */
function findRecipe(stdin: string, templates: string[]): Recipe | undefined {
  if (stdin.length < 1000) return;
  const words = stdin.trim().split(/\s+/);
  const sizes = [...new Set([Number(words[0]), words.length, words.length - 1, words.length - 2])].filter((n) => Number.isInteger(n) && n > 0 && n <= 1_000_000);
  for (const template of new Set(templates)) for (const n of sizes) if (gives({ template, n, seed: 0 }, stdin)) return { template, n, seed: 0 };
}

/** Generated inputs travel as their recipe, which keeps links short. */
const packCase = (c: Case, templates: string[]) => {
  const { name, stdin } = c;
  const gen = c.gen && gives(c.gen, stdin) ? c.gen : findRecipe(stdin, templates);
  return { name, ...(gen ? { gen } : { stdin }), ...(c.expected ? { expected: c.expected } : {}) };
};

/** Everything another person needs, and nothing about this computer. */
function pack(w: Workspace) {
  const side = (s: SideState) => {
    const d = draftOf(s);
    // On this computer, a toolchain's id is its folder, which can contain the owner's name.
    return { language: s.language, ...d, toolchain: /[\\/]/.test(d.toolchain) ? '' : d.toolchain };
  };
  const templates = [w.probe?.template, w.scaling.template, w.hunt.template, ...EXAMPLES.flatMap((e) => e.cases.filter((c) => c.size).map((c) => c.stdin))].filter(Boolean);
  return JSON.stringify({ v: 1, a: side(w.a), b: side(w.b), cases: w.cases.map((c) => packCase(c, templates)), scaling: w.scaling, hunt: w.hunt, probe: w.probe, settings: w.settings });
}

export const makeFile = (w: Workspace) => new Blob([pack(w)], { type: 'application/json' });

export async function makeLink(w: Workspace): Promise<string> {
  const text = pack(w);
  const data = new Blob([text]).size > MAX_TEXT ? '' : await deflate(text);
  if (!data || data.length > MAX_LINK) throw new Error('These inputs are too large for any link. Choose “Save the comparison” in the Share menu and send the file instead.');
  return `${HOSTED ? location.origin : HOME}/app/${MARK}${data}`;
}

export const isShareLink = (text: string) => text.includes(MARK);

/** Rebuilds a workspace from a link. */
export async function readLink(text: string): Promise<Workspace> {
  const bad = new Error('This share link is damaged or incomplete. Ask for it again, or ask for a file instead.');
  let raw: unknown;
  try {
    raw = JSON.parse(await inflate(text.slice(text.indexOf(MARK) + MARK.length).trim()));
  } catch {
    throw bad;
  }
  return unpack(raw, bad);
}

export async function readFile(file: Blob): Promise<Workspace> {
  const bad = new Error('This is not a Hiyu comparison file, or it is damaged.');
  if (file.size > MAX_FILE) throw new Error('This file is larger than 64 MB, which is too large to open.');
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    throw bad;
  }
  return unpack(raw, bad);
}

/** Takes over only fields of the right kind. */
function unpack(raw: any, bad: Error): Workspace {
  if (raw?.v !== 1 || !Array.isArray(raw.cases)) throw bad;
  const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
  const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : fallback);
  const side = (s: any): SideState => {
    if (typeof s?.code !== 'string' || !Object.hasOwn(STARTERS, str(s.language))) throw bad;
    return { language: s.language, drafts: { [s.language]: { toolchain: str(s.toolchain), standard: str(s.standard), mode: str(s.mode), flags: str(s.flags), code: s.code } } };
  };
  const one = (c: any, i: number): Case => {
    const base = { id: newId(), name: str(c?.name, `Input ${i + 1}`).slice(0, 80), ...(c?.expected ? { expected: str(c.expected) } : {}) };
    if (!c?.gen) return { ...base, stdin: str(c?.stdin) };
    const gen = { template: str(c.gen.template), n: num(c.gen.n, 0, 1_000_000, 0), seed: num(c.gen.seed, 0, 1e9, 0), ...(SHAPES.includes(c.gen.shape) ? { shape: str(c.gen.shape) } : {}) };
    try {
      return { ...base, gen, stdin: expandTemplate(gen.template, gen.n, gen.seed, gen.shape) };
    } catch {
      throw bad;
    }
  };
  const cases = raw.cases.slice(0, 50).map(one);
  const { scaling: sc, hunt: h, probe: pr, settings: st } = BLANK;
  return {
    a: side(raw.a),
    b: side(raw.b),
    cases: cases.length ? cases : BLANK.cases,
    scaling: { enabled: raw.scaling?.enabled === true, template: str(raw.scaling?.template, sc.template), sizes: str(raw.scaling?.sizes, sc.sizes) },
    hunt: { template: str(raw.hunt?.template, h.template), min: num(raw.hunt?.min, 0, 1e5, h.min), max: num(raw.hunt?.max, 0, 1e5, h.max), seconds: num(raw.hunt?.seconds, 1, 300, h.seconds) },
    probe: { template: str(raw.probe?.template, pr.template), n: num(raw.probe?.n, 1, 1e6, pr.n), seconds: num(raw.probe?.seconds, 0.2, 20, pr.seconds) },
    settings: {
      effort: (['quick', 'standard', 'thorough'] as const).find((e) => e === raw.settings?.effort) ?? st.effort,
      timeoutSeconds: num(raw.settings?.timeoutSeconds, 1, 120, st.timeoutSeconds),
      memoryMB: num(raw.settings?.memoryMB, 64, 65536, st.memoryMB),
      compare: ['lines', 'tokens', 'float', 'unordered', 'exact'].find((m) => m === raw.settings?.compare) ?? st.compare,
      tolerance: num(raw.settings?.tolerance, 0, 1, st.tolerance),
    },
  };
}

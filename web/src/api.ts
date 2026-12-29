import { cloudLanguages, runInCloud } from '../../engine/cloud/client.js';
import type { Environment, FailureEvent, JobEvent, Language, Place, RunOutput, TestEvent } from './types';

/** The engine's own source: it is sent to the cloud machine and does the measuring there. */
const source = import.meta.glob<string>(['../../engine/*.js', '../../engine/cloud/sandbox.js', '../../engine/cloud/preload.js', '../../native/runner.c'], { query: '?raw', import: 'default' });
let engine: Promise<Record<string, string>> | undefined;
const engineFiles = () =>
  (engine ??= Promise.all(Object.entries(source).map(async ([name, load]) => [name.replace('../../', ''), await load()] as const)).then(Object.fromEntries));

type Side = { language: string; toolchain: string };
let cloud: Language[] = [];
const withSpec = <T extends Side>(s: T) => ({ ...s, spec: cloud.find((l) => l.id === s.language)?.toolchains.find((t) => t.id === s.toolchain) });
const jobs = new Map<string, AbortController>();

async function inCloud(id: string, body: object, onEvent: (e: any) => void) {
  const job = new AbortController();
  jobs.set(id, job);
  try {
    await runInCloud(body, await engineFiles(), onEvent, job.signal);
  } catch (e) {
    if (!job.signal.aborted) throw e;
    onEvent({ type: 'cancelled' });
  } finally {
    jobs.delete(id);
  }
}

async function request(path: string, body?: unknown): Promise<Response> {
  let r: Response;
  try {
    r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Hiyu’s engine is not responding. Check that it is still running, then try again.');
  }
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `The engine answered with status ${r.status}.`);
  return r;
}

export async function getEnvironment(place: Place): Promise<Environment> {
  if (place === 'local') return request('/api/environment').then((r) => r.json());
  cloud = (await cloudLanguages()) as Language[];
  return { languages: cloud, system: { cpu: '', threads: 0, memory: 0, os: '' }, config: { paths: [] } };
}
export const rescan = (): Promise<Environment> => request('/api/rescan', {}).then((r) => r.json());
export const savePaths = (paths: string[]): Promise<Environment> => request('/api/config', { paths }).then((r) => r.json());
export async function cancel(id: string) {
  const job = jobs.get(id);
  if (job) job.abort();
  else await request('/api/cancel', { id });
}

type RunRequest = { id: string; which: string; side: Side; stdin: string; settings: object };
type RunAnswer = RunOutput | FailureEvent | { type: 'cancelled' };
export async function runOne(place: Place, { id, ...body }: RunRequest): Promise<RunAnswer> {
  if (place === 'local') return request('/api/run', { id, ...body }).then((r) => r.json());
  let answer: RunAnswer | undefined;
  await inCloud(id, { kind: 'run', ...body, side: withSpec(body.side) }, (e) => e.type !== 'stage' && (answer = e));
  return answer!;
}

type Streamed = { id: string; a?: Side; b?: Side; variants?: Side[] };
export const runTest = (place: Place, body: Streamed, onEvent: (e: TestEvent) => void) => stream(place, 'test', body, onEvent);
export const runJob = <T,>(place: Place, kind: 'hunt' | 'rank', body: Streamed, onEvent: (e: JobEvent<T>) => void) => stream(place, kind, body, onEvent);

/** Streams one job; events arrive as one JSON object per line. */
async function stream(place: Place, kind: 'test' | 'hunt' | 'rank', { id, ...body }: Streamed, onEvent: (e: any) => void) {
  if (place === 'cloud') return inCloud(id, { kind, ...body, ...(body.variants ? { variants: body.variants.map(withSpec) } : { a: withSpec(body.a!), b: withSpec(body.b!) }) }, onEvent);
  const r = await request(`/api/${kind}`, { id, ...body });
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  let finished = false;
  for (;;) {
    let chunk;
    try {
      chunk = await reader.read();
    } catch {
      break;
    }
    if (chunk.done) break;
    const lines = (rest + chunk.value).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.type !== 'stage' && event.type !== 'sample') finished = true;
      onEvent(event);
    }
  }
  if (!finished) throw new Error('The connection to the engine was lost before the test finished.');
}

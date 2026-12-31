// Two experiments about limits: which arrangement of the input hurts most, and how large an
// input each program can take in a given time.
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { compareOutputs } from './compare.js';
import { expandTemplate, SHAPES } from './inputs.js';
import { clockOf, timer } from './lab.js';
import { locateRunner } from './runner.js';
import { build, clamp, CLOUD, EFFORT, Failure, outputHead, resolveLimits, resolveSettings, resolveSide, workspace, runProgram } from './session.js';
import { median, speedup } from './stats.js';

const NAME = { a: 'reference', b: 'candidate' };
const MAX_N = 1_000_000_000;
const SMALLEST = 10;
const MAX_TEXT = { cloud: 12 * 1024 * 1024, local: 48 * 1024 * 1024 };

async function both(request, emit, signal, work) {
  await locateRunner();
  const settings = resolveSettings(request.settings);
  const sides = await Promise.all([resolveSide(request.a, 'a'), resolveSide(request.b, 'b')]);
  const clock = clockOf(request);
  const time = timer(request);
  return workspace(async (root) => {
    emit({ type: 'stage', stage: 'build' });
    const programs = {};
    const broken = [];
    for (const s of sides) {
      s.clock = clock;
      try {
        programs[s.side] = await build(s, path.join(root, s.side), s.code, signal);
      } catch (e) {
        if (!(e instanceof Failure)) throw e;
        broken.push(e);
      }
    }
    if (broken.length) throw new Failure('compile', `The ${broken.map((f) => NAME[f.detail.side]).join(' and the ')} did not compile.`, { sides: broken.map((f) => ({ ...f.detail, message: f.message })) });
    return work({ root, programs, settings, clock, time, limits: resolveLimits(settings, request.cloud) });
  });
}

const templateOf = (request, n) => {
  const template = String(request.probe?.template ?? '');
  try {
    expandTemplate(template, n);
  } catch (e) {
    throw new Failure('setup', `Input template: ${e.message}`);
  }
  return template;
};

/** Times both programs on the same values in different arrangements: sorted, reversed, all equal... */
export async function runShapes(request, emit, signal) {
  const n = Math.floor(Number(request.probe?.n));
  if (!(n >= 1 && n <= 1_000_000)) throw new Failure('setup', 'Choose a size from 1 to 1,000,000.');
  const template = templateOf(request, n);
  const seen = new Map();
  for (const shape of SHAPES) {
    const text = expandTemplate(template, n, 0, shape);
    // A template without lists, or a permutation that cannot repeat values, gives the same text.
    if (!seen.has(text)) seen.set(text, shape);
  }
  if (seen.size < 2) throw new Failure('setup', 'This template has no list to rearrange. Use one such as {{ints n 1 1000}}, {{perm n}} or {{string n abc}}.');

  return both(request, emit, signal, async ({ root, programs, settings, clock, time, limits }) => {
    const rows = [];
    for (const [text, shape] of seen) {
      const input = { name: shape, file: path.join(root, `${shape}.txt`) };
      await writeFile(input.file, text);
      rows.push({ shape, input, status: 'ok', note: '', failed: [], times: { a: [], b: [] } });
    }
    const once = async (row, first, use = limits) => {
      const out = {};
      for (const s of first ? ['a', 'b'] : ['b', 'a']) out[s] = await runProgram(programs[s], row.input, use, signal);
      return out;
    };
    // The first start in the cloud loads the language from a slow disk; do not blame the program.
    if (request.cloud) await once(rows[0], true, { ...limits, timeoutMs: CLOUD.coldStartMs });

    let passMs = 0;
    for (const [i, row] of rows.entries()) {
      emit({ type: 'stage', stage: 'shapes', done: i, total: rows.length });
      if (i > 1 && time.remaining() < 2 * limits.timeoutMs * 0.2 + 14_000) {
        Object.assign(row, { status: 'skipped', note: 'No time was left on the cloud machine.' });
        continue;
      }
      const started = performance.now();
      const r = await once(row, true);
      const failed = ['a', 'b'].filter((s) => r[s].problem);
      if (failed.length) {
        if (!i) throw new Failure('runtime', `The ${NAME[failed[0]]} failed on the random input: ${r[failed[0]].problem}.`, { side: failed[0], log: await outputHead(r[failed[0]].stderr, 4000, programs[failed[0]].dir) });
        Object.assign(row, { status: 'crash', failed, note: failed.map((s) => `The ${NAME[s]} failed: ${r[s].problem}.`).join(' ') });
        continue;
      }
      const [ta, tb] = await Promise.all(['a', 'b'].map((s) => readFile(r[s].stdout, 'utf8')));
      if (!compareOutputs(ta, tb, settings.compare).equal) Object.assign(row, { status: 'differs', note: 'The programs print different answers.' });
      else passMs += performance.now() - started;
    }

    const alive = () => rows.filter((r) => r.status === 'ok');
    const plan = EFFORT[settings.effort];
    const budget = Math.min(plan.budgetMs, time.remaining() * 0.8);
    const rounds = Math.max(3, Math.min(plan.rounds, Math.floor(budget / Math.max(passMs, 1))));
    const start = performance.now();
    for (let r = 0; r < rounds; r++) {
      const each = r ? (performance.now() - start) / r : passMs;
      if (r >= 3 && time.remaining() < each * 1.5 + 5000) break;
      if (time.remaining() < each * 1.2) throw new Failure('runtime', 'The cloud machine ran out of time. Choose a smaller size, or try again.', { slow: true });
      emit({ type: 'stage', stage: 'measure', done: r, total: rounds });
      const turn = alive();
      for (let i = 0; i < turn.length; i++) {
        const row = turn[(i + r) % turn.length];
        const t = await once(row, r % 2 === 0);
        const failed = ['a', 'b'].filter((s) => t[s].problem);
        if (failed.length) Object.assign(row, { status: 'crash', failed, note: failed.map((s) => `The ${NAME[s]} failed in round ${r + 1}: ${t[s].problem}.`).join(' ') });
        else for (const s of ['a', 'b']) row.times[s].push(t[s][clock]);
      }
    }
    if (rows[0].status !== 'ok') throw new Failure('runtime', `The random input stopped working partway. ${rows[0].note}`);
    const base = { a: median(rows[0].times.a), b: median(rows[0].times.b) };
    return {
      id: randomUUID(),
      cloud: Boolean(request.cloud),
      n,
      template,
      rounds: rows[0].times.a.length,
      rows: rows.map(({ shape, status, note, failed, times }) => {
        if (status !== 'ok') return { shape, status, note, failed, a: null, b: null, speed: null, slowdown: null };
        const ms = { a: median(times.a), b: median(times.b) };
        return { shape, status, note, failed, ...ms, speed: speedup(times.a, times.b), slowdown: { a: ms.a / base.a, b: ms.b / base.b } };
      }),
    };
  });
}

const round3 = (n) => Number(n.toPrecision(3));

/** Finds the largest n that each program finishes within the time limit, by running it. */
export async function runReach(request, emit, signal) {
  const limitMs = clamp(request.probe?.seconds, 0.2, request.cloud ? 3 : 20, 1) * 1000;
  const template = templateOf(request, SMALLEST);
  const maxText = MAX_TEXT[request.cloud ? 'cloud' : 'local'];

  return both(request, emit, signal, async ({ root, programs, settings, clock, time, limits }) => {
    const input = { name: 'probe', file: path.join(root, 'probe.txt') };
    // Waiting for a turn on a shared machine does not count, so the clock there gets more room.
    const use = request.cloud ? { ...limits, cpuMs: Infinity, timeoutMs: Math.min(limitMs * 3 + 2000, CLOUD.elapsedMs) } : { ...limits, timeoutMs: Math.ceil(limitMs * 1.3 + 100) };
    let size = { n: SMALLEST, bytes: expandTemplate(template, SMALLEST).length };

    const attempt = async (side, n) => {
      if (size.bytes > 1000 && size.bytes * (n / size.n) > maxText * 1.2) return { ok: false, why: 'input' };
      let text;
      try {
        text = expandTemplate(template, n);
      } catch {
        return { ok: false, why: 'input' };
      }
      if (text.length > maxText) return { ok: false, why: 'input' };
      size = { n, bytes: text.length };
      await writeFile(input.file, text);
      let r = await runProgram(programs[side], input, use, signal);
      // One slow run can be bad luck, so a near miss gets a second chance.
      if (r.status !== 'timeout' && !r.problem && r[clock] > limitMs && r[clock] < limitMs * 1.25) r = await runProgram(programs[side], input, use, signal);
      if (r.status === 'timeout') return { ok: false, why: 'time' };
      if (r.problem) return { ok: false, why: 'crash', note: r.problem };
      return r[clock] > limitMs ? { ok: false, why: 'time' } : { ok: true, ms: r[clock] };
    };

    const search = async (side, share) => {
      const started = performance.now();
      const allowed = (time.remaining() - 6000) * share;
      const over = () => performance.now() - started > allowed;
      if (request.cloud) {
        await writeFile(input.file, expandTemplate(template, SMALLEST));
        await runProgram(programs[side], input, { ...limits, timeoutMs: CLOUD.coldStartMs }, signal);
      }
      const points = [];
      let best = null;
      let fail = null;
      let n = SMALLEST;
      const step = async (at) => {
        emit({ type: 'stage', stage: 'reach', side, n: at });
        const r = await attempt(side, at);
        if (r.ok) {
          best = { n: at, ms: r.ms };
          points.push(best);
        } else fail = { n: at, ...r };
        return r.ok;
      };
      while (!fail && !over()) {
        if (!(await step(n)) || n >= MAX_N) break;
        n = Math.min(MAX_N, round3(n * (best.ms < limitMs * 0.1 ? 4 : 2)));
      }
      // Narrow it down to about 4%. Where the input itself is the limit, there is nothing to narrow.
      while (best && fail && fail.why !== 'input' && fail.n / best.n > 1.04 && !over()) {
        const mid = round3(Math.sqrt(best.n * fail.n));
        if (mid <= best.n || mid >= fail.n) break;
        await step(mid);
      }
      const settled = fail && fail.why !== 'input' && (!best || fail.n / best.n <= 1.1);
      return { n: best?.n ?? 0, ms: best?.ms ?? null, next: fail?.n ?? null, why: settled || fail?.why === 'input' ? fail.why : fail ? 'stopped' : n >= MAX_N && best?.n >= MAX_N ? 'cap' : 'stopped', note: fail?.note ?? '', exact: Boolean(settled), points };
    };

    const a = await search('a', 0.5);
    const b = await search('b', 1);
    // A limit only means something if the answers are right at that size.
    let agree = null;
    const shared = Math.min(a.n, b.n);
    if (shared && time.remaining() > limitMs * 2 + 3000) {
      await writeFile(input.file, expandTemplate(template, shared));
      const runs = [];
      for (const s of ['a', 'b']) runs.push(await runProgram(programs[s], input, { ...limits, timeoutMs: Math.max(limits.timeoutMs, use.timeoutMs) }, signal));
      if (runs.every((r) => !r.problem)) agree = compareOutputs(...(await Promise.all(runs.map((r) => readFile(r.stdout, 'utf8')))), settings.compare).equal;
    }
    return { id: randomUUID(), cloud: Boolean(request.cloud), seconds: limitMs / 1000, template, a, b, shared, agree };
  });
}

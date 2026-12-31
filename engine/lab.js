// Two experiments that reuse the comparison's machinery: hunting for an input on which two
// programs disagree, and ranking different builds of one program.
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { compareOutputs } from './compare.js';
import { expandTemplate } from './inputs.js';
import { locateRunner } from './runner.js';
import { build, clamp, CLOUD, describe, EFFORT, Failure, outputHead, resolveInputs, resolveLimits, resolveSettings, resolveSide, runProgram, workspace } from './session.js';
import { median, rng, speedup } from './stats.js';
import { systemInfo } from './toolchains.js';

const KEEP = 4000; // characters of output worth showing
const MAX_TRIES = 5000;
const SHRINK_TRIES = 80;
export const MAX_VARIANTS = { cloud: 8, local: 12 };

export const clockOf = (request) => (request.cloud ? 'cpuMs' : 'wallMs');
export const timer = (request) => {
  const started = performance.now();
  return { spent: () => performance.now() - started, remaining: () => (request.cloud ? started + request.cloud.deadlineMs - performance.now() : Infinity) };
};

/** Sizes to try, small ones first: a short counterexample is easier to understand. */
export function huntSizes(min, max, steps = 50) {
  const span = max - min;
  if (span < steps) return Array.from({ length: span + 1 }, (_, i) => min + i);
  return [...new Set(Array.from({ length: steps }, (_, i) => Math.round(min + span * (i / (steps - 1)) ** 2)))];
}

function resolveHunt(request) {
  const h = request.hunt ?? {};
  const min = Math.floor(Number(h.min));
  const max = Math.floor(Number(h.max));
  if (!(min >= 0) || !(max >= min) || max > 100_000) throw new Failure('setup', 'Choose sizes from 0 to 100,000, the smallest first.');
  const template = String(h.template ?? '');
  try {
    for (const n of [min, max]) expandTemplate(template, n);
  } catch (e) {
    throw new Failure('setup', `Input template: ${e.message}`);
  }
  return { min, max, template, ms: clamp(h.seconds, 1, request.cloud ? 40 : 300, 20) * 1000, random: /\{\{\s*[a-z]+\s+/i.test(template) };
}

/**
 * Feeds both programs random inputs until they disagree or time runs out, then looks for a
 * smaller input that still shows the problem.
 */
export async function runHunt(request, emit, signal) {
  await locateRunner();
  const settings = resolveSettings(request.settings);
  const hunt = resolveHunt(request);
  const [a, b] = await Promise.all([resolveSide(request.a, 'a'), resolveSide(request.b, 'b')]);
  a.clock = b.clock = clockOf(request);
  const limits = resolveLimits(settings, request.cloud);
  const time = timer(request);

  return workspace(async (root) => {
    emit({ type: 'stage', stage: 'build' });
    const programs = [];
    const broken = [];
    for (const s of [a, b]) {
      try {
        programs.push(await build(s, path.join(root, s.side), s.code, signal));
      } catch (e) {
        if (!(e instanceof Failure)) throw e;
        broken.push(e);
      }
    }
    if (broken.length) throw new Failure('compile', `The ${broken.map((f) => (f.detail.side === 'a' ? 'reference' : 'candidate')).join(' and the ')} did not compile.`, { sides: broken.map((f) => ({ ...f.detail, message: f.message })) });

    const input = { name: 'random', file: path.join(root, 'input.txt') };
    const both = async (n, seed, use = limits) => {
      const text = expandTemplate(hunt.template, n, seed);
      await writeFile(input.file, text);
      const [ra, rb] = await Promise.all(programs.map((p) => runProgram(p, input, use, signal)));
      if (ra.problem || rb.problem) return { n, seed, text, kind: 'crash', runs: [ra, rb] };
      const [ta, tb] = await Promise.all([readFile(ra.stdout, 'utf8'), readFile(rb.stdout, 'utf8')]);
      const verdict = compareOutputs(ta, tb, settings.compare);
      return verdict.equal ? null : { n, seed, text, kind: 'mismatch', diff: verdict.diff, runs: [ra, rb] };
    };

    // The first start in the cloud loads the language from a slow disk; do not blame the program.
    if (request.cloud) await both(hunt.min, 0, { ...limits, timeoutMs: CLOUD.coldStartMs });

    const sizes = huntSizes(hunt.min, hunt.max);
    // Without anything random in it, each size gives one input only.
    const most = hunt.random ? MAX_TRIES : sizes.length;
    const huntStart = performance.now();
    const over = () => performance.now() - huntStart > hunt.ms || time.remaining() < 6000;
    let tried = 0;
    let unsteady = 0;
    let largest = hunt.min;
    let found = null;
    let told = 0;
    while (!found && tried < most && (tried === 0 || !over())) {
      const n = sizes[tried % sizes.length];
      if (performance.now() - told > 400) {
        told = performance.now();
        emit({ type: 'stage', stage: 'hunt', done: tried, n });
      }
      const hit = await both(n, tried);
      tried++;
      largest = Math.max(largest, n);
      // A difference that does not happen again comes from the program, not from this input.
      if (hit) {
        found = await both(n, hit.seed);
        if (!found) unsteady++;
      }
    }

    if (found && hunt.random) {
      const start = performance.now();
      const from = found.text.length;
      for (let i = 0; i < SHRINK_TRIES && from > 1 && performance.now() - start < 8000 && time.remaining() > 4000; i++) {
        if (performance.now() - told > 400) {
          told = performance.now();
          emit({ type: 'stage', stage: 'shrink', done: i, total: SHRINK_TRIES });
        }
        const lower = sizes.filter((n) => n < found.n);
        const n = i % 2 && lower.length ? lower[Math.floor((i * 7919) % lower.length)] : found.n;
        const seed = MAX_TRIES + i;
        if (expandTemplate(hunt.template, n, seed).length >= found.text.length) continue;
        const hit = await both(n, seed);
        if (hit && hit.kind === found.kind) found = hit;
      }
      // The files on disk belong to the last try, so run the winner once more.
      found = (await both(found.n, found.seed)) ?? found;
    }

    return {
      tried,
      unsteady,
      largest,
      seconds: (performance.now() - huntStart) / 1000,
      random: hunt.random,
      found: found && {
        kind: found.kind,
        n: found.n,
        seed: found.seed,
        template: hunt.template,
        stdin: found.text.slice(0, KEEP),
        stdinBytes: Buffer.byteLength(found.text),
        diff: found.diff ?? null,
        sides: await Promise.all(found.runs.map(async (r, i) => ({
          side: i ? 'b' : 'a',
          problem: r.problem,
          stdout: (await outputHead(r.stdout, KEEP)),
          stderr: r.problem ? await outputHead(r.stderr, KEEP, programs[i].dir) : '',
        }))),
      },
    };
  });
}

/** Equal for builds that came out as the same program, byte for byte; null where there is no program file. */
async function fingerprint(program) {
  if (!program.run.cmd.startsWith(program.dir)) return null;
  const file = await readFile(program.run.cmd).catch(() => null);
  if (!file) return null;
  if (file.length > 0x40 && file.toString('latin1', 0, 2) === 'MZ') {
    // Windows programs carry the time they were built, and a checksum that includes it.
    const pe = file.readUInt32LE(0x3c);
    if (pe + 92 <= file.length) {
      file.fill(0, pe + 8, pe + 12);
      file.fill(0, pe + 88, pe + 92);
    }
  }
  return createHash('sha256').update(file).digest('hex');
}

/** Builds one program in several ways, checks that they all agree, and times them in turns. */
export const runRank = (request, emit, signal) => rankBuilds(request, MAX_VARIANTS[request.cloud ? 'cloud' : 'local'], emit, signal);

export async function rankBuilds(request, most, emit, signal) {
  await locateRunner();
  const settings = resolveSettings(request.settings);
  const limits = resolveLimits(settings, request.cloud);
  const wanted = Array.isArray(request.variants) ? request.variants : [];
  if (wanted.length < 2) throw new Failure('setup', 'Choose at least two builds to compare.');
  if (wanted.length > most) throw new Failure('setup', `Choose at most ${most} builds.`);
  const which = request.which === 'b' ? 'b' : 'a';
  const sides = await Promise.all(wanted.map((v) => resolveSide(v, which)));
  const { cases } = resolveInputs({ cases: request.cases });
  const clock = clockOf(request);
  const time = timer(request);

  return workspace(async (root) => {
    for (const [i, input] of cases.entries()) {
      input.file = path.join(root, `input-${i}.txt`);
      await writeFile(input.file, input.text);
    }
    const rows = sides.map((s, i) => ({ index: i, ...describe(s), status: 'ok', note: '', log: '', times: [], peakBytes: 0, artifactBytes: null, compileMs: null, twin: null }));
    const drop = (row, status, note, log = '') => Object.assign(row, { status, note, log: log.slice(0, KEEP) });
    const programs = new Map();
    const onePass = async (row, use = limits) => {
      const program = programs.get(row.index);
      const pass = { ms: 0, wall: 0, peak: 0, outputs: [] };
      for (const input of cases) {
        const r = await runProgram(program, input, use, signal);
        if (r.problem) return { problem: r.problem, log: await outputHead(r.stderr, KEEP, program.dir) };
        pass.ms += r[clock];
        pass.wall += r.wallMs;
        pass.peak = Math.max(pass.peak, r.peakBytes);
        pass.outputs.push(r.stdout);
      }
      return pass;
    };

    // --- Build. Cloud machines spend most of a build waiting for their disk, so a few builds
    // share the wait there. The first one goes alone and loads the compiler for the others.
    let built = 0;
    const make = async (row) => {
      emit({ type: 'stage', stage: 'build', done: built, total: rows.length });
      // The first two are always tried; without them there is nothing to compare.
      if (row.index > 1 && time.remaining() < 26_000) drop(row, 'skipped', 'No time was left on the cloud machine.');
      else {
        try {
          const side = { ...sides[row.index], clock };
          const program = await build(side, path.join(root, `v${row.index}`), side.code, signal);
          programs.set(row.index, program);
          row.artifactBytes = program.artifactBytes;
          row.compileMs = program.compileMs;
        } catch (e) {
          if (!(e instanceof Failure)) throw e;
          drop(row, 'compile', e.message, e.detail.log);
        }
      }
      built++;
    };
    const [firstRow, ...others] = rows;
    await make(firstRow);
    await Promise.all(Array.from({ length: request.cloud ? 3 : 1 }, async () => {
      for (let row; (row = others.shift()); ) await make(row);
    }));

    // --- Builds that came out identical are measured once; timing them apart would only show noise.
    const prints = new Map();
    for (const row of rows.filter((r) => r.status === 'ok')) {
      const print = await fingerprint(programs.get(row.index));
      if (print && prints.has(print)) row.twin = prints.get(print);
      else if (print) prints.set(print, row.index);
    }

    // --- Check that every build prints the same.
    let expected = null;
    let passMs = 0;
    for (const row of rows.filter((r) => r.status === 'ok' && r.twin === null)) {
      if (row.index > 1 && time.remaining() < 18_000) {
        drop(row, 'skipped', 'No time was left on the cloud machine.');
        continue;
      }
      const first = await onePass(row, request.cloud ? { ...limits, timeoutMs: CLOUD.coldStartMs } : limits);
      if (first.problem) {
        drop(row, 'crash', `It failed: ${first.problem}.`, first.log);
        continue;
      }
      const outputs = await Promise.all(first.outputs.map((f) => readFile(f, 'utf8')));
      if (!expected) expected = outputs;
      else {
        const at = outputs.findIndex((o, i) => !compareOutputs(expected[i], o, settings.compare).equal);
        if (at >= 0) {
          drop(row, 'differs', `It prints a different answer on “${cases[at].name}”.`);
          continue;
        }
      }
      passMs += first.wall;
    }

    // --- Measure in turns, in a new order every round. With a fixed order, a build that always
    // follows the same neighbour can look faster or slower than it is.
    const rand = rng(rows.length);
    const plan = EFFORT[settings.effort];
    const alive = () => rows.filter((r) => r.status === 'ok' && r.twin === null);
    // Even a single distinct program is timed, so that its row shows numbers.
    if (alive().length) {
      const budget = Math.min(plan.budgetMs, time.remaining() * 0.8);
      const rounds = Math.max(3, Math.min(plan.rounds, Math.floor(budget / (passMs + 25 * alive().length * cases.length))));
      const start = performance.now();
      for (let r = 0; r < rounds; r++) {
        const each = r ? (performance.now() - start) / r : passMs;
        if (r >= 3 && time.remaining() < each * 1.5 + 5000) break;
        if (time.remaining() < each * 1.2) throw new Failure('runtime', 'The cloud machine ran out of time. Choose fewer builds or a smaller input, or try again.', { slow: true });
        emit({ type: 'stage', stage: 'measure', done: r, total: rounds });
        const turn = alive();
        for (let i = turn.length - 1; i > 0; i--) {
          const j = Math.floor(rand() * (i + 1));
          [turn[i], turn[j]] = [turn[j], turn[i]];
        }
        for (const row of turn) {
          const pass = await onePass(row);
          if (pass.problem) drop(row, 'crash', `It failed in round ${r + 1}: ${pass.problem}.`, pass.log);
          else {
            row.times.push(pass.ms);
            row.peakBytes = Math.max(row.peakBytes, pass.peak);
          }
        }
      }
    }

    for (const row of rows) {
      if (row.twin === null) continue;
      const { status, note, log, times, peakBytes } = rows[row.twin];
      Object.assign(row, { status, note, log, times, peakBytes });
    }
    const base = rows.find((r) => r.status === 'ok');
    return {
      id: randomUUID(),
      cloud: Boolean(request.cloud),
      which,
      baseline: base?.index ?? null,
      rounds: base?.times.length ?? 0,
      inputs: cases.length,
      system: systemInfo(),
      rows: rows.map((r) => ({
        ...r,
        medianMs: r.status === 'ok' && r.times.length ? median(r.times) : null,
        speed: r.status === 'ok' && r.times.length && base ? (r === base ? { value: 1, low: 1, high: 1, verdict: 'same' } : speedup(base.times, r.times)) : null,
      })),
    };
  });
}

// One comparison, start to finish: build both programs, prove they agree, then measure them.
import { randomUUID } from 'node:crypto';
import { open, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { COMPARE_MODES, compareOutputs } from './compare.js';
import { expandTemplate } from './inputs.js';
import { languageById } from './languages.js';
import { codeMetrics } from './metrics.js';
import { locateRunner, measure } from './runner.js';
import { growth, median, speedup, stdev, summarize } from './stats.js';
import { getToolchains, systemInfo } from './toolchains.js';

const MB = 1024 * 1024;
const COMPILE_LIMITS = { timeoutMs: 90_000, memoryBytes: 0, outputBytes: 8 * MB };
const OUTPUT_LIMIT = 64 * MB;
/** A cloud machine is borrowed for a limited time and is smaller than most computers. */
export const CLOUD = { timeoutMs: 20_000, elapsedMs: 25_000, coldStartMs: 30_000, memoryMB: 1200, outputBytes: 16 * MB, returnBytes: 64 * 1024 };
const STARTUP_ROUNDS = 9;

export const EFFORT = {
  quick: { warmups: 1, rounds: 8, budgetMs: 12_000 },
  standard: { warmups: 1, rounds: 15, budgetMs: 40_000 },
  thorough: { warmups: 2, rounds: 40, budgetMs: 150_000 },
};

/** A problem the user can act on; reported as a result instead of as a server error. */
export class Failure extends Error {
  constructor(kind, message, detail = {}) {
    super(message);
    this.kind = kind;
    this.detail = detail;
  }
}

// ---- Request validation ---------------------------------------------------------------

export function splitFlags(text) {
  const flags = [];
  for (const m of String(text ?? '').matchAll(/(?:"([^"]*)"|'([^']*)'|[^\s"'])+/g)) flags.push(m[0].replace(/"([^"]*)"|'([^']*)'/g, '$1$2'));
  return flags;
}

export async function resolveSide(input, side) {
  const who = side === 'a' ? 'reference' : 'candidate';
  const language = languageById.get(input?.language);
  if (!language) throw new Failure('setup', `Choose a language for the ${who}.`, { side });
  if (typeof input.code !== 'string' || !input.code.trim()) throw new Failure('setup', `The ${who} has no code yet.`, { side });
  if (input.code.length > 2 * MB) throw new Failure('setup', `The ${who} is larger than 2 MB.`, { side });
  const known = (await getToolchains()).find((l) => l.id === language.id).toolchains;
  if (!known.length) throw new Failure('setup', `${language.label} is not installed on this computer. ${language.hint}`, { side });
  const toolchain = known.find((t) => t.id === input.toolchain);
  if (!toolchain) throw new Failure('setup', `The version chosen for the ${who} is no longer available. Pick another one.`, { side });
  const standard = toolchain.standards.find((s) => s.value === input.standard);
  const mode = toolchain.modes.find((m) => m.value === input.mode);
  if (!standard || !mode) throw new Failure('setup', `${toolchain.name} does not support the options chosen for the ${who}.`, { side });
  return { side, language, toolchain, standard: standard.value, mode: mode.value, flags: splitFlags(input.flags), code: input.code, labels: { standard: standard.label, mode: mode.label } };
}

export const describe = (s) => ({
  language: s.language.id,
  languageLabel: s.language.label,
  toolchain: s.toolchain.name,
  standard: s.labels.standard,
  mode: s.labels.mode,
  flags: s.flags.join(' '),
});

export const clamp = (v, lo, hi, fallback) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : fallback);

export function resolveLimits(settings, cloud) {
  return {
    // In the cloud the chosen limit counts processor time; elapsed time includes waiting for a turn.
    timeoutMs: cloud ? CLOUD.elapsedMs : settings.timeoutMs,
    cpuMs: cloud ? Math.min(settings.timeoutMs, CLOUD.timeoutMs) : Infinity,
    memoryBytes: (cloud ? Math.min(settings.memoryMB, CLOUD.memoryMB) : settings.memoryMB) * MB,
    outputBytes: cloud ? CLOUD.outputBytes : OUTPUT_LIMIT,
  };
}

export function resolveSettings(s = {}) {
  return {
    effort: Object.hasOwn(EFFORT, s.effort) ? s.effort : 'standard',
    timeoutMs: clamp(s.timeoutSeconds, 1, 120, 10) * 1000,
    memoryMB: clamp(s.memoryMB, 64, 65536, 2048),
    compare: { mode: COMPARE_MODES.includes(s.compare) ? s.compare : 'lines', tolerance: clamp(s.tolerance, 0, 1, 1e-6) },
  };
}

export function resolveInputs(request) {
  const cases = Array.isArray(request.cases) ? request.cases : [];
  if (cases.length > 50) throw new Failure('setup', 'Use at most 50 inputs in one test.');
  const list = cases.map((c, i) => ({ name: String(c?.name || `Input ${i + 1}`).slice(0, 80), text: String(c?.stdin ?? ''), expected: String(c?.expected ?? '') }));
  if (!list.length) list.push({ name: 'No input', text: '', expected: '' });

  const sizes = [];
  if (request.scaling?.enabled) {
    const wanted = [...new Set((request.scaling.sizes ?? []).map((n) => Math.floor(Number(n))))].filter((n) => n > 0).sort((a, b) => a - b);
    if (wanted.length < 2) throw new Failure('setup', 'The scaling test needs at least two different sizes.');
    if (wanted.length > 12) throw new Failure('setup', 'The scaling test takes at most 12 sizes.');
    for (const n of wanted) {
      try {
        sizes.push({ n, name: `n = ${n.toLocaleString('en-US')}`, text: expandTemplate(String(request.scaling.template ?? ''), n) });
      } catch (e) {
        throw new Failure('setup', `Scaling input: ${e.message}`);
      }
    }
  }
  return { cases: list, sizes };
}

// ---- Building -------------------------------------------------------------------------

function environment(side, extra) {
  const env = { ...process.env, ...extra };
  // Never let a program inherit Electron's own switches.
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  // Colour codes in the output would make equal answers look different.
  delete env.FORCE_COLOR;
  delete env.CLICOLOR_FORCE;
  env.NO_COLOR = '1';
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  // The compiler's own runtime libraries must win over other copies on PATH.
  env[key] = [path.dirname(side.toolchain.path), env.EXTRA_PATH, env[key]].filter(Boolean).join(path.delimiter);
  delete env.EXTRA_PATH;
  return env;
}

async function head(file, bytes) {
  const handle = await open(file).catch(() => null);
  if (!handle) return '';
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(bytes), 0, bytes, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

const hidePaths = (text, dir) => text.replaceAll(dir + path.sep, '').replaceAll(dir.replaceAll('\\', '/') + '/', '').replaceAll(dir, '.').replace(/\r\n/g, '\n').trim();

/** The start of an output file, without the temporary folder's name. */
export const outputHead = async (file, bytes, dir) => (dir ? hidePaths(await head(file, bytes), dir) : head(file, bytes));

/** Turn compiler or traceback text into editor markers. */
export function parseDiagnostics(text) {
  const out = [];
  const add = (line, column, severity, message) => {
    if (out.length < 50) out.push({ line: Number(line), column: Number(column) || 1, severity: /warn/i.test(severity) ? 'warning' : 'error', message });
  };
  const lines = text.split('\n');
  lines.forEach((l, i) => {
    let m;
    if ((m = /^(?:\.[\\/])?\w+\.(?:cpp|c|java|go):(\d+):(?:(\d+):)?\s*(?:(fatal error|error|warning|note):\s*)?(.+)$/.exec(l))) {
      if (m[3] !== 'note') add(m[1], m[2], m[3] ?? 'error', m[4]);
    } else if ((m = /^\s*-->\s*\w+\.rs:(\d+):(\d+)/.exec(l))) {
      const title = lines.slice(0, i).findLast((x) => /^(error|warning)/.test(x)) ?? 'error';
      add(m[1], m[2], title, title.replace(/^\w+(\[\w+\])?:\s*/, ''));
    } else if ((m = /\w+\.cs\((\d+),(\d+)\):\s*(error|warning)\s+(\w+:.*?)(?:\s\[.*\])?$/.exec(l))) {
      if (!out.some((d) => d.line === Number(m[1]) && d.message === m[4])) add(m[1], m[2], m[3], m[4]);
    }
  });
  if (out.length) return out;
  const last = lines.findLast((l) => l.trim()) ?? '';
  const python = [...text.matchAll(/File ".*?main\.py", line (\d+)/g)].at(-1);
  if (python) return add(python[1], 1, 'error', last), out;
  const node = /main\.(?:js|ts):(\d+)/.exec(text);
  if (node) return add(node[1], 1, 'error', lines.find((l) => /^\s*(\w*Error|Uncaught)/.test(l))?.trim() ?? last), out;
  const other = /\bmain\.\w+(?::| on line | line |\()(\d+)/i.exec(text) ?? /\bline (\d+)\b/i.exec(text);
  if (other) add(other[1], 1, 'error', last);
  return out;
}

async function sizeOf(target) {
  const s = await stat(target).catch(() => null);
  if (!s) return null;
  if (!s.isDirectory()) return s.size;
  const parts = await Promise.all((await readdir(target)).map((f) => sizeOf(path.join(target, f))));
  return parts.reduce((a, b) => a + (b ?? 0), 0);
}

export async function build(side, dir, code, signal) {
  await mkdir(dir, { recursive: true });
  const plan = side.language.build({ dir, code, toolchain: side.toolchain, standard: side.standard, mode: side.mode, flags: side.flags });
  await writeFile(plan.file, code);
  for (const [name, text] of Object.entries(plan.files ?? {})) await writeFile(path.join(dir, name), text);
  const env = environment(side, plan.env);
  const program = { side: side.side, dir, env, run: plan.run, compileMs: null, artifactBytes: null, recompile: null };
  if (plan.compile) {
    const files = { stdin: path.join(dir, '.none'), stdout: path.join(dir, '.build-out'), stderr: path.join(dir, '.build-err') };
    await writeFile(files.stdin, '');
    const compileLimits = side.clock === 'cpuMs' ? { ...COMPILE_LIMITS, timeoutMs: 55_000 } : COMPILE_LIMITS;
    const compile = () => measure({ ...plan.compile, cwd: dir, env, ...files, limits: compileLimits, signal });
    const report = await compile();
    if (report.status !== 'ok' || report.exit !== 0) {
      const log = hidePaths(`${await head(files.stderr, 64 * 1024)}\n${await head(files.stdout, 64 * 1024)}`, dir);
      const why = report.status === 'timeout' ? `Compiling took longer than ${compileLimits.timeoutMs / 1000} s.` : 'The compiler reported errors.';
      throw new Failure('compile', why, { slow: report.status === 'timeout', side: side.side, log: log || `${path.basename(plan.compile.cmd)} exited with code ${report.exit}.`, diagnostics: parseDiagnostics(log) });
    }
    program.buildWallMs = report.wallMs;
    program.compileMs = report[side.clock ?? 'wallMs'];
    program.recompile = async () => (await compile())[side.clock ?? 'wallMs'];
    program.artifactBytes = await sizeOf(plan.artifact);
  }
  return program;
}

// ---- Running --------------------------------------------------------------------------

const CRASHES = {
  3221225477: 'it accessed memory it does not own (access violation)',
  3221225725: 'it ran out of stack space (usually runaway recursion)',
  3221225620: 'it divided an integer by zero',
  3221225781: 'a library it needs was not found',
  3221226505: 'it aborted itself (uncaught exception or failed check)',
  3221226356: 'it corrupted its heap',
  134: 'it aborted itself (uncaught exception or failed assertion)',
  136: 'it hit an arithmetic error, such as dividing by zero',
  137: 'it was killed, usually for using too much memory',
  152: 'it used more processor time than the machine allows',
  153: 'it printed more than the machine allows',
  139: 'it accessed memory it does not own (segmentation fault)',
};

function explain(report, limits) {
  if (report.status === 'timeout') return `it ran longer than the ${limits.timeoutMs / 1000} s limit`;
  if (report.cpuMs > limits.cpuMs) return `it used more than ${limits.cpuMs / 1000} s of processor time`;
  if (report.status === 'output-limit') return `it printed more than ${limits.outputBytes / MB} MB`;
  if (report.status === 'memory-limit') return `it reached the ${Math.round(limits.memoryBytes / MB)} MB memory limit`;
  if (report.exit !== 0) {
    if (report.commitBytes && report.commitBytes > limits.memoryBytes * 0.97) return `it reached the ${Math.round(limits.memoryBytes / MB)} MB memory limit`;
    return CRASHES[report.exit] ?? `it exited with code ${report.exit}`;
  }
  return null;
}

export async function runProgram(program, input, limits, signal, tag = 'run') {
  const stdout = path.join(program.dir, `.${tag}-out`);
  const stderr = path.join(program.dir, `.${tag}-err`);
  const env = program.run.cmd.startsWith(program.dir) ? { ...program.env, HIYU_STACK_MB: '256' } : program.env;
  const report = await measure({ ...program.run, cwd: program.dir, env, stdin: input.file, stdout, stderr, limits, signal });
  return { ...report, stdout, stderr, problem: explain(report, limits) };
}

async function runOrFail(program, input, limits, signal, tag) {
  const r = await runProgram(program, input, limits, signal, tag);
  if (r.problem) {
    const log = hidePaths(await head(r.stderr, 32 * 1024), program.dir);
    throw new Failure('runtime', `The ${program.side === 'a' ? 'reference' : 'candidate'} failed on “${input.name}”: ${r.problem}.`, {
      side: program.side,
      input: input.name,
      log,
      diagnostics: parseDiagnostics(log),
    });
  }
  return r;
}

/** Remove folders left by a session that was closed mid-test. A day is longer than any test. */
async function sweep(parent) {
  const names = await readdir(parent).catch(() => []);
  for (const name of names) {
    const dir = path.join(parent, name);
    const s = await stat(dir).catch(() => null);
    if (s && Date.now() - s.mtimeMs > 24 * 3600 * 1000) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
let swept;

export async function workspace(fn) {
  const parent = path.join(os.tmpdir(), 'hiyu');
  swept ??= sweep(parent);
  const root = path.join(parent, randomUUID());
  await mkdir(root, { recursive: true });
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  }
}

/** Run one side once, to look at its output. */
export async function runSingle(request, signal) {
  const side = await resolveSide(request.side, request.which === 'b' ? 'b' : 'a');
  const settings = resolveSettings(request.settings);
  const limits = resolveLimits(settings, request.cloud);
  // A first start in the cloud includes loading the language from a slow, shared disk.
  if (request.cloud) {
    limits.timeoutMs = CLOUD.coldStartMs;
    side.clock = 'cpuMs';
  }
  return workspace(async (root) => {
    const program = await build(side, path.join(root, side.side), side.code, signal);
    const input = { name: 'input', file: path.join(root, 'input.txt') };
    await writeFile(input.file, String(request.stdin ?? ''));
    const r = await runProgram(program, input, limits, signal);
    const most = request.cloud ? CLOUD.returnBytes : 256 * 1024;
    const log = hidePaths(await head(r.stderr, most / 4), program.dir);
    return {
      stdout: await head(r.stdout, most),
      stdoutBytes: (await stat(r.stdout)).size,
      stderr: log,
      diagnostics: r.problem ? parseDiagnostics(log) : [],
      problem: r.problem,
      cloud: Boolean(request.cloud),
      wallMs: r.wallMs,
      cpuMs: r.cpuMs,
      peakBytes: r.peakBytes,
      compileMs: program.compileMs,
    };
  });
}

// ---- The comparison -------------------------------------------------------------------

/**
 * @param {(event:object)=>void} emit receives {type:'stage'|'sample'|'result', ...}
 * Throws Failure when the programs cannot be compared.
 */
export async function runTest(request, emit, signal) {
  await locateRunner();
  const settings = resolveSettings(request.settings);
  const [a, b] = await Promise.all([resolveSide(request.a, 'a'), resolveSide(request.b, 'b')]);
  const { cases, sizes } = resolveInputs(request);
  // Elapsed time on a crowded cloud machine is mostly waiting for a turn. Processor time leaves
  // that out, so it is what the cloud compares.
  const clock = request.cloud ? 'cpuMs' : 'wallMs';
  a.clock = b.clock = clock;
  const limits = resolveLimits(settings, request.cloud);
  const started = performance.now();
  /** Time left before the machine is taken away; unlimited on this computer. */
  const remaining = () => (request.cloud ? started + request.cloud.deadlineMs - performance.now() : Infinity);
  const outOfTime = (what) => new Failure('runtime', `${what} The cloud machine is only available for about a minute per test. Try again in case it was a slow start, or use a smaller input or a faster setting.`, { slow: true });

  return workspace(async (root) => {
    // --- Build. The empty programs come first so that both real builds find warm disk caches.
    emit({ type: 'stage', stage: 'build' });
    const setupKey = (s) => JSON.stringify([s.toolchain.id, s.standard, s.mode, s.flags]);
    const emptyA = await buildEmpty(a, path.join(root, 'a0'), signal);
    const emptyB = setupKey(a) === setupKey(b) ? emptyA : await buildEmpty(b, path.join(root, 'b0'), signal);
    const attempts = [];
    for (const s of [a, b]) {
      attempts.push(
        await build(s, path.join(root, s.side), s.code, signal).catch((e) => {
          if (e instanceof Failure) return e;
          throw e;
        }),
      );
    }
    const broken = attempts.filter((x) => x instanceof Failure);
    if (broken.length) {
      const names = broken.map((f) => (f.detail.side === 'a' ? 'reference' : 'candidate')).join(' and the ');
      throw new Failure('compile', `The ${names} did not compile.`, { slow: broken.some((f) => f.detail.slow), sides: broken.map((f) => ({ ...f.detail, message: f.message })) });
    }
    const [pa, pb] = attempts;
    // A single build is a noisy sample; repeat quick ones in the opposite order and keep the best.
    if ([pa, pb].every((p) => p.recompile == null || p.buildWallMs < 1500)) {
      for (const p of [pb, pa]) if (p.recompile) p.compileMs = Math.min(p.compileMs, await p.recompile());
    }

    if (remaining() < 5000) throw outOfTime('Building took too long.');
    const inputs = [...cases, ...sizes];
    await Promise.all(
      inputs.map(async (input, i) => {
        input.file = path.join(root, `input-${i}.txt`);
        input.bytes = Buffer.byteLength(input.text);
        await writeFile(input.file, input.text);
      }),
    );
    const none = { name: 'startup', file: path.join(root, 'none.txt') };
    await writeFile(none.file, '');

    // Cloud machines load tools from a cold disk; one throwaway start keeps that out of the numbers.
    if (request.cloud) {
      for (const p of new Set([emptyA, emptyB])) {
        const first = await runProgram(p, none, { ...limits, timeoutMs: CLOUD.coldStartMs }, signal);
        if (first.status === 'timeout') throw new Failure('runtime', 'The language took too long to start on the cloud machine. Try again in a moment.', { slow: true });
      }
    }

    // --- Check that both programs agree on every input.
    const outputs = new Map();
    let checkMs = 0;
    for (const [i, input] of inputs.entries()) {
      emit({ type: 'stage', stage: 'check', done: i, total: inputs.length });
      if (remaining() < 3000) throw outOfTime('There was no time left to measure these programs.');
      const ra = await runOrFail(pa, input, limits, signal);
      const rb = await runOrFail(pb, input, limits, signal);
      const [ta, tb] = await Promise.all([readFile(ra.stdout, 'utf8'), readFile(rb.stdout, 'utf8')]);
      if (input.expected?.trim()) {
        const checks = [ta, tb].map((t) => compareOutputs(input.expected, t, settings.compare));
        const wrong = ['a', 'b'].filter((_, k) => !checks[k].equal);
        if (wrong.length) {
          const who = wrong.length === 2 ? 'Both programs print' : `The ${wrong[0] === 'a' ? 'reference' : 'candidate'} prints`;
          throw new Failure('wrong', `${who} a wrong answer on “${input.name}”.`, { input: input.name, stdin: input.text.slice(0, 2000), wrong, diff: checks[wrong[0] === 'a' ? 0 : 1].diff, passed: i, total: inputs.length });
        }
      }
      const verdict = compareOutputs(ta, tb, settings.compare);
      if (!verdict.equal) {
        throw new Failure('mismatch', `The outputs differ on “${input.name}”.`, {
          input: input.name,
          stdin: input.text.slice(0, 2000),
          diff: verdict.diff,
          passed: i,
          total: inputs.length,
        });
      }
      input.outputBytes = Buffer.byteLength(ta);
      if (i < cases.length) {
        outputs.set(i, { a: ta, b: tb });
        checkMs += ra.wallMs + rb.wallMs;
      }
    }

    // --- Decide how many rounds fit the time budget.
    const plan = EFFORT[settings.effort];
    let unstable = null;
    const overhead = 25 * 2 * cases.length;
    // The check already ran everything once, which is warm-up enough for slow programs.
    const warmups = checkMs > Math.min(5000, remaining() * 0.1) ? 0 : plan.warmups;
    let passMs = checkMs;
    const share = sizes.length ? 0.5 : 0.85; // leave room for the scaling test

    const oneRound = async (r, inspect) => {
      const total = { a: { wall: 0, cpu: 0, cycles: 0 }, b: { wall: 0, cpu: 0, cycles: 0 } };
      const perCase = [];
      for (const [i, input] of cases.entries()) {
        const pair = {};
        // Alternate who goes first so neither side always inherits a warm or hot machine.
        for (const p of (r + i) % 2 ? [pb, pa] : [pa, pb]) {
          const m = await runOrFail(p, input, limits, signal);
          pair[p.side] = m;
          total[p.side].wall += m.wallMs;
          total[p.side].cpu += m.cpuMs;
          total[p.side].cycles += m.cycles;
          if (inspect && !unstable) {
            const again = await readFile(m.stdout, 'utf8');
            if (!compareOutputs(outputs.get(i)[p.side], again, settings.compare).equal) unstable = { side: p.side, input: input.name };
          }
        }
        perCase.push(pair);
      }
      return { total, perCase };
    };

    for (let i = 0; i < warmups; i++) {
      emit({ type: 'stage', stage: 'warmup', done: i, total: warmups });
      const { total } = await oneRound(i, true);
      passMs = Math.min(passMs, total.a.wall + total.b.wall);
    }
    const fit = Math.floor(Math.min(plan.budgetMs, remaining() * share) / (passMs + overhead));
    const rounds = Math.max(3, Math.min(plan.rounds, fit));
    const keep = request.cloud ? Math.min(20_000, Math.floor(CLOUD.returnBytes / 2 / outputs.size)) : 20_000;
    outputs.forEach((o, i) => outputs.set(i, { a: o.a.slice(0, keep), b: o.b.slice(0, keep) }));

    // --- Measure. Startup is sampled inside the same rounds, under the same conditions.
    const samples = [];
    const startup = { a: [], b: [], memA: [], memB: [] };
    const measureStart = performance.now();
    for (let r = 0; r < rounds; r++) {
      const perRound = r ? (performance.now() - measureStart) / r : 0;
      if (r >= 3 && remaining() * share < perRound * 1.5) break;
      if (remaining() < perRound * 1.2) throw outOfTime('There was no time left to measure these programs properly.');
      emit({ type: 'stage', stage: 'measure', done: r, total: rounds });
      const round = await oneRound(r, false);
      samples.push(round);
      emit({ type: 'sample', a: round.total.a[request.cloud ? 'cpu' : 'wall'], b: round.total.b[request.cloud ? 'cpu' : 'wall'] });
      if (r < STARTUP_ROUNDS) {
        const ea = await runProgram(emptyA, none, limits, signal);
        const eb = emptyB === emptyA ? ea : await runProgram(emptyB, none, limits, signal);
        startup.a.push(ea[clock]);
        startup.b.push(eb[clock]);
        startup.memA.push(ea.peakBytes);
        startup.memB.push(eb.peakBytes);
      }
    }

    // --- Scaling: fewer repeats, more sizes.
    let scaling = null;
    if (sizes.length) {
      const points = [];
      let cost = 0;
      for (const [i, input] of sizes.entries()) {
        // The next size takes longer than this one did; stop while there is time to report.
        if (remaining() < cost * 3 + 2000) break;
        emit({ type: 'stage', stage: 'scale', done: i, total: sizes.length });
        const ms = { a: [], b: [] };
        for (let r = 0; r < 5; r++) {
          cost = 0;
          for (const p of (r + i) % 2 ? [pb, pa] : [pa, pb]) {
            const m = await runOrFail(p, input, limits, signal);
            ms[p.side].push(m[clock]);
            cost += m.wallMs;
          }
          // Slow sizes need fewer repeats: their relative noise is small.
          if (r >= 2 && cost > 1500) break;
          if (remaining() < cost * 3 + 2000) break;
        }
        points.push({ n: input.n, a: median(ms.a), b: median(ms.b) });
      }
      const fit = (side) => {
        const base = median(startup[side]);
        const floor = Math.max(1, stdev(startup[side]) * 3);
        return growth(points.map((p) => ({ n: p.n, ms: p[side] - base })).filter((p) => p.ms > floor));
      };
      if (points.length >= 2) scaling = { skipped: sizes.length - points.length, points: points.map((p) => ({ ...p, speedup: p.a / p.b })), a: fit('a'), b: fit('b') };
    }

    emit({ type: 'stage', stage: 'analyze' });
    const result = analyze({ a, b, pa, pb, cases, samples, startup, scaling, unstable, cloud: Boolean(request.cloud) });
    return {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      durationMs: performance.now() - started,
      cloud: Boolean(request.cloud),
      system: systemInfo(),
      settings: { ...settings, rounds: samples.length, planned: plan.rounds, warmups },
      sides: { a: describe(a), b: describe(b) },
      outputs: cases.map((c, i) => ({ name: c.name, ...outputs.get(i) })),
      checked: inputs.length,
      expected: cases.filter((c) => c.expected.trim()).length,
      ...result,
    };
  });
}

/** Flags meant for the real program can break an empty one; then startup is measured without them. */
async function buildEmpty(side, dir, signal) {
  try {
    return await build(side, dir, side.language.empty, signal);
  } catch (e) {
    if (!(e instanceof Failure) || !side.flags.length) throw e;
    return build({ ...side, flags: [] }, dir, side.language.empty, signal);
  }
}

// ---- Analysis -------------------------------------------------------------------------

function analyze({ a, b, pa, pb, cases, samples, startup, scaling, unstable, cloud }) {
  const column = (side, key) => samples.map((s) => s.total[side][key]);
  const clock = cloud ? 'cpu' : 'wall'; // what "time" means here; see runTest
  const time = { a: column('a', clock), b: column('b', clock) };
  const wall = { a: median(column('a', 'wall')), b: median(column('b', 'wall')) };
  const cpu = { a: median(column('a', 'cpu')), b: median(column('b', 'cpu')) };
  const cycles = { a: median(column('a', 'cycles')), b: median(column('b', 'cycles')) };
  const stats = { a: summarize(time.a), b: summarize(time.b) };
  const base = { a: median(startup.a), b: median(startup.b) };

  const total = speedup(time.a, time.b);
  const net = { a: stats.a.median - base.a * cases.length, b: stats.b.median - base.b * cases.length };
  // Below this the remainder is indistinguishable from startup jitter.
  const floor = (side) => Math.max(1.5, 3 * stdev(startup[side]), base[side] * 0.05) * Math.sqrt(cases.length);
  const tooShort = ['a', 'b'].filter((s) => net[s] < floor(s));
  const compute = tooShort.length ? null : speedup(time.a, time.b, { a: startup.a, b: startup.b, perRound: cases.length });

  const perCase = cases.map((c, i) => {
    const m = (side, key) => median(samples.map((s) => s.perCase[i][side][key]));
    return {
      name: c.name,
      inputBytes: c.bytes,
      outputBytes: c.outputBytes,
      a: m('a', `${clock}Ms`),
      b: m('b', `${clock}Ms`),
      speedup: m('a', `${clock}Ms`) / m('b', `${clock}Ms`),
      peakA: m('a', 'peakBytes'),
      peakB: m('b', 'peakBytes'),
      faultsA: m('a', 'faults'),
      faultsB: m('b', 'faults'),
    };
  });
  const top = (key) => Math.max(...perCase.map((c) => c[key]));
  const peak = { a: top('peakA'), b: top('peakB') };
  const own = { a: Math.max(0, peak.a - median(startup.memA)), b: Math.max(0, peak.b - median(startup.memB)) };
  const code = { a: codeMetrics(a.code, a.language.id), b: codeMetrics(b.code, b.language.id) };

  const metrics = [];
  // better: 'lower' metrics get a ratio (above 1 means the candidate improved); others are context only.
  const add = (group, key, label, unit, x, y, { better = 'lower', note } = {}) => {
    if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return;
    metrics.push({ group, key, label, unit, a: x, b: y, better, ratio: better && x > 0 && y > 0 ? x / y : null, note });
  };
  if (cloud) add('Speed', 'cpu', 'Processor time', 'ms', stats.a.median, stats.b.median, { note: 'Median processor time for one pass over all inputs, added up over all threads. Waiting for the shared machine is left out.' });
  else add('Speed', 'wall', 'Total time', 'ms', stats.a.median, stats.b.median, { note: 'Median time for one pass over all inputs, from process start to exit.' });
  if (compute) add('Speed', 'compute', 'Time in your code', 'ms', net.a, net.b, { note: 'Total time minus what an empty program costs in the same language and settings.' });
  add('Speed', 'best', 'Fastest round', 'ms', stats.a.min, stats.b.min, { note: 'The least disturbed measurement.' });
  add('Speed', 'p95', 'Slow rounds (95th percentile)', 'ms', stats.a.p95, stats.b.p95);
  add('Speed', 'startup', 'Startup of an empty program', 'ms', base.a, base.b, { better: null, note: 'What the language runtime costs before your code does anything.' });
  if (cloud) add('Speed', 'wall', 'Elapsed time, with waiting', 'ms', wall.a, wall.b, { better: null, note: 'Depends mostly on how busy the shared machine was, so it is not compared.' });
  else add('Processor', 'cpu', 'CPU time', 'ms', cpu.a, cpu.b, { note: 'Added up over all threads.' });
  if (cycles.a && cycles.b) add('Processor', 'cycles', 'CPU cycles', 'count', cycles.a, cycles.b, { note: 'Reference cycles spent by the process.' });
  if (!cloud) add('Processor', 'cores', 'Average cores busy', 'x', cpu.a / stats.a.median, cpu.b / stats.b.median, { better: null });
  add('Memory', 'peak', 'Peak memory', 'bytes', peak.a, peak.b, { note: 'Largest amount of RAM held at once, over all inputs.' });
  if (own.a > 256 * 1024 && own.b > 256 * 1024) add('Memory', 'own', 'Memory above startup', 'bytes', own.a, own.b, { note: 'Peak memory minus that of an empty program.' });
  add('Memory', 'faults', 'Page faults', 'count', top('faultsA'), top('faultsB'), { note: 'How often the system had to map in memory.' });
  add('Stability', 'cv', 'Variation between rounds', 'percent', stats.a.cv, stats.b.cv, { better: null, note: 'Standard deviation relative to the mean.' });
  if (scaling?.a && scaling?.b) {
    add('Scaling', 'growth', 'Growth with input size', 'exponent', scaling.a.exponent, scaling.b.exponent, { better: null, note: 'Time grows like n to this power: 1 is linear, 2 is quadratic.' });
  }
  if (scaling) add('Scaling', 'largest', 'Time at the largest size', 'ms', scaling.points.at(-1).a, scaling.points.at(-1).b);
  add('Build', 'compile', 'Compile time', 'ms', pa.compileMs, pb.compileMs, { note: 'One or two builds only, so treat small differences as noise.' });
  add('Build', 'artifact', 'Program size on disk', 'bytes', pa.artifactBytes, pb.artifactBytes);
  add('Source', 'lines', 'Lines of code', 'count', code.a.lines, code.b.lines, { better: null, note: 'Without blank lines and comments.' });
  add('Source', 'complexity', 'Decision points', 'count', code.a.complexity, code.b.complexity, { better: null, note: 'Approximate cyclomatic complexity of the whole file.' });
  add('Source', 'loops', 'Deepest loop nesting', 'count', code.a.loopDepth, code.b.loopDepth, { better: null });

  const wins = time.a.filter((t, i) => time.b[i] < t).length;
  return {
    speed: { total, compute, tooShort },
    score: { time: total.value, compute: compute?.value ?? null, cpu: !cloud && cpu.a > 0 && cpu.b > 0 ? cpu.a / cpu.b : null, memory: peak.a / peak.b },
    rounds: time,
    stats,
    startup: base,
    wins,
    cases: perCase.map(({ faultsA, faultsB, ...rest }) => rest),
    metrics,
    scaling,
    unstable,
    insights: insights({ a, b, total, compute, tooShort, stats, base, cpu, wall, peak, perCase, scaling, unstable, rounds: samples.length, code, cloud }),
  };
}

const times = (r) => `${r >= 100 ? Math.round(r) : r >= 10 ? r.toFixed(1) : r.toFixed(2)}×`;

function insights({ a, b, total, compute, tooShort, stats, base, cpu, wall, peak, perCase, scaling, unstable, rounds, code, cloud }) {
  const out = [];
  const say = (tone, title, text) => out.push({ tone, title, text });
  const name = { a: 'reference', b: 'candidate' };

  if (unstable) say('warn', 'Output changes between runs', `The ${name[unstable.side]} printed something different when it ran again on “${unstable.input}”. Seed its random numbers, or the comparison is not like for like.`);
  if (tooShort.length) {
    if (tooShort.length === 2) say('warn', 'Too quick to time precisely', 'Both programs finish almost as fast as an empty one, so this mostly measures startup. Use a larger input to see the real difference.');
    else say('info', 'The real gap is probably larger', `The ${name[tooShort[0]]} finishes almost as fast as an empty program, so most of its time is startup. A larger input will show the difference better.`);
  } else if (compute && Math.max(compute.value / total.value, total.value / compute.value) > 1.25) {
    say('info', 'Startup hides part of the difference', `Counting only your code, the ratio is ${times(compute.value)} rather than ${times(total.value)}. It matters less as inputs grow.`);
  }
  if (scaling?.skipped) say('info', 'Largest sizes left out', `${scaling.skipped === 1 ? 'One size was' : `${scaling.skipped} sizes were`} skipped because the cloud machine's time was running out.`);
  if (scaling) {
    const [first, last] = [scaling.points[0], scaling.points.at(-1)];
    const spans = `from ${times(first.speedup)} at n = ${first.n.toLocaleString('en-US')} to ${times(last.speedup)} at n = ${last.n.toLocaleString('en-US')}`;
    const gap = scaling.a && scaling.b ? scaling.a.exponent - scaling.b.exponent : null;
    const drift = last.speedup / first.speedup;
    if (gap === null) {
      // One program was too quick for a growth estimate; the trend itself can still be clear.
      if (drift > 1.5) say('good', 'The lead grows with the input', `The candidate pulls further ahead as inputs grow, ${spans}.`);
      else if (drift < 1 / 1.5) say('warn', 'The advantage shrinks with the input', `The ratio moves against the candidate as inputs grow, ${spans}.`);
    } else if (gap > 0.25) say('good', 'Better algorithm, not just faster code', `The candidate's time grows more slowly with input size, so its lead widens ${spans}.`);
    else if (gap < -0.25) say('warn', 'The candidate scales worse', `Its time grows faster with input size: the ratio moves ${spans}.`);
    else say('info', 'Same growth, different constant', `Both programs scale alike, so the speedup should hold for larger inputs. It went ${spans}.`);
  }
  const mem = peak.a / peak.b;
  if (total.verdict === 'faster' && mem < 0.8) say('warn', 'Speed paid for with memory', `The candidate needs ${times(1 / mem)} the memory of the reference.`);
  else if (mem > 1.25) say('good', 'Lighter on memory', `The candidate peaks at ${Math.round(100 / mem)}% of the reference's memory.`);
  const cores = cpu.b / stats.b.median;
  if (cloud && Math.max(cpu.a / wall.a, cpu.b / wall.b) > 1.2) say('warn', 'Runs on several cores', 'The cloud compares the total work of all threads, not how long you wait. To see what running in parallel gains, choose Run on this computer.');
  if (cores > 1.3 && cpu.b > cpu.a * 1.1 && total.verdict === 'faster') say('info', 'Faster by using more cores', `The candidate keeps ${cores.toFixed(1)} cores busy and spends more CPU time in total. On a loaded machine the gain will shrink.`);
  const winners = perCase.filter((c) => c.speedup > 1.05).length;
  const losers = perCase.filter((c) => c.speedup < 0.95);
  if (winners && losers.length) say('warn', 'Not faster everywhere', `The candidate loses on ${losers.length === 1 ? `“${losers[0].name}”` : `${losers.length} of ${perCase.length} inputs`}. Check which inputs matter to you.`);
  const noisy = ['a', 'b'].filter((s) => stats[s].cv > 0.1);
  if (noisy.length) say('warn', 'Noisy measurements', `${noisy.length === 2 ? 'Both programs' : `The ${name[noisy[0]]}`} varied by more than 10% between rounds. ${cloud ? 'Cloud machines are shared, so other people’s work can slow yours down. Test again, use a larger input, or choose Thorough.' : 'Close other programs or choose Thorough.'}`);
  if (rounds < 5) say('info', 'Few rounds', `These programs run long, so only ${rounds} rounds fit the time budget. Choose Thorough for a tighter interval.`);
  if (a.language.id !== b.language.id && Math.abs(base.a - base.b) > 5) {
    say('info', 'Different runtimes', `An empty ${a.language.label} program takes ${base.a.toFixed(0)} ms here, an empty ${b.language.label} program ${base.b.toFixed(0)} ms.`);
  }
  if (total.verdict === 'faster' && code.b.lines > code.a.lines * 2) say('info', 'More code to maintain', `The candidate has ${code.b.lines} lines against ${code.a.lines}.`);
  return out;
}

// Runs inside the cloud machine: finds the chosen compilers there, then runs the normal engine.
// Reports one JSON event per line on standard output.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { preload } from './preload.js';
import { runBlame } from '../blame.js';
import { runHunt, runRank } from '../lab.js';
import { runReach, runShapes } from '../probe.js';
import { languageById } from '../languages.js';
import { Failure, runSingle, runTest } from '../session.js';
import { useToolchains } from '../toolchains.js';

const ROOT = '/opt/wandbox';
const installed = readdirSync(ROOT);
/** The service ends a run that prints more than 128 KB in all, so the one large event is compressed. */
const emit = (event) => {
  const text = JSON.stringify(event);
  process.stdout.write(`${text.length < 2000 ? text : JSON.stringify({ type: 'packed', data: gzipSync(text).toString('base64') })}\n`);
};

const folder = (name) => {
  const hit = installed.includes(name) ? name : installed.find((d) => d.startsWith(`${name}-`));
  return hit && path.join(ROOT, hit);
};
const newest = (prefix) => {
  const all = installed.filter((d) => d.startsWith(prefix)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  return all.length ? path.join(ROOT, all[0]) : null;
};
const first = (...files) => files.find((f) => f && existsSync(f));
/** Files below a folder whose path matches, for libraries with version numbers in their names. */
function search(dir, pattern, depth = 9) {
  if (depth < 0 || !existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? search(full, pattern, depth - 1) : pattern.test(full) ? [full] : [];
  });
}

/** Where each language keeps its program, and anything else its build() needs. */
const LOCATE = {
  cpp: (d) => cCompiler(d, 'g++', 'clang++'),
  c: (d) => cCompiler(d, 'gcc', 'clang'),
  python: (d) => [first(`${d}/bin/python3`, `${d}/bin/pypy3`, `${d}/bin/python`)],
  javascript: (d) => [`${d}/bin/node`],
  typescript: (d) => [`${d}/bin/run-tsc.sh`, { tsc: `${d}/node_modules/typescript/bin/tsc`, node: `${newest('nodejs-')}/bin/node` }],
  java: (d) => [first(...search(`${d}/jvm`, /\/bin\/javac$/, 4), `${d}/bin/javac`)],
  csharp: (d) => {
    if (existsSync(`${d}/bin/mono`)) return [`${d}/bin/csc`, { mono: `${d}/bin/mono` }];
    const sdk = readdirSync(`${d}/sdk`).find((f) => /^\d/.test(f));
    const pack = `${d}/packs/Microsoft.NETCore.App.Ref`;
    return [`${d}/dotnet`, { csc: `${d}/sdk/${sdk}/Roslyn/bincore/csc.dll`, refs: search(pack, /\/ref\/net[\d.]+\/[^/]+\.dll$/), framework: readdirSync(`${d}/shared/Microsoft.NETCore.App`)[0] }];
  },
  go: (d) => [`${d}/bin/go`],
  rust: (d) => [`${d}/bin/rustc`],
  swift: (d) => {
    const frontend = first(`${d}/opt/wandbox/${path.basename(d)}/bin/swift-frontend`, ...search(`${d}/opt`, /\/bin\/swift-frontend$/, 6));
    return [frontend, { home: path.dirname(path.dirname(frontend)) }];
  },
  ruby: (d) => [first(`${d}/bin/ruby`, `${d}/bin/mruby`)],
  php: (d) => [`${d}/bin/php`],
  scala: (d) => {
    const home = path.dirname(path.dirname(LOCATE.java(newest('openjdk-jdk-'))[0]));
    const jars = search(d, /\/(scala-library|scala3-library_3)[^/]*\.jar$/).filter((j) => !/sources/.test(j));
    return [`${d}/bin/scalac`, { java: `${home}/bin/java`, jars, env: { JAVA_HOME: home } }];
  },
  haskell: (d) => [`${d}/bin/ghc`],
  julia: (d) => [`${d}/bin/julia`],
  r: (d) => [`${d}/bin/Rscript`],
  perl: (d) => [`${d}/bin/perl`],
  lua: (d) => [first(`${d}/bin/lua`, `${d}/bin/luajit`), /lua-5\.[0-3]/.test(d) ? { env: { LD_LIBRARY_PATH: readlineStub() } } : {}],
  d: (d) => (existsSync(`${d}/bin/ldc2`) ? [`${d}/bin/ldc2`, {}] : [`${d}/linux/bin64/dmd`, { dmd: true }]),
  nim: (d) => [`${d}/bin/nim`],
  zig: (d) => [`${d}/zig`],
  ocaml: (d) => [`${d}/bin/ocamlopt`],
  pascal: (d) => [`${d}/bin/fpc`, { units: [...new Set(search(`${d}/lib`, /\/units\/x86_64-linux\/.*\.ppu$/).map((f) => path.dirname(f)))] }],
  elixir: (d) => [`${d}/bin/elixir`, { env: { LC_ALL: 'en_US.UTF-8', ELIXIR_ERL_OPTIONS: '+fnu', ERL_FLAGS: beam(d), EXTRA_PATH: `${folder(path.basename(d).replace(/^elixir-[\d.]+-/, ''))}/bin` } }],
  erlang: (d) => [`${d}/bin/erlc`, { env: { ERL_FLAGS: beam(d) } }],
  groovy: (d) => [`${d}/bin/groovy`, { env: { JAVA_HOME: path.dirname(path.dirname(LOCATE.java(newest('openjdk-jdk-'))[0])) } }],
  lisp: (d) => (existsSync(`${d}/bin/sbcl`) ? [`${d}/bin/sbcl`, { sbcl: true, env: { SBCL_HOME: `${d}/lib/sbcl` } }] : [`${d}/bin/clisp`, {}]),
  pony: (d) => [`${d}/bin/ponyc`],
  sql: (d) => [`${d}/bin/sqlite3`],
};

/** Older Lua versions link to a library for typing at a prompt. It is missing here, and not needed to run files. */
function readlineStub() {
  const dir = mkdtempSync('/tmp/lib-');
  writeFileSync(`${dir}/stub.c`, 'char *readline(const char *p) { return 0; }\nvoid add_history(const char *s) {}\nconst char *rl_readline_name;\nint rl_inhibit_completion;\n');
  execFileSync('cc', ['-shared', '-fPIC', '-Wl,-soname,libreadline.so.8', '-o', `${dir}/libreadline.so.8`, `${dir}/stub.c`]);
  return dir;
}

/** Erlang's JIT otherwise maps a memory file larger than the sandbox allows. */
const beam = (dir) => (Number(/erlang-(\d+)/.exec(dir)?.[1]) >= 26 ? '+JMsingle true' : '');

function cCompiler(d, gcc, clang) {
  const isClang = existsSync(`${d}/bin/${clang}`);
  // Clang uses GCC's C++ library, as it does on most Linux systems; the machine's own has no headers.
  const home = isClang ? path.join(ROOT, installed.filter((n) => /^gcc-\d+\.[\d.]+$/.test(n)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0]) : d;
  if (isClang && clang === 'clang') return [`${d}/bin/clang`, {}];
  // The program must find the C++ library it was built with.
  return [`${d}/bin/${isClang ? clang : gcc}`, { args: [...(isClang ? [`--gcc-toolchain=${home}`] : []), ...[`${home}/lib64`].filter(existsSync).map((l) => `-Wl,-rpath,${l}`)] }];
}

function locate(language, toolchain) {
  if (language === 'bash') return { ...toolchain, path: '/bin/bash', extra: {} };
  const dir = folder(toolchain.path.replace(/-c$/, ''));
  const [file, extra = {}] = dir ? LOCATE[language](dir) : [];
  if (!file || !existsSync(file)) throw new Failure('setup', `${toolchain.name} is not available on the cloud machine right now. Choose another version.`);
  return { ...toolchain, path: file, extra };
}

export async function main(request) {
  // The service drops a connection that is silent for a minute, which a slow build can be.
  setInterval(() => process.stdout.write('{"type":"alive"}\n'), 8000).unref();
  const work = request.kind === 'run' ? [request.side] : request.kind === 'rank' ? request.variants : [request.a, request.b];
  let stage = 'setup';
  try {
    const found = new Map();
    for (const s of work) {
      const list = found.get(s.language) ?? [];
      if (!list.some((t) => t.id === s.toolchain)) list.push(locate(s.language, s.spec));
      found.set(s.language, list);
    }
    useToolchains([...languageById.values()].map((l) => ({ id: l.id, toolchains: found.get(l.id) ?? [] })));
    // Several builds often share one compiler; it only needs loading once.
    const distinct = work.filter((s, i) => work.findIndex((x) => x.toolchain === s.toolchain && x.language === s.language) === i);
    await preload(distinct.filter((s) => s.language !== 'bash').map((s) => {
      const dir = folder(s.spec.path.replace(/-c$/, ''));
      const also = { scala: 'openjdk-jdk-', groovy: 'openjdk-jdk-', elixir: path.basename(dir).replace(/^elixir-[\d.]+-/, '') }[s.language];
      return { language: s.language, dirs: also ? [dir, newest(also)] : [dir] };
    })).catch(() => {});
    // Everything so far counts towards the time this machine is ours.
    if (request.cloud) request.cloud.deadlineMs -= performance.now();
    stage = 'run';
    if (request.kind === 'run') emit({ type: 'output', ...(await runSingle(request)) });
    else emit({ type: 'result', result: await { hunt: runHunt, rank: runRank, blame: runBlame, shapes: runShapes, reach: runReach, test: runTest }[request.kind](request, emit) });
  } catch (e) {
    if (e instanceof Failure) emit({ type: 'failure', kind: e.kind, message: e.message, detail: e.detail });
    else emit({ type: 'failure', kind: 'internal', message: stage === 'setup' ? `Preparing the cloud machine failed: ${e.message}` : e.message, detail: {} });
  }
}

// Languages offered in the cloud only. Same build() contract as languages.js; the sandbox fills
// in toolchain.path and toolchain.extra.
import path from 'node:path';

const define = (id, label, ext, empty, build) => ({
  id,
  label,
  ext,
  empty,
  hint: `${label} runs in the cloud only.`,
  detect: async () => [],
  build({ dir, ...rest }) {
    const file = path.join(dir, `main.${ext}`);
    const out = path.join(dir, 'main');
    return { file, artifact: null, compile: null, ...build({ dir, file, out, exe: rest.toolchain.path, ...rest }) };
  },
});
/** Compiles to one native executable. */
const native = (id, label, ext, empty, args) =>
  define(id, label, ext, empty, (c) => ({ compile: { cmd: c.exe, args: args(c) }, run: { cmd: c.out, args: [] }, artifact: c.out, env: c.toolchain.extra?.env }));
/** Runs from source. */
const script = (id, label, ext, empty, args) =>
  define(id, label, ext, empty, (c) => ({ run: { cmd: c.exe, args: args(c) }, env: c.toolchain.extra?.env }));

// The cloud's Swift lacks libdispatch, which its compiler links to but does not call. An empty
// stand-in gets it running; a program that does need it (async code) stops with a clear message.
const DISPATCH_STUB = `#include <stdio.h>
#include <stdlib.h>
#define DATA(name) void *name[64];
#define CODE(name) void name(void) { fputs("async code and Dispatch are not available in Swift in the cloud\\n", stderr); exit(70); }
DATA(_dispatch_main_q) DATA(_dispatch_queue_attr_concurrent) DATA(_dispatch_source_type_timer)
${['activate', 'after_f', 'async_f', 'main', 'queue_attr_make_with_qos_class', 'queue_create', 'queue_set_width', 'release', 'set_context', 'source_create', 'source_set_event_handler_f', 'source_set_timer', 'time', 'async', 'after', 'get_global_queue', 'retain', 'resume', 'suspend', 'once_f', 'once', 'sync_f', 'sync', 'apply_f', 'semaphore_create', 'semaphore_signal', 'semaphore_wait', 'queue_get_label', 'get_specific', 'queue_set_specific']
  .map((n) => `CODE(dispatch_${n})`)
  .join(' ')}
`;
/** The usual swiftc driver is missing libraries too, so its two steps are done by hand. */
const SWIFT_BUILD = `set -e
home=$1 mode=$2 version=$3 library=$4; shift 4
lib=$home/lib/swift
cc -shared -fPIC -Wl,-soname,libdispatch.so -o libdispatch.so dispatch.c
cp libdispatch.so libBlocksRuntime.so
$home/bin/swift-frontend -frontend -c -primary-file main.swift -target x86_64-unknown-linux-gnu $mode -swift-version $version $library \\
  -module-name main -resource-dir $lib -module-cache-path "$(cd .. && pwd)/swift-modules" -o main.o "$@"
cc main.o $lib/linux/x86_64/swiftrt.o -L$lib/linux -L. -Wl,--as-needed -lswiftCore -lswift_Concurrency -lswift_StringProcessing \\
  -lswift_RegexParser -lswiftGlibc -lswiftObservation -lswiftSwiftOnoneSupport -lm -Wl,-rpath,$lib/linux -o main
`;

/** JVM main class of a Scala program: "object X extends App", "def main(" or "@main def x". */
export function scalaEntry(code) {
  const bare = code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const annotated = /@main\s+def\s+(\w+)/.exec(bare)?.[1];
  if (annotated) return annotated;
  const app = /\bobject\s+(\w+)\s+extends\s+(?:\w+\s+with\s+)*App\b/.exec(bare)?.[1];
  if (app) return app;
  const at = bare.search(/\bdef\s+main\s*\(/);
  return [...bare.slice(0, at < 0 ? bare.length : at).matchAll(/\bobject\s+(\w+)/g)].at(-1)?.[1] ?? 'Main';
}

export const MORE_LANGUAGES = [
  define('swift', 'Swift', 'swift', '\n', (c) => ({
    files: { 'dispatch.c': DISPATCH_STUB, 'build.sh': SWIFT_BUILD },
    compile: { cmd: '/bin/bash', args: ['build.sh', c.toolchain.extra.home, c.mode, c.standard, /@main\b/.test(c.code) ? '-parse-as-library' : '', ...c.flags] },
    run: { cmd: c.out, args: [] },
    artifact: c.out,
    env: { LD_LIBRARY_PATH: c.dir },
  })),
  define('scala', 'Scala', 'scala', 'object Main { def main(args: Array[String]): Unit = {} }\n', (c) => ({
    // Through bash: some versions are installed without permission to execute the script itself.
    compile: { cmd: '/bin/bash', args: [c.exe, '-d', '.', ...c.flags, 'main.scala'] },
    run: { cmd: c.toolchain.extra.java, args: ['-Xss64m', ...(c.mode ? [c.mode] : []), '-cp', ['.', ...c.toolchain.extra.jars].join(':'), scalaEntry(c.code)] },
    env: c.toolchain.extra.env,
  })),
  native('haskell', 'Haskell', 'hs', 'main :: IO ()\nmain = return ()\n', (c) => [c.mode, ...(c.standard ? [`-X${c.standard}`] : []), '-o', c.out, 'main.hs', ...c.flags]),
  script('julia', 'Julia', 'jl', '\n', (c) => ['--startup-file=no', c.mode, ...c.flags, c.file]),
  script('r', 'R', 'r', '\n', (c) => ['--vanilla', ...c.flags, c.file]),
  script('perl', 'Perl', 'pl', '1;\n', (c) => [...c.flags, c.file]),
  native('d', 'D', 'd', 'void main() {}\n', (c) =>
    c.toolchain.extra.dmd
      ? [...(c.mode === 'debug' ? ['-g'] : ['-O', '-inline', '-release']), `-of=${c.out}`, 'main.d', ...c.flags]
      : [...(c.mode === 'debug' ? ['-g'] : ['-O3', '-release']), `-of=${c.out}`, 'main.d', ...c.flags],
  ),
  native('nim', 'Nim', 'nim', 'discard\n', (c) => ['c', '--hints:off', '--verbosity:0', ...(c.mode === 'debug' ? [] : [`-d:${c.mode}`]), '--nimcache:nimcache', `-o:${c.out}`, ...c.flags, 'main.nim']),
  // Without debug information (which does not affect speed) Zig builds several times faster.
  native('zig', 'Zig', 'zig', 'pub fn main() void {}\n', (c) => ['build-exe', 'main.zig', '-O', c.mode, ...(c.mode === 'Debug' ? [] : [/^0\.\d\./.test(c.toolchain.version) ? '--strip' : '-fstrip']), `-femit-bin=${c.out}`, '--cache-dir', 'zc', '--global-cache-dir', '../zig-cache', ...c.flags]),
  native('ocaml', 'OCaml', 'ml', 'let () = ()\n', (c) => [...(c.mode === 'unsafe' ? ['-O3', '-unsafe', '-inline', '100'] : []), '-o', c.out, ...c.flags, 'main.ml']),
  native('pascal', 'Pascal', 'pas', 'begin end.\n', (c) => [c.mode, '-v0we', ...(c.standard ? [`-M${c.standard}`] : []), ...c.toolchain.extra.units.map((u) => `-Fu${u}`), `-o${c.out}`, ...c.flags, 'main.pas']),
  script('groovy', 'Groovy', 'groovy', '\n', (c) => [...c.flags, c.file]),
  script('elixir', 'Elixir', 'exs', ':ok\n', (c) => [...c.flags, c.file]),
  define('erlang', 'Erlang', 'erl', '-module(main).\n-export([main/0]).\nmain() -> ok.\n', (c) => ({
    compile: { cmd: c.exe, args: [...c.flags, 'main.erl'] },
    run: { cmd: path.join(path.dirname(c.exe), 'erl'), args: ['-noshell', '-pa', c.dir, '-s', 'main', 'main', '-s', 'init', 'stop'] },
    artifact: path.join(c.dir, 'main.beam'),
    env: c.toolchain.extra.env,
  })),
  script('lisp', 'Common Lisp', 'lisp', 'nil\n', (c) => (c.toolchain.extra.sbcl ? ['--dynamic-space-size', '512MB', '--script', c.file] : ['-q', ...c.flags, c.file])),
  define('pony', 'Pony', 'pony', 'actor Main\n  new create(env: Env) => None\n', (c) => ({
    compile: { cmd: c.exe, args: [...(c.mode === 'debug' ? ['--debug'] : []), '--bin-name', 'main', ...c.flags, '.'] },
    run: { cmd: c.out, args: [] },
    artifact: c.out,
    env: { CC: 'cc' },
  })),
  script('bash', 'Bash', 'sh', ':\n', (c) => [c.file]),
  script('sql', 'SQL (SQLite)', 'sql', '\n', (c) => ['-batch', ...c.flags, '-init', c.file, ':memory:', '.quit']),
];

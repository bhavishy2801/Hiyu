// Compilers sit on a slow shared disk. Left alone, a language that was not used recently loads
// piece by piece and can take a minute to start; reading its big files in parallel first is
// several times faster. Purely an optimization: anything that goes wrong here is ignored.
import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const JVM = /\/(lib\/modules|libjvm\.so|classes\.jsa|libjimage\.so|libjava\.so)$/;
const BEAM = /\/(beam\.smp|erlexec|erl_child_setup|start\S*\.boot)$|\/(kernel|stdlib|compiler|elixir)[^/]*\/ebin\/[^/]+$/;
const C = /\/(cc1plus|cc1|clang-\d+|libclang-cpp\.so[.\d]*|libLLVM[^/]*\.so[.\d]*|libstdc\+\+\.(a|so[.\d]*))$/;
const FILES = {
  cpp: C,
  c: C,
  java: JVM,
  groovy: /\/(groovy-\d[^/]*|groovy-ant[^/]*|asm[^/]*|antlr[^/]*|commons-cli[^/]*|picocli[^/]*)\.jar$/,
  scala: /\/(scala3?-(compiler|library|reflect|asm|interfaces)[^/]*|tasty-core[^/]*|compiler-interface[^/]*|jline[^/]*)\.jar$/,
  csharp: /\/(Roslyn\/bincore\/[^/]+\.dll|shared\/Microsoft\.NETCore\.App\/.*\.(dll|so)|libhostfxr\.so)$/,
  haskell: /\/(bin\/ghc[^/]*|package\.conf\.d\/[^/]+|settings|libHS[^/]*\.so|libHS(base|ghc-prim|ghc-bignum|ghc-internal|rts)[^/]*(?<!_p|_debug|_thr|_l)\.a)$/,
  julia: /\/(sys\.so|libjulia[^/]*\.so[.\d]*|libLLVM[^/]*\.so[^/]*|libopenblas[^/]*\.so)$/,
  rust: /\/(librustc_driver[^/]*\.so|libLLVM[^/]*|x86_64-unknown-linux-gnu\/lib\/lib(std|core|alloc|compiler_builtins)[^/]*\.rlib)$/,
  go: /\/(bin\/go|pkg\/tool\/linux_amd64\/(compile|link|asm)|pkg\/linux_amd64\/(runtime|fmt|os|bufio|reflect|strconv|syscall|time|unicode)\.a)$/,
  typescript: /\/typescript\/lib\/(tsc|_tsc|typescript|lib\.[^/]*\.d)\.(js|ts)$/,
  elixir: BEAM,
  erlang: BEAM,
  zig: /\/zig$/,
  swift: /\/(swift-frontend|linux\/lib[^/]*\.so|linux\/(Swift|Glibc|_Concurrency|_StringProcessing|SwiftOnoneSupport)\.swiftmodule\/x86_64[^/]*\.swift(module|interface))$/,
  d: /\/(bin\/ldc2|dmd|libphobos2\.a|libdruntime-ldc\.a|libphobos2-ldc\.a)$/,
};
const CHUNK = 1 << 20;
const AT_ONCE = 32; // matches UV_THREADPOOL_SIZE in client.js

/** @param {{language:string, dirs:string[]}[]} wanted */
export async function preload(wanted, { maxBytes = 450 << 20, maxMs = 25_000 } = {}) {
  const end = performance.now() + maxMs;
  const late = () => performance.now() > end;
  const files = new Set();
  const walk = async (dir, pattern, depth) => {
    if (depth < 0 || late()) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    await Promise.all(entries.map((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return /^(doc|docs|src|share|man|test|tests|examples|include)$/.test(e.name) ? null : walk(full, pattern, depth - 1);
      if (e.isFile() && pattern.test(full)) files.add(full);
    }));
  };
  await Promise.all(wanted.flatMap(({ language, dirs }) => dirs.map((d) => walk(d, dirs.length > 1 && /openjdk-jdk[^/]*$/.test(d) && !/scala|groovy/.test(d) ? JVM : FILES[language] ?? /$^/, 10))));

  const chunks = [];
  let total = 0;
  for (const f of files) {
    const { size } = await stat(f).catch(() => ({ size: 0 }));
    if (total + size > maxBytes) continue;
    total += size;
    for (let at = 0; at < size; at += CHUNK) chunks.push([f, at]);
  }
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    const buffer = Buffer.allocUnsafe(CHUNK);
    for (let c; !late() && (c = chunks.shift()); ) {
      const h = await open(c[0]).catch(() => null);
      await h?.read(buffer, 0, CHUNK, c[1]).catch(() => {});
      await h?.close().catch(() => {});
    }
  }));
  return { files: files.size, bytes: total };
}

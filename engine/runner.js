// Locates (or, off Windows, builds) the native measuring helper and wraps it in a promise.
import { execFile, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
// Executables cannot be started from inside Electron's app.asar archive.
const native = path
  .join(path.dirname(fileURLToPath(import.meta.url)), '..', 'native')
  .replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked');
const source = path.join(native, 'runner.c');
const exe = process.platform === 'win32' ? '.exe' : '';
const target = `${process.platform}-${process.arch}`;

export const shippedRunner = path.join(native, 'bin', target, `hiyu-runner${exe}`);

export async function compileRunner(outFile, compiler) {
  await mkdir(path.dirname(outFile), { recursive: true });
  const libs = process.platform === 'win32' ? ['-static', '-lpsapi', '-lshell32'] : [];
  await exec(compiler, ['-O2', '-Wall', '-o', outFile, source, ...libs], { windowsHide: true });
  return outFile;
}

let located;
export function locateRunner() {
  located ??= (async () => {
    if (existsSync(shippedRunner)) return shippedRunner;
    const cached = path.join(os.homedir(), '.hiyu', 'bin', target, `hiyu-runner${exe}`);
    if (existsSync(cached) && statSync(cached).mtimeMs >= statSync(source).mtimeMs) return cached;
    for (const cc of ['cc', 'gcc', 'clang']) {
      try {
        return await compileRunner(cached, cc);
      } catch {
        // try the next compiler
      }
    }
    throw new Error('Hiyu needs a C compiler once, to build its measuring helper. Install gcc or clang and restart.');
  })();
  located.catch(() => (located = undefined));
  return located;
}

// Quitting mid-test must not leave the measured program running.
const running = new Set();
process.on('exit', () => running.forEach((child) => child.kill('SIGTERM')));

/**
 * Run a program once.
 * @returns {Promise<{status:string, exit:number, wallMs:number, cpuMs:number, cycles:number,
 *   peakBytes:number, commitBytes:number, faults:number, processes:number}>}
 */
export async function measure({ cmd, args = [], cwd, env, stdin, stdout, stderr, limits, signal }) {
  const runner = await locateRunner();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(
      runner,
      [stdin, stdout, stderr, limits.timeoutMs, limits.memoryBytes, limits.outputBytes, cmd, ...args].map(String),
      { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    running.add(child);
    let text = '';
    child.stdout.on('data', (d) => (text += d));
    // On Windows this terminates the helper, and its job object takes the program down too.
    const abort = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (e) => {
      running.delete(child);
      signal?.removeEventListener('abort', abort);
      reject(new Error(`Could not start the measuring helper: ${e.message}`));
    });
    child.on('close', () => {
      running.delete(child);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return reject(signal.reason);
      let report;
      try {
        report = JSON.parse(text);
      } catch {
        return reject(new Error('The measuring helper stopped without reporting a result.'));
      }
      if (!report.ok) return reject(new Error(`Could not start ${path.basename(cmd)}: ${report.error} (code ${report.code}).`));
      resolve(report);
    });
  });
}

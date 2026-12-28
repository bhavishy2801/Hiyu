// Finds the compilers and interpreters installed on this machine.
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LANGUAGES } from './languages.js';

const win = process.platform === 'win32';
const home = os.homedir();
const configFile = path.join(process.env.HIYU_HOME || path.join(home, '.hiyu'), 'config.json');

const COMMON = win
  ? [
      'C:\\mingw64\\bin',
      'C:\\msys64\\ucrt64\\bin',
      'C:\\msys64\\mingw64\\bin',
      'C:\\msys64\\clang64\\bin',
      `${process.env.ProgramFiles}\\LLVM\\bin`,
      `${process.env.ProgramFiles}\\Go\\bin`,
      `${process.env.ProgramFiles}\\nodejs`,
      `${process.env.ProgramFiles}\\dotnet`,
      path.join(home, '.cargo', 'bin'),
    ]
  : ['/usr/local/bin', '/usr/bin', '/opt/homebrew/bin', '/usr/local/go/bin', path.join(home, '.cargo/bin')];

export async function readConfig() {
  try {
    const c = JSON.parse(await readFile(configFile, 'utf8'));
    return { paths: Array.isArray(c.paths) ? c.paths.filter((p) => typeof p === 'string') : [] };
  } catch {
    return { paths: [] };
  }
}

/** Remember extra folders to search. Rejects folders that do not exist. */
export async function saveConfig({ paths }) {
  if (!Array.isArray(paths) || paths.some((p) => typeof p !== 'string')) throw new Error('Expected a list of folders.');
  const clean = [...new Set(paths.map((p) => p.trim().replace(/^"|"$/g, '')).filter(Boolean))];
  for (const p of clean) {
    if (!path.isAbsolute(p)) throw new Error(`"${p}" is not a full path.`);
    const s = await stat(p).catch(() => null);
    if (!s?.isDirectory()) throw new Error(`"${p}" is not a folder on this computer.`);
  }
  await mkdir(path.dirname(configFile), { recursive: true });
  await writeFile(configFile, JSON.stringify({ paths: clean }, null, 2));
  return { paths: clean };
}

/** Run a tool and return stdout+stderr, or null if it failed. Probes never throw. */
function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 15000, windowsHide: true, maxBuffer: 4 << 20 }, (error, stdout, stderr) =>
      resolve(error ? null : `${stdout}${stderr}`),
    );
  });
}

/** Minimal globbing: {a,b} alternatives and whole-segment * wildcards such as v*. */
async function glob(patterns) {
  const expanded = patterns.flatMap((p) => {
    const m = /^(.*)\{([^}]+)\}(.*)$/.exec(p);
    return m ? m[2].split(',').map((x) => m[1] + x + m[3]) : [p];
  });
  const found = await Promise.all(
    expanded.map(async (p) => {
      let bases = [''];
      for (const part of p.split(/[\\/]/)) {
        if (!part.includes('*')) {
          bases = bases.map((b) => (b === '' && part === '' ? '/' : b === '' ? part + (win ? '\\' : '') : path.join(b, part)));
          continue;
        }
        const re = new RegExp(`^${part.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
        const next = await Promise.all(bases.map(async (b) => (await readdir(b).catch(() => [])).filter((n) => re.test(n)).map((n) => path.join(b, n))));
        bases = next.flat();
      }
      const ok = await Promise.all(bases.map((b) => stat(b).then((s) => s.isFile(), () => false)));
      return bases.filter((_, i) => ok[i]);
    }),
  );
  return found.flat();
}

async function scan() {
  const { paths } = await readConfig();
  const dirs = [
    ...new Set([...paths.flatMap((p) => [p, path.join(p, 'bin')]), ...(process.env.PATH ?? process.env.Path ?? '').split(path.delimiter), ...COMMON].filter(Boolean)),
  ];
  const which = async (names) => {
    const hits = await Promise.all(
      names.flatMap((name) =>
        dirs.map(async (dir) => {
          const file = path.join(dir, win ? `${name}.exe` : name);
          return access(file, constants.X_OK).then(() => file, () => null);
        }),
      ),
    );
    return [...new Set(hits.filter(Boolean))];
  };
  const context = { which, run, glob, home, env: process.env };

  return Promise.all(
    LANGUAGES.map(async (language) => {
      const found = (await language.detect(context)).filter(Boolean);
      const seen = new Set();
      const toolchains = [];
      for (const t of found) {
        const real = await realpath(t.path).catch(() => t.path);
        const key = win ? real.toLowerCase() : real;
        if (seen.has(key)) continue;
        seen.add(key);
        toolchains.push({ id: `${language.id}:${real}`, ...t });
      }
      toolchains.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
      return { id: language.id, label: language.label, ext: language.ext, hint: language.hint, toolchains };
    }),
  );
}

let cache;
/** Use a known list instead of scanning; the cloud sandbox does this. */
export const useToolchains = (list) => (cache = Promise.resolve(list));

export function getToolchains(refresh = false) {
  if (refresh || !cache) {
    cache = scan();
    cache.catch(() => (cache = undefined));
  }
  return cache;
}

export function systemInfo() {
  const cpus = os.cpus();
  return {
    cpu: cpus[0]?.model.replace(/\((R|TM)\)/g, '').replace(/\s+/g, ' ').trim() ?? 'Unknown processor',
    threads: cpus.length,
    memory: os.totalmem(),
    os: `${win ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'} ${os.release()}`,
  };
}

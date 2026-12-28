// Everything language-specific: how to find its tools, which versions and modes they accept,
// and how to turn a source file into something runnable.
//
// detect(ctx)  -> toolchains: { path, name, standards, defaultStandard, modes, defaultMode, extra }
// build(side)  -> { file, compile: {cmd,args}|null, run: {cmd,args}, artifact: string|null }
import path from 'node:path';
import { MORE_LANGUAGES } from './more-languages.js';

const win = process.platform === 'win32';
const exe = win ? '.exe' : '';
const opt = (value, label = value) => ({ value, label });
const num = (v) => v.split('.').map((x) => parseInt(x, 10) || 0);
export const atLeast = (version, major, minor = 0) => {
  const [a, b = 0] = num(version);
  return a > major || (a === major && b >= minor);
};

const only = (label) => ({ standards: [opt('', label)], defaultStandard: '' });
const LEVELS = [
  opt('-O0', 'O0'),
  opt('-O1', 'O1'),
  opt('-O2', 'O2'),
  opt('-O3', 'O3'),
  opt('-Ofast', 'Ofast'),
  opt('-Os', 'Os'),
];

// ---- C and C++ ------------------------------------------------------------------------

function cFamily({ id, label, ext, standards, preferred, commands, empty, hint }) {
  return {
    id,
    label,
    ext,
    hint,
    empty,
    async detect({ which, run }) {
      const found = await which(commands);
      return Promise.all(
        found.map(async (file) => {
          const banner = await run(file, ['--version']);
          if (!banner) return null;
          const clang = /clang/i.test(banner);
          const version = /(\d+\.\d+\.\d+)/.exec(banner.replace(/\([^)]*\)/g, ''))?.[1] ?? /(\d+\.\d+\.\d+)/.exec(banner)?.[1] ?? '';
          const accepted = await Promise.all(
            standards.map(async ([flag, name]) =>
              (await run(file, [`-std=${flag}`, '-x', id === 'cpp' ? 'c++' : 'c', '-E', win ? 'NUL' : '/dev/null'])) != null ? opt(flag, name) : null,
            ),
          );
          const usable = accepted.filter(Boolean);
          if (!usable.length) return null;
          // libstdc++ keeps std::print and std::stacktrace support in a separate archive on some platforms.
          const archive = id === 'cpp' && !clang ? (await run(file, ['-print-file-name=libstdc++exp.a']))?.trim() : '';
          return {
            path: file,
            name: `${/Apple/.test(banner) ? 'Apple Clang' : clang ? 'Clang' : 'GCC'} ${version}`,
            version,
            standards: usable,
            defaultStandard: usable.find((s) => s.value === preferred)?.value ?? usable[0].value,
            modes: LEVELS,
            defaultMode: '-O2',
            extra: { exp: Boolean(archive && path.isAbsolute(archive)) },
          };
        }),
      );
    },
    build({ dir, toolchain, standard, mode, flags }) {
      const file = path.join(dir, `main.${ext}`);
      const out = path.join(dir, `main${exe}`);
      const args = [`-std=${standard}`, mode, `main.${ext}`, '-o', out, ...(toolchain.extra?.args ?? []), ...flags];
      if (toolchain.extra?.exp && /2[3-9a-c]$/.test(standard)) args.push('-lstdc++exp');
      // Match the 256 MB stack that judges use; Windows defaults to 1 MB.
      if (win) args.push('-Wl,--stack,268435456');
      else args.push('-lm', '-pthread');
      return { file, compile: { cmd: toolchain.path, args }, run: { cmd: out, args: [] }, artifact: out };
    },
  };
}

const cpp = cFamily({
  id: 'cpp',
  label: 'C++',
  ext: 'cpp',
  commands: ['g++', 'clang++', ...[9, 10, 11, 12, 13, 14, 15, 16, 17].map((v) => `g++-${v}`), ...[14, 15, 16, 17, 18, 19, 20, 21].map((v) => `clang++-${v}`)],
  standards: [
    ['c++26', 'C++26'],
    ['c++23', 'C++23'],
    ['c++20', 'C++20'],
    ['c++17', 'C++17'],
    ['c++14', 'C++14'],
    ['c++11', 'C++11'],
    ['c++98', 'C++98'],
    ['gnu++23', 'GNU++23'],
    ['gnu++20', 'GNU++20'],
    ['gnu++17', 'GNU++17'],
  ],
  preferred: 'c++20',
  empty: 'int main() { return 0; }\n',
  hint: 'Install GCC or Clang. On Windows: winget install BrechtSanders.WinLibs.POSIX.UCRT',
});

const c = cFamily({
  id: 'c',
  label: 'C',
  ext: 'c',
  commands: ['gcc', 'clang', ...[9, 10, 11, 12, 13, 14, 15, 16, 17].map((v) => `gcc-${v}`), ...[14, 15, 16, 17, 18, 19, 20, 21].map((v) => `clang-${v}`)],
  standards: [
    ['c23', 'C23'],
    ['c17', 'C17'],
    ['c11', 'C11'],
    ['c99', 'C99'],
    ['c90', 'C90'],
    ['gnu23', 'GNU23'],
    ['gnu17', 'GNU17'],
  ],
  preferred: 'c17',
  empty: 'int main(void) { return 0; }\n',
  hint: 'Install GCC or Clang. On Windows: winget install BrechtSanders.WinLibs.POSIX.UCRT',
});

// ---- Interpreted languages ------------------------------------------------------------

const python = {
  id: 'python',
  label: 'Python',
  ext: 'py',
  empty: 'pass\n',
  hint: 'Install more versions with "py install 3.12" (Windows) or "uv python install 3.12", then rescan.',
  async detect({ which, run, glob, home, env }) {
    const files = await which(['python', 'python3', ...Array.from({ length: 10 }, (_, i) => `python3.${i + 7}`), 'pypy3', 'pypy']);
    const listed = win ? await run('py', ['-0p']) : null;
    for (const m of listed?.matchAll(/([A-Za-z]:\\.*?\.exe)\s*$/gm) ?? []) files.push(m[1]);
    const roots = win
      ? [
          `${env.APPDATA}/uv/python/*/python.exe`,
          `${env.LOCALAPPDATA}/Programs/Python/*/python.exe`,
          `${home}/.pyenv/pyenv-win/versions/*/python.exe`,
          `${home}/{miniconda3,anaconda3}/envs/*/python.exe`,
        ]
      : [`${home}/.local/share/uv/python/*/bin/python3`, `${home}/.pyenv/versions/*/bin/python3`, `${home}/{miniconda3,anaconda3}/envs/*/bin/python3`];
    files.push(...(await glob(roots)));
    const probe =
      'import sys,json,platform;j=getattr(sys,"_jit",None);' +
      'print(json.dumps([sys.executable,platform.python_version(),platform.python_implementation(),bool(j and j.is_available()),' +
      'not getattr(sys,"_is_gil_enabled",lambda:True)()]))';
    return Promise.all(
      [...new Set(files)].map(async (file) => {
        const out = await run(file, ['-c', probe]);
        let info;
        try {
          info = JSON.parse(out.trim());
        } catch {
          return null; // for example the Microsoft Store placeholder
        }
        const [real, version, impl, jit, free] = info;
        return {
          path: real || file,
          name: `${impl === 'PyPy' ? 'PyPy' : 'Python'} ${version}${free ? ' free-threaded' : ''}`,
          version,
          ...only(`${impl === 'PyPy' ? 'PyPy' : 'Python'} ${num(version).slice(0, 2).join('.')}`),
          modes: [opt('', 'Default'), opt('-O', '-O · no asserts'), opt('-OO', '-OO · no docstrings'), ...(jit ? [opt('jit', 'JIT on')] : [])],
          defaultMode: '',
        };
      }),
    );
  },
  build({ dir, toolchain, mode, flags }) {
    const file = path.join(dir, 'main.py');
    return {
      file,
      compile: null,
      run: { cmd: toolchain.path, args: [...(mode.startsWith('-') ? [mode] : []), ...flags, file] },
      // A fixed hash seed keeps set and dict order, and with them output and timing, repeatable.
      env: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONHASHSEED: '0', PYTHON_JIT: mode === 'jit' ? '1' : '0' },
      artifact: null,
    };
  },
};

async function detectNode({ which, run, glob, home, env }) {
  const roots = win
    ? [`${env.NVM_HOME || `${env.LOCALAPPDATA}/nvm`}/v*/node.exe`, `${env.APPDATA}/fnm/node-versions/*/installation/node.exe`]
    : [`${home}/.nvm/versions/node/*/bin/node`, `${home}/.local/share/fnm/node-versions/*/installation/bin/node`];
  const files = [...new Set([...(await which(['node'])), ...(await glob(roots))])];
  const all = await Promise.all(files.map(async (file) => ({ file, version: (await run(file, ['--version']))?.trim().replace(/^v/, '') })));
  return all.filter((x) => x.version);
}

const javascript = {
  id: 'javascript',
  label: 'JavaScript',
  ext: 'js',
  empty: '\n',
  hint: 'Install Node.js from nodejs.org, or add versions with nvm.',
  async detect(ctx) {
    return (await detectNode(ctx)).map(({ file, version }) => ({
      path: file,
      name: `Node ${version}`,
      version,
      ...only(`Node ${num(version)[0]}`),
      modes: [opt('', 'Default'), opt('--no-opt', 'No optimizing JIT'), opt('--jitless', 'Interpreter only')],
      defaultMode: '',
    }));
  },
  build({ dir, toolchain, mode, flags }) {
    const file = path.join(dir, 'main.js');
    return { file, compile: null, run: { cmd: toolchain.path, args: [...(mode ? [mode] : []), ...flags, file] }, artifact: null };
  },
};

/** Just enough of Node's types for programs that read input; the real package is not in the sandbox. */
const NODE_TYPES = `declare var require: any, process: any, Buffer: any, global: any, module: any, exports: any, __dirname: string;
declare module 'node:*';
${['fs', 'os', 'path', 'util', 'readline', 'crypto', 'events', 'assert', 'buffer', 'stream', 'perf_hooks', 'worker_threads'].map((m) => `declare module '${m}';`).join('\n')}
`;

const typescript = {
  id: 'typescript',
  label: 'TypeScript',
  ext: 'ts',
  empty: '\n',
  hint: 'Needs Node.js 22.6 or newer, which runs TypeScript directly.',
  async detect(ctx) {
    const nodes = (await detectNode(ctx)).filter((x) => atLeast(x.version, 22, 6));
    return Promise.all(
      nodes.map(async ({ file, version }) => {
        const transform = (await ctx.run(file, ['--no-warnings', '--experimental-transform-types', '-e', '0'])) != null;
        return {
          path: file,
          name: `Node ${version}`,
          version,
          ...only(`Node ${num(version)[0]}`),
          modes: [opt('strip', 'Strip types'), ...(transform ? [opt('transform', 'Transform (enums)')] : [])],
          defaultMode: 'strip',
        };
      }),
    );
  },
  build({ dir, toolchain, mode, flags }) {
    const file = path.join(dir, 'main.ts');
    if (toolchain.extra?.tsc) {
      // Older Node versions cannot run TypeScript, so the real compiler produces JavaScript first.
      const { tsc, node } = toolchain.extra;
      return {
        file,
        files: { 'node.d.ts': NODE_TYPES },
        compile: { cmd: node, args: [tsc, '--target', 'es2022', '--module', 'commonjs', '--lib', 'es2023,dom', '--strict', '--skipLibCheck', '--pretty', 'false', 'main.ts', 'node.d.ts'] },
        run: { cmd: node, args: [...flags, path.join(dir, 'main.js')] },
        artifact: path.join(dir, 'main.js'),
      };
    }
    const v = toolchain.version;
    const builtIn = atLeast(v, 24) || (num(v)[0] === 23 ? atLeast(v, 23, 6) : atLeast(v, 22, 18));
    const args = ['--no-warnings'];
    if (mode === 'transform') args.push('--experimental-transform-types');
    else if (!builtIn) args.push('--experimental-strip-types');
    return { file, compile: null, run: { cmd: toolchain.path, args: [...args, ...flags, file] }, artifact: null };
  },
};

function script({ id, label, ext, commands, versionArgs, pattern, title, modes, hint, modeArgs = (m) => (m ? [m] : []) }) {
  return {
    id,
    label,
    ext,
    hint,
    empty: id === 'php' ? '<?php\n' : '\n',
    async detect({ which, run }) {
      return Promise.all(
        (await which(commands)).map(async (file) => {
          const m = pattern.exec((await run(file, versionArgs)) ?? '');
          if (!m) return null;
          const name = `${title(m)} ${m[1]}`;
          return { path: file, name, version: m[1], ...only(name), modes: modes(m), defaultMode: '' };
        }),
      );
    },
    build({ dir, toolchain, mode, flags }) {
      const file = path.join(dir, `main.${ext}`);
      return { file, compile: null, run: { cmd: toolchain.path, args: [...modeArgs(mode), ...flags, file] }, artifact: null, env: toolchain.extra?.env };
    },
  };
}

const ruby = script({
  id: 'ruby',
  label: 'Ruby',
  ext: 'rb',
  commands: ['ruby'],
  versionArgs: ['--version'],
  pattern: /ruby (\d+\.\d+\.\d+)/,
  title: () => 'Ruby',
  modes: (m) => [opt('', 'Default'), ...(atLeast(m[1], 3, 1) && !win ? [opt('--yjit', 'YJIT on')] : [])],
  hint: 'Install Ruby from ruby-lang.org or rubyinstaller.org.',
});

const php = script({
  id: 'php',
  label: 'PHP',
  ext: 'php',
  commands: ['php'],
  versionArgs: ['--version'],
  pattern: /PHP (\d+\.\d+\.\d+)/,
  title: () => 'PHP',
  modes: (m) => [opt('', 'Default'), ...(atLeast(m[1], 8) ? [opt('jit', 'OPcache + JIT')] : [])],
  modeArgs: (m) => (m === 'jit' ? ['-d', 'opcache.enable_cli=1', '-d', 'opcache.jit_buffer_size=64M', '-d', 'opcache.jit=tracing'] : []),
  hint: 'Install PHP from php.net.',
});

const lua = script({
  id: 'lua',
  label: 'Lua',
  ext: 'lua',
  commands: ['lua', 'lua5.4', 'lua5.3', 'lua5.1', 'luajit'],
  versionArgs: ['-v'],
  pattern: /Lua(?:JIT)? (\d+\.\d+(?:\.\d+)?)/,
  title: (m) => (m[0].startsWith('LuaJIT') ? 'LuaJIT' : 'Lua'),
  modes: () => [opt('', 'Default')],
  hint: 'Install Lua from lua.org, or LuaJIT.',
});

// ---- Compiled languages with their own drivers ----------------------------------------

const rust = {
  id: 'rust',
  label: 'Rust',
  ext: 'rs',
  empty: 'fn main() {}\n',
  hint: 'Install Rust from rustup.rs.',
  async detect({ which, run }) {
    return Promise.all(
      (await which(['rustc'])).map(async (file) => {
        const version = /rustc (\d+\.\d+\.\d+)/.exec((await run(file, ['--version'])) ?? '')?.[1];
        if (!version) return null;
        const editions = [...(atLeast(version, 1, 85) ? ['2024'] : []), ...(atLeast(version, 1, 56) ? ['2021'] : []), '2018', '2015'];
        return {
          path: file,
          name: `rustc ${version}`,
          version,
          standards: editions.map((e) => opt(e, `Edition ${e}`)),
          defaultStandard: editions.includes('2021') ? '2021' : '2018',
          modes: [opt('0', 'O0 · debug'), opt('1', 'O1'), opt('2', 'O2'), opt('3', 'O3 · release'), opt('s', 'Os · size')],
          defaultMode: '3',
        };
      }),
    );
  },
  build({ dir, toolchain, standard, mode, flags }) {
    const file = path.join(dir, 'main.rs');
    const out = path.join(dir, `main${exe}`);
    return {
      file,
      compile: { cmd: toolchain.path, args: ['--edition', standard, '-C', `opt-level=${mode}`, '--color', 'never', 'main.rs', '-o', out, ...flags] },
      run: { cmd: out, args: [] },
      artifact: out,
    };
  },
};

const go = {
  id: 'go',
  label: 'Go',
  ext: 'go',
  empty: 'package main\n\nfunc main() {}\n',
  hint: 'Install Go from go.dev.',
  async detect({ which, run }) {
    return Promise.all(
      (await which(['go'])).map(async (file) => {
        const version = /go(\d+\.\d+(?:\.\d+)?)/.exec((await run(file, ['version'])) ?? '')?.[1];
        if (!version) return null;
        const minor = num(version)[1];
        const levels = Array.from({ length: Math.min(6, Math.max(1, minor - 16)) }, (_, i) => `go1.${minor - i}`);
        return {
          path: file,
          name: `Go ${version}`,
          version,
          standards: levels.map((l) => opt(l, l.replace('go', 'Go '))),
          defaultStandard: levels[0],
          modes: [opt('', 'Optimized'), opt('-N -l', 'No optimization')],
          defaultMode: '',
        };
      }),
    );
  },
  build({ dir, toolchain, standard, mode, flags }) {
    const file = path.join(dir, 'main.go');
    const out = path.join(dir, `main${exe}`);
    const gc = [`-lang=${standard}`, mode].filter(Boolean).join(' ');
    return {
      file,
      compile: { cmd: toolchain.path, args: ['build', `-gcflags=${gc}`, '-o', out, ...flags, 'main.go'] },
      run: { cmd: out, args: [] },
      artifact: out,
    };
  },
};

/** The class whose body holds "static void main", with its package if there is one. */
export function javaEntry(code) {
  const bare = code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(bare)?.[1];
  const publicType = /\bpublic\s+(?:(?:final|abstract|sealed|strictfp)\s+)*(?:class|record|enum|interface)\s+(\w+)/.exec(bare)?.[1];
  const mainAt = bare.search(/\bstatic\s+(?:final\s+)?void\s+main\s*\(/);
  let entry = publicType ?? 'Main';
  if (mainAt >= 0) {
    let depth = 0;
    const open = [];
    for (const m of bare.slice(0, mainAt).matchAll(/\b(?:class|record|enum|interface)\s+(\w+)|[{}]/g)) {
      if (m[0] === '{') depth++;
      else if (m[0] === '}') {
        depth--;
        while (open.length && open[open.length - 1].depth >= depth) open.pop();
      } else open.push({ name: m[1], depth });
    }
    if (open.length) entry = open[0].name;
  }
  return { file: `${publicType ?? entry}.java`, main: pkg ? `${pkg}.${entry}` : entry };
}

const java = {
  id: 'java',
  label: 'Java',
  ext: 'java',
  empty: 'public class Main { public static void main(String[] a) {} }\n',
  hint: 'Install a JDK, for example from adoptium.net.',
  async detect({ which, run, glob, env }) {
    const files = await which(['javac']);
    if (env.JAVA_HOME) files.push(path.join(env.JAVA_HOME, 'bin', `javac${exe}`));
    files.push(
      ...(await glob(
        win
          ? ['{Java,Eclipse Adoptium,Microsoft,Amazon Corretto,Zulu,BellSoft}'].map((v) => `${env.ProgramFiles}/${v}/*/bin/javac.exe`)
          : ['/usr/lib/jvm/*/bin/javac', '/Library/Java/JavaVirtualMachines/*/Contents/Home/bin/javac'],
      )),
    );
    return Promise.all(
      [...new Set(files)].map(async (file) => {
        const version = /javac (\d+(?:\.\d+)*)/.exec((await run(file, ['-version'])) ?? '')?.[1];
        if (!version || !atLeast(version, 9)) return null;
        const major = num(version)[0];
        const releases = [major, 25, 21, 17, 11, 8].filter((r, i, all) => r <= major && all.indexOf(r) === i);
        return {
          path: file,
          name: `JDK ${version}`,
          version,
          standards: releases.map((r) => opt(String(r), `Java ${r}`)),
          defaultStandard: String(major),
          modes: [opt('', 'Default'), opt('-XX:+UseSerialGC', 'Serial GC'), opt('-XX:TieredStopAtLevel=1', 'C1 only'), opt('-Xint', 'Interpreter only')],
          defaultMode: '',
        };
      }),
    );
  },
  build({ dir, toolchain, standard, mode, flags, code }) {
    const entry = javaEntry(code);
    const out = path.join(dir, 'classes');
    return {
      file: path.join(dir, entry.file),
      compile: { cmd: toolchain.path, args: ['--release', standard, '-encoding', 'UTF-8', '-d', out, entry.file] },
      run: {
        cmd: path.join(path.dirname(toolchain.path), `java${exe}`),
        args: [win ? '-Xss256m' : '-Xss64m', '-Dfile.encoding=UTF-8', ...(mode ? [mode] : []), ...flags, '-cp', out, entry.main],
      },
      artifact: out,
    };
  },
};

const csharp = {
  id: 'csharp',
  label: 'C#',
  ext: 'cs',
  empty: 'return;\n',
  hint: 'Install the .NET SDK (not only the runtime) from dotnet.microsoft.com.',
  async detect({ which, run }) {
    return Promise.all(
      (await which(['dotnet'])).map(async (file) => {
        const versions = [...((await run(file, ['--list-sdks'])) ?? '').matchAll(/^(\d+)\.(\d+)\.\d+/gm)];
        const major = Math.max(0, ...versions.map((m) => Number(m[1])));
        if (major < 6) return null;
        const language = major + 4; // .NET 8 ships C# 12, .NET 9 ships C# 13
        const levels = Array.from({ length: Math.min(5, language - 8) }, (_, i) => String(language - i));
        return {
          path: file,
          name: `.NET ${major}`,
          version: String(major),
          standards: levels.map((l) => opt(l, `C# ${l}`)),
          defaultStandard: levels[0],
          modes: [opt('Release'), opt('Debug')],
          defaultMode: 'Release',
        };
      }),
    );
  },
  build({ dir, toolchain, standard, mode, flags }) {
    const file = path.join(dir, 'main.cs');
    const out = path.join(dir, 'out');
    const { mono, csc, refs, framework } = toolchain.extra ?? {};
    const release = mode === 'Release' ? ['-optimize+'] : ['-optimize-'];
    if (mono) {
      const exeFile = path.join(dir, 'main.exe');
      return { file, compile: { cmd: toolchain.path, args: [`-langversion:${standard}`, ...release, '-unsafe', '-r:System.Numerics.dll', `-out:${exeFile}`, ...flags, 'main.cs'] }, run: { cmd: mono, args: [exeFile] }, artifact: exeFile };
    }
    if (csc) {
      // Calling the compiler directly skips several seconds of project setup.
      const dll = path.join(dir, 'main.dll');
      return {
        file,
        files: {
          'usings.cs': ['System', 'System.Collections.Generic', 'System.IO', 'System.Linq', 'System.Net.Http', 'System.Threading', 'System.Threading.Tasks'].map((n) => `global using global::${n};\n`).join(''),
          'main.runtimeconfig.json': JSON.stringify({ runtimeOptions: { framework: { name: 'Microsoft.NETCore.App', version: framework }, configProperties: { 'System.Globalization.Invariant': true } } }),
          'refs.rsp': refs.map((r) => `-r:"${r}"`).join('\n'),
        },
        compile: { cmd: toolchain.path, args: ['exec', csc, '-nologo', '-unsafe', '-nullable:enable', `-langversion:${standard}`, ...release, '@refs.rsp', `-out:${dll}`, ...flags, 'main.cs', ...(Number(standard) >= 10 ? ['usings.cs'] : [])] },
        run: { cmd: toolchain.path, args: ['exec', dll] },
        artifact: dll,
        // W^X needs a large memory file, which the sandbox's file size limit forbids.
        env: { DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_EnableWriteXorExecute: '0' },
      };
    }
    return {
      file,
      files: {
        'main.csproj': `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net${toolchain.version}.0</TargetFramework><LangVersion>${standard}</LangVersion><ImplicitUsings>enable</ImplicitUsings><AllowUnsafeBlocks>true</AllowUnsafeBlocks><InvariantGlobalization>true</InvariantGlobalization></PropertyGroup></Project>\n`,
      },
      compile: { cmd: toolchain.path, args: ['build', 'main.csproj', '-c', mode, '-o', out, '-nologo', '-v', 'q', ...flags] },
      env: { DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', MSBUILDDISABLENODEREUSE: '1' },
      run: { cmd: path.join(out, `main${exe}`), args: [] },
      artifact: path.join(out, 'main.dll'),
    };
  },
};

export const LANGUAGES = [cpp, c, python, javascript, typescript, java, csharp, go, rust, ruby, php, lua, ...MORE_LANGUAGES];
export const languageById = new Map(LANGUAGES.map((l) => [l.id, l]));

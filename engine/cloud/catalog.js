// Turns Wandbox's public compiler list into the same language list that a local scan produces.
// Runs in the browser, so nothing here may depend on Node.
const opt = (value, label = value) => ({ value, label });
const num = (v) => (v.match(/\d+/g) ?? []).map(Number);
const newer = (a, b) => b.localeCompare(a, undefined, { numeric: true });
const only = (label) => ({ standards: [opt('', label)], defaultStandard: '' });
const plain = { modes: [opt('', 'Default')], defaultMode: '' };
const LEVELS = ['-O0', '-O1', '-O2', '-O3', '-Ofast', '-Os'].map((v) => opt(v, v.slice(1)));

/** The standards each C or C++ compiler accepts are part of its published options. */
function cStandards(item, preferred) {
  const select = item.switches.find((s) => /^std-c/.test(s.name));
  const listed = (select?.options ?? []).map((o) => /-std=(\S+)/.exec(o['display-flags'])?.[1]).filter(Boolean);
  // The published list stops short of what newer compilers accept.
  const clang = /clang/.test(item.name);
  const major = /head/.test(item.name) ? 99 : num(item.name)[0];
  if (item.language === 'C++' && major >= (clang ? 17 : 14)) listed.push('c++2c');
  if (item.language === 'C' && major >= 8) listed.push('c17', 'gnu17');
  if (item.language === 'C' && major >= 9) listed.push('c2x', 'gnu2x');
  const standards = listed
    .map((flag) => {
      const nice = { '98': '98', '03': '03', '0x': '11', '1y': '14', '1z': '17', '2a': '20', '2b': '23', '2c': '26', '9x': '99', '1x': '11', '2x': '23', '89': '90' };
      const [, family, year] = /^(\D+?)(\d\w)$/.exec(flag) ?? [];
      return family ? opt(flag, `${family.toUpperCase()}${nice[year] ?? year}`) : null;
    })
    .filter((s, i, all) => s && all.findIndex((x) => x?.label === s.label) === i)
    .sort((a, b) => Number(a.label.startsWith('GNU')) - Number(b.label.startsWith('GNU')) || Number(/(\d\d)$/.exec(b.label)[1] < 90) - Number(/(\d\d)$/.exec(a.label)[1] < 90) || newer(a.label, b.label));
  if (!standards.length) return null;
  const pick = preferred.map((l) => standards.find((s) => s.label === l)).find(Boolean) ?? standards[0];
  return { standards, defaultStandard: pick.value, modes: LEVELS, defaultMode: '-O2' };
}

function cName(name, version) {
  const clang = /clang/.test(name);
  const trunk = /head/.test(name);
  return { name: `${clang ? 'Clang' : 'GCC'} ${trunk ? 'trunk' : version}`, rank: `${clang ? 1 : 2}.${trunk ? 0 : version}` };
}

const range = (from, to) => Array.from({ length: Math.max(0, from - to + 1) }, (_, i) => from - i);

/** id, label, extension, Wandbox's language name, and how to describe one of its compilers. */
const LANGUAGES = [
  ['cpp', 'C++', 'cpp', 'C++', (n, v, x) => ({ ...cName(n, v), ...cStandards(x, ['C++20', 'C++17']) })],
  ['c', 'C', 'c', 'C', (n, v, x) => ({ ...cName(n, v), ...cStandards(x, ['C17', 'C11']) })],
  ['python', 'Python', 'py', 'Python', (n, v) => {
    if (/head/.test(n)) return null;
    const pypy = /^pypy-(\d+\.\d+)-v?(.+)/.exec(n);
    const short = pypy ? pypy[1] : num(v).slice(0, 2).join('.');
    return { name: pypy ? `PyPy ${pypy[1]} (${pypy[2]})` : `Python ${v}`, ...only(`Python ${short}`), modes: [opt('', 'Default'), opt('-O', '-O · no asserts')], defaultMode: '', rank: pypy ? `0.${short}` : v };
  }],
  ['javascript', 'JavaScript', 'js', 'JavaScript', (n, v) => (/^nodejs/.test(n) ? { name: `Node ${v}`, ...only(`Node ${num(v)[0]}`), modes: [opt('', 'Default'), opt('--no-opt', 'No optimizing JIT'), opt('--jitless', 'Interpreter only')], defaultMode: '' } : null)],
  ['typescript', 'TypeScript', 'ts', 'TypeScript', (n, v) => ({ name: `TypeScript ${v}`, ...only(`TypeScript ${v}`), ...plain })],
  ['java', 'Java', 'java', 'Java', (n) => {
    const major = num(n)[0];
    const releases = [major, 21, 17, 11, 8].filter((r, i, all) => r <= major && all.indexOf(r) === i);
    return { name: `JDK ${major}`, standards: releases.map((r) => opt(String(r), `Java ${r}`)), defaultStandard: String(major), modes: [opt('', 'Default'), opt('-XX:+UseSerialGC', 'Serial GC'), opt('-XX:TieredStopAtLevel=1', 'C1 only'), opt('-Xint', 'Interpreter only')], defaultMode: '' };
  }],
  ['csharp', 'C#', 'cs', 'C#', (n, v) => {
    const mono = /^mono/.test(n);
    const top = mono ? (num(v)[0] >= 6 ? 9 : 7) : num(v)[0] + 4;
    return { name: mono ? `Mono ${v}` : `.NET ${v}`, standards: range(top, Math.max(5, top - 4)).map((l) => (l === 7 ? opt('7.3', 'C# 7.3') : opt(String(l), `C# ${l}`))), defaultStandard: top === 7 ? '7.3' : String(top), modes: [opt('Release'), opt('Debug')], defaultMode: 'Release', rank: mono ? `0.${v}` : v };
  }],
  ['go', 'Go', 'go', 'Go', (n, v) => {
    const minor = num(v)[1];
    const levels = range(minor, Math.max(1, minor - 5)).map((m) => `go1.${m}`);
    // From 1.20 on, Go must first compile its own standard library. That never finished in time here.
    if (minor >= 20) return null;
    return { name: `Go ${v}`, standards: levels.map((l) => opt(l, l.replace('go', 'Go '))), defaultStandard: levels[0], modes: [opt('', 'Optimized'), opt('-N -l', 'No optimization')], defaultMode: '' };
  }],
  ['rust', 'Rust', 'rs', 'Rust', (n, v) => {
    const minor = num(v)[1];
    const editions = [...(minor >= 85 ? ['2024'] : []), '2021', '2018', '2015'];
    return { name: `Rust ${v}`, standards: editions.map((e) => opt(e, `Edition ${e}`)), defaultStandard: '2021', modes: [opt('0', 'O0 · debug'), opt('1', 'O1'), opt('2', 'O2'), opt('3', 'O3 · release'), opt('s', 'Os · size')], defaultMode: '3' };
  }],
  ['swift', 'Swift', 'swift', 'Swift', (n, v) => {
    const versions = num(v)[0] >= 6 ? ['6', '5'] : ['5'];
    return { name: `Swift ${v} (no Foundation)`, standards: versions.map((s) => opt(s, `Swift ${s} mode`)), defaultStandard: '5', modes: [opt('-Onone', 'Debug'), opt('-O', 'Release'), opt('-Ounchecked', 'Unchecked')], defaultMode: '-O' };
  }],
  ['ruby', 'Ruby', 'rb', 'Ruby', (n, v) => (/^mruby/.test(n) ? { name: `mruby ${v}`, ...only(`mruby ${v}`), ...plain, rank: `0.${v}` } : { name: `Ruby ${v}`, ...only(`Ruby ${v}`), ...plain })],
  ['php', 'PHP', 'php', 'PHP', (n, v) => ({ name: `PHP ${v}`, ...only(`PHP ${v}`), ...plain })],
  ['scala', 'Scala', 'scala', 'Scala', (n, v) => ({ name: `Scala ${v}`, ...only(`Scala ${v}`), modes: [opt('', 'Default'), opt('-Xint', 'Interpreter only')], defaultMode: '' })],
  ['haskell', 'Haskell', 'hs', 'Haskell', (n, v) => {
    const standards = [...(num(v)[0] >= 9 && num(v)[1] >= 2 ? [opt('GHC2021')] : []), opt('Haskell2010', 'Haskell 2010'), opt('Haskell98', 'Haskell 98')];
    return { name: `GHC ${v}`, standards, defaultStandard: standards[0].value, modes: ['-O0', '-O1', '-O2'].map((m) => opt(m, m.slice(1))), defaultMode: '-O2' };
  }],
  ['julia', 'Julia', 'jl', 'Julia', (n, v) => ({ name: `Julia ${v}`, ...only(`Julia ${v}`), modes: ['-O0', '-O1', '-O2', '-O3'].map((m) => opt(m, m.slice(1))), defaultMode: '-O2' })],
  ['r', 'R', 'r', 'R', (n, v) => ({ name: `R ${v}`, ...only(`R ${v}`), ...plain })],
  ['perl', 'Perl', 'pl', 'Perl', (n, v) => ({ name: `Perl ${v}`, ...only(`Perl ${v}`), ...plain })],
  ['lua', 'Lua', 'lua', 'Lua', (n, v) => ({ name: `${/jit/.test(n) ? 'LuaJIT' : 'Lua'} ${v}`, ...only(`Lua ${v}`), ...plain, rank: /jit/.test(n) ? `0.${v}` : v })],
  // LDC and GDC are listed too, but libraries they need are missing there.
  ['d', 'D', 'd', 'D', (n, v) => (/^dmd/.test(n) ? { name: `DMD ${v}`, ...only(`D ${v}`), modes: [opt('debug', 'Debug'), opt('release', 'Release')], defaultMode: 'release' } : null)],
  ['nim', 'Nim', 'nim', 'Nim', (n, v) => ({ name: `Nim ${v}`, ...only(`Nim ${v}`), modes: [opt('debug', 'Debug'), opt('release', 'Release'), opt('danger', 'Danger · no checks')], defaultMode: 'release' })],
  // Newer versions need more time to build even a small program than a test can have.
  ['zig', 'Zig', 'zig', 'Zig', (n, v) => (/head/.test(n) || num(v)[1] >= 14 ? null : { name: `Zig ${v}`, ...only(`Zig ${v}`), modes: ['Debug', 'ReleaseSafe', 'ReleaseFast', 'ReleaseSmall'].map((m) => opt(m)), defaultMode: 'ReleaseFast' })],
  ['ocaml', 'OCaml', 'ml', 'OCaml', (n, v) => ({ name: `OCaml ${v}`, ...only(`OCaml ${v}`), modes: [opt('', 'Default'), opt('unsafe', 'No bounds checks')], defaultMode: '' })],
  ['pascal', 'Pascal', 'pas', 'Pascal', (n, v) => ({ name: `Free Pascal ${v}`, standards: [opt('fpc', 'FPC mode'), opt('objfpc', 'ObjFPC mode'), opt('delphi', 'Delphi mode'), opt('tp', 'Turbo Pascal mode')], defaultStandard: 'objfpc', modes: ['-O-', '-O1', '-O2', '-O3', '-O4'].map((m) => opt(m, m === '-O-' ? 'O0' : m.slice(1))), defaultMode: '-O2' })],
  ['elixir', 'Elixir', 'exs', 'Elixir', (n, v) => ({ name: `Elixir ${v}`, ...only(`Elixir ${v}`), ...plain })],
  ['erlang', 'Erlang', 'erl', 'Erlang', (n, v) => ({ name: `Erlang ${v}`, ...only(`OTP ${num(v)[0]}`), ...plain })],
  ['groovy', 'Groovy', 'groovy', 'Groovy', (n, v) => ({ name: `Groovy ${v}`, ...only(`Groovy ${v}`), ...plain })],
  ['lisp', 'Common Lisp', 'lisp', 'Lisp', (n, v) => ({ name: `${/sbcl/.test(n) ? 'SBCL' : 'CLISP'} ${v}`, ...only('Common Lisp'), ...plain, rank: /sbcl/.test(n) ? `9.${v}` : v })],
  ['pony', 'Pony', 'pony', 'Pony', (n, v) => ({ name: `Pony ${v}`, ...only(`Pony ${v}`), modes: [opt('debug', 'Debug'), opt('release', 'Release')], defaultMode: 'release' })],
  ['bash', 'Bash', 'sh', 'Bash script', () => ({ name: 'Bash', ...only('Bash'), ...plain })],
  ['sql', 'SQL (SQLite)', 'sql', 'SQL', (n, v) => ({ name: `SQLite ${v}`, ...only(`SQLite ${v}`), ...plain })],
];

export function catalog(list) {
  return LANGUAGES.map(([id, label, ext, wandbox, describe]) => {
    const toolchains = list
      .filter((x) => x.language === wandbox)
      .map((x) => {
        const version = /\d[\w.+]*$/.exec(x.name.replace(/-c$/, ''))?.[0] ?? '';
        const d = describe(x.name, version, x);
        if (!d?.standards) return null;
        const { rank = /head/.test(x.name) ? '0' : version, ...rest } = d;
        return { rank, id: `cloud:${x.name}`, version, path: x.name, ...rest };
      })
      .filter(Boolean)
      .sort((a, b) => newer(a.rank, b.rank))
      .map(({ rank, ...t }) => t);
    return { id, label, ext, hint: 'Not offered by the cloud service right now.', toolchains };
  });
}

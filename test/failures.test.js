import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { compare, has, side } from './helpers.js';

const SLOW = '#include <iostream>\nint main(){ long long n; std::cin>>n; long long s=0; for(long long i=0;i<n;i++) for(long long j=0;j<=i;j++){ s+=j&1; asm volatile(""); } std::cout<<s<<"\\n"; }';
const FAST = '#include <iostream>\nint main(){ long long n; std::cin>>n; long long s=0; for(long long i=0;i<n;i++) s+=(i+1)/2; std::cout<<s<<std::endl; }';
const failure = (kind, check = () => {}) => (e) => {
  assert.equal(e.kind, kind, e.stack);
  check(e);
  return true;
};
const cpp = { skip: !has('cpp') && 'no C++ compiler' };
const py = { skip: !has('python') && 'no Python' };

after(async () => assert.deepEqual(await readdir(path.join(os.tmpdir(), 'hiyu')).catch(() => []), [], 'work folders are cleaned up'));

test('different output stops the test and says where', cpp, () =>
  assert.rejects(
    compare(side('cpp', FAST), side('cpp', FAST.replace('s=0', 's=1')), { cases: [{ stdin: '5' }] }),
    failure('mismatch', (e) => assert.equal(e.detail.diff.line, 1)),
  ));

test('compile errors are reported for both sides', cpp, () =>
  assert.rejects(
    compare(side('cpp', 'int main(){ return x; }'), side('cpp', '\nint main(){ y; }')),
    failure('compile', (e) => assert.deepEqual(e.detail.sides.map((s) => [s.side, s.diagnostics[0].line]), [['a', 1], ['b', 2]])),
  ));

test('crashes, endless loops, runaway output and memory are contained', cpp, async () => {
  const ok = side('cpp', 'int main(){}');
  const run = (code, settings) => compare(ok, side('cpp', code, { mode: '-O0' }), { settings: { effort: 'quick', timeoutSeconds: 2, ...settings } });
  await assert.rejects(run('int main(){ volatile int*p=0; *p=1; }'), failure('runtime', (e) => assert.match(e.message, /memory it does not own/)));
  await assert.rejects(run('int main(){ for(;;); }'), failure('runtime', (e) => assert.match(e.message, /2 s limit/)));
  await assert.rejects(run('#include <cstdio>\nint main(){ for(;;) puts("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"); }', { timeoutSeconds: 60 }), failure('runtime', (e) => assert.match(e.message, /64 MB/)));
  await assert.rejects(run('#include <vector>\n#include <cstring>\nint main(){ std::vector<char*> v; for(;;){ char*p=new char[1<<20]; memset(p,1,1<<20); v.push_back(p);} }', { memoryMB: 128, timeoutSeconds: 20 }), failure('runtime', (e) => assert.match(e.message, /128 MB memory limit/)));
});

test('cancelling stops promptly', cpp, async () => {
  const c = new AbortController();
  setTimeout(() => c.abort(), 3000);
  const t = performance.now();
  await assert.rejects(compare(side('cpp', 'int main(){for(;;);}', { mode: '-O0' }), side('cpp', 'int main(){}'), { settings: { timeoutSeconds: 60 } }, c.signal));
  assert.ok(performance.now() - t < 6000);
});

test('python errors point at the line', py, () =>
  assert.rejects(
    compare(side('python', 'print(1)'), side('python', 'x=1\nprint(1/0)')),
    failure('runtime', (e) => assert.deepEqual([e.detail.side, e.detail.diagnostics[0].line], ['b', 2])),
  ));

test('quitting mid-test takes the measured program with it', cpp, async () => {
  const { spawn, execFileSync } = await import('node:child_process');
  const code = `
    const { side, compare } = await import('./helpers.js');
    const loop = side('cpp', '#include <cstdio>\\nint main(){ for(;;); }', { mode: '-O0' });
    compare(loop, loop, { settings: { timeoutSeconds: 100 } }, undefined).catch(() => {});
    setTimeout(() => process.exit(0), 8000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { cwd: import.meta.dirname, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 4000));
  const count = () => {
    const out = process.platform === 'win32'
      ? execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "Name='hiyu-runner.exe'" | Where-Object ParentProcessId -eq ${child.pid} | Measure-Object).Count`])
      : execFileSync('sh', ['-c', `pgrep -P ${child.pid} | wc -l`]);
    return Number(String(out).trim());
  };
  assert.equal(count(), 1, 'the program is running');
  await new Promise((r) => (child.exitCode === null ? child.on('exit', r) : r()));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(count(), 0, 'and it is gone after quitting');
});

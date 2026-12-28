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

test('a better algorithm is recognised, with its growth rate', cpp, async () => {
  const { result, events } = await compare(side('cpp', SLOW), side('cpp', FAST), {
    cases: [{ name: 'big', stdin: '20000' }],
    scaling: { enabled: true, template: '{{n}}', sizes: [8000, 12000, 16000, 24000] },
  });
  assert.equal(result.speed.total.verdict, 'faster');
  assert.ok(result.speed.total.value > 3, String(result.speed.total.value));
  assert.ok(result.scaling.a.exponent > 1.6 && result.scaling.a.exponent < 2.4, JSON.stringify(result.scaling));
  assert.equal(result.checked, 5);
  assert.equal(result.metrics.find((m) => m.key === 'loops').a, 2);
  assert.ok(events.filter((e) => e.type === 'sample').length === result.settings.rounds);
});

test('identical programs are not declared different by much', cpp, async () => {
  const { result } = await compare(side('cpp', SLOW), side('cpp', SLOW), { cases: [{ stdin: '15000' }] });
  assert.ok(Math.abs(result.speed.total.value - 1) < 0.1, String(result.speed.total.value));
});

test('languages can be compared with each other', { skip: !(has('cpp') && has('python')) && 'needs C++ and Python' }, async () => {
  const p = 'n=int(input())\ns=0\nfor i in range(n):\n    s+=(i+1)//2\nprint(s)\n';
  const { result } = await compare(side('python', p), side('cpp', FAST), { cases: [{ name: 'm', stdin: '2000000' }] });
  assert.equal(result.speed.total.verdict, 'faster');
  assert.ok(result.speed.compute === null || result.speed.compute.value > result.speed.total.value);
});

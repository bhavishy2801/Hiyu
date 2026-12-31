// Explaining a speedup, worst-case inputs, and the largest input within a time limit.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { has, side } from './helpers.js';

const { credit, diffLines, mix, partitions, runBlame, shares, splitChanges } = await import('../engine/blame.js');
const { runReach, runShapes } = await import('../engine/probe.js');
const { expandTemplate, SHAPES } = await import('../engine/inputs.js');
const js = { skip: !has('javascript') && 'no Node' };
const cpp = { skip: !has('cpp') && 'no C++ compiler' };
const settings = { effort: 'quick', timeoutSeconds: 5 };
const fails = (kind, match) => (e) => e.kind === kind && match.test(e.message);

after(async () => assert.deepEqual(await readdir(path.join(os.tmpdir(), 'hiyu')).catch(() => []), [], 'work folders are cleaned up'));

test('a diff turns one list into the other', () => {
  let x = 7;
  const next = (n) => (x = (x * 48271) % 2147483647) % n;
  for (let k = 0; k < 300; k++) {
    const a = Array.from({ length: next(12) }, () => 'abc'[next(3)]);
    const b = Array.from({ length: next(12) }, () => 'abc'[next(3)]);
    const groups = diffLines(a, b).map((d) => [d]);
    assert.equal(mix({ a, b, groups, cosmetic: [] }, 2 ** groups.length - 1), b.join('\n'));
    assert.equal(mix({ a, b, groups, cosmetic: [] }, 0), a.join('\n'));
  }
});

test('changes are separated, limited, and comments do not count', () => {
  const a = 'int a = 1;\nkeep();\nfor (x) {\n  slow();\n}\nkeep();\n// old\nend();';
  const b = 'int a = 2;\nkeep();\nwhile (y) {\n  fast();\n}\nkeep();\n// new\nend();';
  const s = splitChanges(a, b, 'cpp', 4);
  assert.equal(s.groups.length, 2);
  assert.equal(s.cosmetic.length, 1);
  assert.equal(mix(s, 3), b);
  assert.equal(mix(s, 1), a.replace('= 1', '= 2').replace('old', 'new'));
  assert.equal(splitChanges(a, b, 'cpp', 1).groups.length, 1);
  assert.equal(splitChanges('#include <map>\nx', '#include <set>\nx', 'cpp', 4).groups.length, 1, 'an include is not a comment');
  assert.equal(splitChanges('a\r\nb\r\n', 'a\nb\n', 'python', 4).groups.length, 0);
});

test('groupings are complete, the finest first', () => {
  assert.deepEqual([1, 2, 3, 4].map((n) => partitions(n).length), [1, 2, 5, 15]);
  assert.equal(partitions(4)[0].length, 4);
  assert.ok(partitions(4).every((p) => p.reduce((x, y) => x ^ y, 0) === 15));
});

test('shares multiply to the whole speedup, even when changes overlap', () => {
  const times = new Map([[0, 100], [1, 50], [2, 20], [3, 16], [4, 100], [5, 50], [6, 20], [7, 16]]);
  const s = shares([1, 2, 4], (m) => times.get(m));
  assert.ok(Math.abs(s[0] * s[1] * s[2] - 100 / 16) < 1e-9);
  assert.ok(Math.abs(s[2] - 1) < 1e-9);
  assert.ok(Math.abs(s[0] - Math.sqrt((100 / 50) * (20 / 16))) < 1e-9);
});

test('noise is not credited to a change, and the parts still match the whole', () => {
  let x = 11;
  const noise = () => 1 + ((x = (x * 48271) % 2147483647) / 2147483647 - 0.5) * 0.3;
  const times = new Map([[0, 100], [1, 40], [2, 97], [3, 39]].map(([m, t]) => [m, Array.from({ length: 9 }, () => t * noise())]));
  const [big, none] = credit([1, 2], times, 1.1);
  const mid = (m) => [...times.get(m)].sort((a, b) => a - b)[4];
  assert.equal(big.verdict, 'faster');
  assert.equal(none.verdict, 'same');
  assert.ok(Math.abs(big.value * none.value - mid(0) / mid(3)) < 1e-9);
  assert.ok(big.low <= big.value && big.value <= big.high);
});

const SPIN = 'const spin=(n)=>{let s=0;for(let i=0;i<n;i++)s=(s*31+i)%1000003;return s};';
const program = (first, last) => `${SPIN}\n${first}\nconst mid = 1;\nconsole.log(mid);\n${last}\nconsole.log(2);\n`;

test('the change that did the work is named, and the other can go', js, async () => {
  const events = [];
  const r = await runBlame({ a: side('javascript', program('spin(6e7);', 'const z = [1, 2];')), b: side('javascript', program('spin(1e5);', 'const z = new Set([1, 2]);')), settings }, (e) => events.push(e));
  assert.equal(r.parts.length, 2);
  assert.equal(r.builds, 4);
  assert.equal(r.parts[0].share.verdict, 'faster');
  assert.ok(r.parts[0].share.value > 1.5 && Math.abs(Math.log(r.parts[1].share.value)) < 0.3, JSON.stringify(r.parts.map((p) => p.share)));
  assert.ok(Math.abs(Math.log(r.parts[0].share.value * r.parts[1].share.value / r.total.value)) < 1e-9);
  assert.deepEqual(r.parts[0].pieces[0], { lineA: 2, lineB: 2, removed: ['spin(6e7);'], added: ['spin(1e5);'], more: 0 });
  if (r.parts[1].share.verdict !== 'faster' && r.simpler) assert.match(r.simpler.code, /spin\(1e5\)[^]*\[1, 2\];/);
  assert.ok(events.some((e) => e.stage === 'measure'));
});

test('an edit that compiles to the same program has no effect, for certain', cpp, async () => {
  const code = (test, n) => `#include <iostream>\nint main(){\n unsigned long long s=0,n=${n};\n std::cout<<"";\n for(unsigned long long i=0;i<n;i++) s=s*31+(i^(s>>7));\n std::cout<<"";\n if(${test}) std::cout<<(s==1); else std::cout<<(s==1);\n}`;
  const r = await runBlame({ a: side('cpp', code('s % 2 == 0', '60000000')), b: side('cpp', code('(s & 1) == 0', '1000000')), settings }, () => {});
  assert.deepEqual(r.parts.map((p) => p.identical), [false, true]);
  assert.equal(r.parts[1].share.value, 1);
  assert.equal(r.parts[1].share.verdict, 'same');
  assert.equal(r.parts[0].share.verdict, 'faster');
  assert.ok(r.simpler.code.includes('s % 2 == 0') && r.simpler.code.includes('n=1000000;'));
});

test('changes that need each other are kept together', js, async () => {
  const r = await runBlame({ a: side('javascript', program('const f = () => 1;', 'spin(f() * 3e7);')), b: side('javascript', program('const g = () => 1;', 'spin(g() * 1e5);')), settings }, () => {});
  assert.equal(r.parts.length, 1);
  assert.equal(r.parts[0].joined, 2);
  assert.equal(r.broken, 2);
  assert.equal(r.simpler, null);
});

test('what cannot be explained is refused clearly', js, async () => {
  const p = side('javascript', 'console.log(1)');
  await assert.rejects(runBlame({ a: p, b: { ...p, code: 'console.log(1)\n// hi' }, settings }, () => {}), fails('setup', /are the same/));
  await assert.rejects(runBlame({ a: { ...p, language: 'cpp' }, b: p, settings }, () => {}), fails('setup', /same language/));
  await assert.rejects(runBlame({ a: p, b: { ...p, code: 'console.log(2)' }, settings }, () => {}), fails('setup', /different answers/));
  await assert.rejects(runBlame({ a: p, b: { ...p, code: 'process.exit(3)' }, settings }, () => {}), (e) => fails('runtime', /candidate failed/)(e) && e.detail.side === 'b');
});

test('every arrangement keeps the values, and random stays as it was', () => {
  const nums = (t) => t.split(/\s+/).map(Number);
  const at = (shape, template = '{{ints n 1 500}}') => expandTemplate(template, 400, 3, shape);
  const up = nums(at('random')).sort((x, y) => x - y);
  assert.equal(at('random'), expandTemplate('{{ints n 1 500}}', 400, 3));
  assert.deepEqual(nums(at('sorted')), up);
  assert.deepEqual(nums(at('reversed')), [...up].reverse());
  for (const s of ['nearly', 'peak']) assert.deepEqual(nums(at(s)).sort((x, y) => x - y), up, s);
  assert.notDeepEqual(nums(at('nearly')), up);
  assert.equal(new Set(nums(at('same'))).size, 1);
  assert.ok(new Set(nums(at('few'))).size <= 3);
  for (const s of SHAPES) assert.equal(new Set(nums(at(s, '{{perm n}}'))).size, 400, `${s} stays a permutation`);
  assert.equal(at('sorted', '{{grid 3 n 0 9}}').split('\n').length, 3);
  assert.equal(at('sorted', '{{floats 5 -9 9}}').split(' ').length, 5);
});

const READ = "const v=require('fs').readFileSync(0,'utf8').trim().split(/\\s+/).map(Number);";
const NAIVE = `${READ}
const sort = (a) => { const st=[[0,a.length-1]]; while(st.length){ let [l,h]=st.pop(); if(l>=h) continue; const p=a[l]; let i=l; for(let j=l+1;j<=h;j++) if(a[j]<p){ i++; const t=a[i];a[i]=a[j];a[j]=t; } a[l]=a[i]; a[i]=p; st.push([l,i-1],[i+1,h]); } };
sort(v); console.log(v.join(' '));`;

test('the arrangement that hurts is found', js, async () => {
  const r = await runShapes({ a: side('javascript', `${READ} v.sort((x,y)=>x-y); console.log(v.join(' '))`), b: side('javascript', NAIVE), probe: { template: '{{ints n 1 1000000}}\n', n: 30000 }, settings }, () => {});
  const of = (s) => r.rows.find((x) => x.shape === s);
  assert.deepEqual(r.rows.map((x) => x.shape), SHAPES);
  assert.ok(of('sorted').slowdown.b > 2, JSON.stringify(of('sorted')));
  assert.equal(of('sorted').speed.verdict, 'slower');
  assert.ok(of('sorted').slowdown.a < 2);
});

test('a crash on one arrangement is a finding, not the end', js, async () => {
  const r = await runShapes({ a: side('javascript', `${READ} console.log(v.length)`), b: side('javascript', `${READ} if(v.every((x,i)=>!i||x>=v[i-1])&&v[0]!==v.at(-1)) throw 1; console.log(v[0]===v.at(-1)&&v[1]===v[0]?0:v.length)`), probe: { template: '{{ints n 1 1000000}}', n: 500 }, settings }, () => {});
  const of = (s) => r.rows.find((x) => x.shape === s);
  assert.equal(of('sorted').status, 'crash');
  assert.deepEqual(of('sorted').failed, ['b']);
  assert.equal(of('same').status, 'differs');
  assert.equal(of('reversed').status, 'ok');
  await assert.rejects(runShapes({ a: side('javascript', '1'), b: side('javascript', '1'), probe: { template: '{{n}}', n: 5 }, settings }, () => {}), fails('setup', /no list/));
});

test('the largest input within the limit is found', cpp, async () => {
  const code = (power) => `#include <iostream>\nint main(){ unsigned long long n,s=0; std::cin>>n; unsigned long long m=${power === 2 ? 'n*n' : 'n'}; for(unsigned long long i=0;i<m;i++) s=s*31+(i^(s>>7)); std::cout<<(s==12345?0:n); }`;
  const events = [];
  const r = await runReach({ a: side('cpp', code(2)), b: side('cpp', code(1)), probe: { template: '{{n}}\n', seconds: 0.4 }, settings }, (e) => events.push(e));
  assert.ok(r.a.exact && r.a.why === 'time' && r.a.ms <= 400, JSON.stringify(r.a));
  assert.ok(r.a.next / r.a.n <= 1.1);
  // The linear program should reach about the square of what the quadratic one does.
  assert.ok(r.b.why === 'cap' || (r.b.n > r.a.n ** 2 / 3 && r.b.n < r.a.n ** 2 * 3), `${r.a.n} and ${r.b.n}`);
  assert.equal(r.agree, true);
  assert.ok(events.some((e) => e.stage === 'reach' && e.side === 'b'));
});

test('other reasons to stop are told apart', js, async () => {
  const r = await runReach({ a: side('javascript', "const n=+require('fs').readFileSync(0,'utf8');if(n>3000)throw 1;console.log(n)"), b: side('javascript', 'process.exit(2)'), probe: { template: '{{n}}', seconds: 1 }, settings }, () => {});
  assert.equal(r.a.why, 'crash');
  assert.ok(r.a.n > 2800 && r.a.n <= 3000, String(r.a.n));
  assert.equal(r.b.n, 0);
  assert.equal(r.agree, null);
});

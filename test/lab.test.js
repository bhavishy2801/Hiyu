import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { compare, has, side } from './helpers.js';

const { huntSizes, runHunt, runRank } = await import('../engine/lab.js');
const { expandTemplate } = await import('../engine/inputs.js');
const js = { skip: !has('javascript') && 'no Node' };
const cpp = { skip: !has('cpp') && 'no C++ compiler' };
const read = "const v=require('fs').readFileSync(0,'utf8').trim().split(/\\s+/).map(Number).slice(1);";
// The largest sum of neighbours; the second version forgets that all numbers can be negative.
const RIGHT = `${read} let best=-Infinity,run=-Infinity; for(const x of v){run=Math.max(x,run+x);best=Math.max(best,run)} console.log(best)`;
const WRONG = `${read} let best=0,run=0; for(const x of v){run=Math.max(0,run+x);best=Math.max(best,run)} console.log(best)`;
const hunt = (a, b, over = {}, events = []) =>
  runHunt({ a: side('javascript', a), b: side('javascript', b), hunt: { template: '{{n}}\n{{ints n -10 10}}\n', min: 1, max: 12, seconds: 20, ...over }, settings: { timeoutSeconds: 5 } }, (e) => events.push(e));

after(async () => assert.deepEqual(await readdir(path.join(os.tmpdir(), 'hiyu')).catch(() => []), [], 'work folders are cleaned up'));

test('sizes start small and cover the whole range', () => {
  assert.deepEqual(huntSizes(1, 4), [1, 2, 3, 4]);
  assert.deepEqual(huntSizes(7, 7), [7]);
  const s = huntSizes(1, 100000);
  assert.ok(s.length <= 50 && s[0] === 1 && s.at(-1) === 100000 && s.every((n, i) => !i || n > s[i - 1]));
});

test('a breaking input is found, is small, and can be made again', js, async () => {
  const events = [];
  const r = await hunt(RIGHT, WRONG, {}, events);
  assert.equal(r.found.kind, 'mismatch');
  assert.ok(r.found.n <= 3, `n = ${r.found.n}`);
  assert.equal(expandTemplate(r.found.template, r.found.n, r.found.seed), r.found.stdin);
  assert.ok(r.found.stdin.trim().split(/\s+/).slice(1).every((x) => Number(x) < 0), r.found.stdin);
  assert.equal(r.found.sides[1].stdout.trim(), '0');
  assert.ok(Number(r.found.sides[0].stdout) < 0);
  assert.ok(events.some((e) => e.stage === 'hunt'));
});

test('a crash counts as a finding and names the program', js, async () => {
  const r = await hunt(RIGHT, `${read} if(v.length===5) throw new Error('five'); let best=-Infinity,run=-Infinity; for(const x of v){run=Math.max(x,run+x);best=Math.max(best,run)} console.log(best)`);
  assert.equal(r.found.kind, 'crash');
  assert.equal(r.found.n, 5);
  assert.equal(r.found.sides[0].problem, null);
  assert.match(r.found.sides[1].problem, /exited with code 1/);
  assert.match(r.found.sides[1].stderr, /five/);
  assert.ok(!r.found.sides[1].stderr.includes(os.tmpdir()), 'no private paths');
});

test('equal programs survive, and a fixed template is not repeated', js, async () => {
  const r = await hunt(RIGHT, RIGHT, { seconds: 2 });
  assert.equal(r.found, null);
  assert.ok(r.tried > 3 && r.seconds < 6, `${r.tried} in ${r.seconds} s`);
  const fixed = await hunt('console.log(1)', 'console.log(1)', { template: '{{n}}\n', min: 1, max: 4 });
  assert.deepEqual([fixed.tried, fixed.largest, fixed.random], [4, 4, false]);
});

test('random output is not blamed on the input', js, async () => {
  const r = await hunt(RIGHT, `${RIGHT}; if(Math.random()<0.15) console.log('x')`, { seconds: 4 });
  if (r.found) assert.equal(r.found.kind, 'mismatch'); // unlikely, but it can happen twice in a row
  else assert.ok(r.unsteady > 0);
});

test('bad requests are explained', js, async () => {
  const setup = (match) => (e) => e.kind === 'setup' && match.test(e.message);
  await assert.rejects(hunt(RIGHT, WRONG, { min: 5, max: 2 }), setup(/smallest first/));
  await assert.rejects(hunt(RIGHT, WRONG, { template: '{{nope n}}' }), setup(/Unknown generator/));
  await assert.rejects(runRank({ variants: [side('javascript', '1')] }, () => {}), setup(/at least two/));
});

test('builds are ranked against the first one', cpp, async () => {
  const code = '#include <iostream>\nint main(){ unsigned long long n,s=0; std::cin>>n; for(unsigned long long i=0;i<n;i++) s=s*31+(i^(s>>7)); std::cout<<s; }';
  const events = [];
  const r = await runRank({ which: 'b', variants: ['-O0', '-O2'].map((mode) => side('cpp', code, { mode })), cases: [{ stdin: '40000000' }], settings: { effort: 'quick' } }, (e) => events.push(e));
  assert.deepEqual(r.rows.map((x) => x.status), ['ok', 'ok']);
  assert.equal(r.baseline, 0);
  assert.equal(r.rows[1].speed.verdict, 'faster');
  assert.equal(r.rows[0].times.length, r.rounds);
  assert.ok(r.rounds >= 3 && r.rows[1].artifactBytes > 0 && r.rows[1].peakBytes > 0);
  assert.ok(events.some((e) => e.stage === 'measure'));
});

test('builds that break or disagree are set aside', cpp, async () => {
  const code = '#include <iostream>\nint main(){\n#ifdef BAD\n#error no\n#endif\n#ifdef OTHER\nstd::cout<<2;\n#else\nstd::cout<<1;\n#endif\n#ifdef CRASH\nreturn 3;\n#endif\n}';
  const r = await runRank({ variants: ['', '-DBAD', '-DOTHER', '-DCRASH', '-O3'].map((flags) => side('cpp', code, { flags })), settings: { effort: 'quick' } }, () => {});
  assert.deepEqual(r.rows.map((x) => x.status), ['ok', 'compile', 'differs', 'crash', 'ok']);
  assert.match(r.rows[1].log, /#error/);
  assert.equal(r.rows[2].medianMs, null);
  assert.ok(r.rows[4].speed.value > 0);
});

test('expected answers catch programs that agree on something wrong', js, async () => {
  const p = side('javascript', 'console.log(41)');
  const q = side('javascript', 'console.log(42)');
  const wrong = (sides) => (e) => e.kind === 'wrong' && String(e.detail.wrong) === sides && e.detail.diff.line === 1;
  await assert.rejects(compare(p, p, { cases: [{ stdin: '', expected: '42\n' }] }), wrong('a,b'));
  await assert.rejects(compare(q, p, { cases: [{ stdin: '', expected: '42' }] }), wrong('b'));
  const { result } = await compare(q, q, { cases: [{ stdin: '', expected: '42' }, { stdin: '', expected: ' ' }] });
  assert.equal(result.expected, 1);
});

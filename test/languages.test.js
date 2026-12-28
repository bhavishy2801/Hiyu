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

test('every offered C++ standard builds and runs', cpp, async () => {
  const { getToolchains } = await import('../engine/toolchains.js');
  const { runSingle } = await import('../engine/session.js');
  const t = (await getToolchains()).find((l) => l.id === 'cpp').toolchains[0];
  // A few at a time: this checks that they work, not how fast they are.
  const queue = [...t.standards];
  const worker = async () => {
   for (let s; (s = queue.shift()); ) {
    const r = await runSingle({ which: 'a', side: side('cpp', '#include <cstdio>\nint main(){ std::printf("%ld", (long)__cplusplus); }', { standard: s.value }) });
    assert.equal(r.problem, null);
    assert.match(r.stdout, /^\d{6}$/);
   }
  };
  await Promise.all([worker(), worker(), worker()]);
});

test('measuring adds no processes of its own', cpp, async () => {
  const { runTest } = await import('../engine/session.js');
  const s = side('cpp', 'int main(){}');
  const r = await runTest({ a: s, b: s, cases: [], settings: { effort: 'quick' } }, () => {});
  const cpu = r.metrics.find((m) => m.key === 'cpu');
  // Falling back to the 15.6 ms clock is the sign that a console host slipped into the job.
  assert.ok(cpu.a % 15.625 !== 0, `CPU time ${cpu.a} is a whole number of clock ticks`);
});

test('colour settings do not leak into the output', { skip: !has('javascript') }, async () => {
  const { runSingle } = await import('../engine/session.js');
  process.env.FORCE_COLOR = '1';
  const r = await runSingle({ which: 'a', side: side('javascript', 'console.log(42)') });
  delete process.env.FORCE_COLOR;
  assert.equal(r.stdout, '42\n');
});

test('std::print links in C++23', cpp, async () => {
  const { runSingle } = await import('../engine/session.js');
  const r = await runSingle({ which: 'a', side: side('cpp', '#include <print>\nint main(){ std::println("{}", 42); }', { standard: 'c++23' }) });
  assert.equal(r.stdout.trim(), '42');
});

for (const [id, code] of [
  ['c', '#include <stdio.h>\nint main(void){ int n; scanf("%d",&n); printf("%d\\n",n*2); return 0; }'],
  ['python', 'print(int(input())*2)'],
  ['javascript', "const n=Number(require('fs').readFileSync(0,'utf8')); console.log(n*2)"],
  ['typescript', "import { readFileSync } from 'node:fs'; const n: number = Number(readFileSync(0,'utf8')); console.log(n*2)"],
  ['java', 'import java.util.*; class P { public static void main(String[] a){ System.out.println(new Scanner(System.in).nextInt()*2); } }'],
  ['csharp', 'Console.WriteLine(int.Parse(Console.ReadLine()!)*2);'],
  ['go', 'package main\nimport "fmt"\nfunc main(){ var n int; fmt.Scan(&n); fmt.Println(n*2) }'],
  ['rust', 'fn main(){ let mut s=String::new(); std::io::stdin().read_line(&mut s).unwrap(); println!("{}", s.trim().parse::<i32>().unwrap()*2); }'],
  ['ruby', 'puts gets.to_i*2'],
  ['php', '<?php echo intval(fgets(STDIN))*2;'],
  ['lua', 'print(math.floor(io.read("n")*2))'],
]) {
  test(`${id} runs in every mode`, { skip: !has(id) && 'not installed' }, async () => {
    const { runSingle } = await import('../engine/session.js');
    const { getToolchains } = await import('../engine/toolchains.js');
    for (const t of (await getToolchains()).find((l) => l.id === id).toolchains) {
      for (const m of t.modes) {
        const r = await runSingle({ which: 'a', stdin: '21\n', side: side(id, code, { toolchain: t.id, standard: t.defaultStandard, mode: m.value }) });
        assert.equal(r.problem, null, `${t.name} ${m.label}: ${r.stderr}`);
        assert.equal(r.stdout.trim(), '42', `${t.name} ${m.label}`);
      }
    }
  });
}

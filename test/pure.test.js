import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareOutputs } from '../engine/compare.js';
import { expandTemplate } from '../engine/inputs.js';
import { javaEntry } from '../engine/languages.js';
import { codeMetrics } from '../engine/metrics.js';
import { crossover, growthName, model } from '../engine/predict.js';
import { parseDiagnostics, splitFlags } from '../engine/session.js';
import { growth, median, quantile, speedup } from '../engine/stats.js';

const same = (a, b, o) => compareOutputs(a, b, o).equal;

test('comparison modes', () => {
  assert.ok(same('1 2 \r\n3\r\n\r\n', '1 2\n3'));
  assert.ok(!same('1  2', '1 2'));
  assert.ok(!same('1\n2', '1'));
  assert.ok(same('1 2\n3', '1\n2 3', { mode: 'tokens' }));
  assert.ok(!same('1 2', '12', { mode: 'tokens' }));
  assert.ok(same('0.3333333 x', '0.3333334 x', { mode: 'float', tolerance: 1e-6 }));
  assert.ok(!same('0.33', '0.34', { mode: 'float', tolerance: 1e-6 }));
  assert.ok(!same('nan', '1', { mode: 'float', tolerance: 1 }));
  assert.ok(same('b\na', 'a\nb', { mode: 'unordered' }));
  assert.ok(!same('a\na\nb', 'a\nb\nb', { mode: 'unordered' }));
  assert.ok(!same('1\r\n', '1\n', { mode: 'exact' }));
});

test('the first difference is located', () => {
  const { diff } = compareOutputs('a\nbcd\ne', 'a\nbXd\ne');
  assert.deepEqual([diff.line, diff.column, diff.mark], [2, 2, 1]);
  const long = compareOutputs('x'.repeat(1000) + 'a', 'x'.repeat(1000) + 'b').diff;
  const row = long.rows.find((r) => r.differs);
  assert.equal(long.column, 1001);
  assert.equal(row.a[long.mark], 'a');
  assert.equal(row.b[long.mark], 'b');
});

test('templates expand deterministically and reject nonsense', () => {
  assert.equal(expandTemplate('{{n}} {{n*2}} {{n/2}}', 10), '10 20 5');
  const ints = expandTemplate('{{ints n -5 5}}', 1000);
  assert.equal(ints, expandTemplate('{{ints n -5 5}}', 1000));
  assert.ok(ints.split(' ').length === 1000 && ints.split(' ').every((x) => x >= -5 && x <= 5));
  assert.deepEqual(expandTemplate('{{perm n}}', 50).split(' ').map(Number).sort((a, b) => a - b), Array.from({ length: 50 }, (_, i) => i + 1));
  assert.match(expandTemplate('{{string n ab}}', 20), /^[ab]{20}$/);
  assert.equal(expandTemplate('{{grid 2 n 7 7}}', 3), '7 7 7\n7 7 7');
  assert.throws(() => expandTemplate('{{bogus n}}', 1), /Unknown generator/);
  assert.throws(() => expandTemplate('{{ints}}', 1), /missing its size/);
  assert.throws(() => expandTemplate('{{ints n 9 1}}', 1), /empty/);
  assert.throws(() => expandTemplate('{{ints n*n*n}}', 1), /not a number/);
  assert.throws(() => expandTemplate('{{constructor n}}', 1), /Unknown generator/);
});

test('statistics', () => {
  assert.equal(median([3, 1, 2, 4]), 2.5);
  assert.equal(quantile([1, 2, 3], 1), 3);
  const fast = speedup([100, 101, 99, 100, 102], [50, 51, 49, 50, 50]);
  assert.ok(fast.verdict === 'faster' && fast.low <= 2 && fast.high >= 2);
  assert.equal(speedup([50, 51, 49, 50], [100, 101, 99, 100]).verdict, 'slower');
  assert.equal(speedup([100, 90, 110, 100, 95], [101, 111, 89, 99, 100]).verdict, 'same');
  const net = speedup([110, 110, 110], [60, 60, 60], { a: [10, 10], b: [10, 10], perRound: 1 });
  assert.equal(net.value, 2);
  const g = growth([1, 2, 4, 8].map((n) => ({ n, ms: 3 * n * n })));
  assert.ok(Math.abs(g.exponent - 2) < 1e-9 && g.r2 > 0.999);
  assert.equal(growth([{ n: 1, ms: 1 }, { n: 2, ms: 2 }]), null);
});

test('source metrics', () => {
  const cpp = `// for for
int main(){ /* while */ int x = 1'000; char c='\\''; const char*s="for(;;){";
 for(int i=0;i<3;i++) for(int j=0;j<3;j++){ while(x-- && c) { } }
 do { x++; } while(x<0);
}`;
  const m = codeMetrics(cpp, 'cpp');
  assert.equal(m.loopDepth, 3);
  assert.equal(m.lines, 4);
  const py = 'def f():\n    for i in range(3):\n        x = [j for j in range(i)]\n    for k in x:\n        pass\n"""\nfor\n"""\n';
  assert.equal(codeMetrics(py, 'python').loopDepth, 2);
  assert.equal(codeMetrics('for i in r:\n  pass\nfor i in r:\n  pass\n', 'python').loopDepth, 1);
  assert.equal(codeMetrics("impl A for B { fn f<'a>(x:&'a str) { loop { } } }", 'rust').loopDepth, 1);
  assert.equal(codeMetrics('int main(){for(;;){} for(;;){} }', 'c').loopDepth, 1);
});

test('java entry point', () => {
  assert.deepEqual(javaEntry('class A { void f(){} }\nclass B { public static void main(String[] a){} }'), { file: 'B.java', main: 'B' });
  assert.deepEqual(javaEntry('package x.y;\npublic final class Q { static class N {} public static void main(String[] a){} }'), { file: 'Q.java', main: 'x.y.Q' });
});

test('flags and diagnostics', () => {
  assert.deepEqual(splitFlags(' -O3  -DX="a b" \'-I c\' '), ['-O3', '-DX=a b', '-I c']);
  assert.deepEqual(splitFlags(''), []);
  assert.deepEqual(parseDiagnostics("main.cpp:3:5: error: oops\nmain.cpp:3:5: note: x"), [{ line: 3, column: 5, severity: 'error', message: 'oops' }]);
  assert.equal(parseDiagnostics('Traceback\n  File "C:\\\\x\\\\main.py", line 7, in f\nValueError: no')[0].line, 7);
  assert.equal(parseDiagnostics('error[E0425]: cannot find\n --> main.rs:2:9')[0].message, 'cannot find');
  assert.equal(parseDiagnostics('main.cs(4,2): error CS1002: ; expected [x.csproj]')[0].message, 'CS1002: ; expected');
});

test('seeds change the values but not the shape, and seed 0 is the default', () => {
  const t = '{{n}} {{ints n 1 1000}}';
  assert.equal(expandTemplate(t, 50), expandTemplate(t, 50, 0));
  assert.notEqual(expandTemplate(t, 50, 1), expandTemplate(t, 50, 2));
  assert.equal(expandTemplate(t, 50, 7), expandTemplate(t, 50, 7));
});

test('predictions follow the fit and find where the lead changes', () => {
  const startup = { a: 1, b: 5 };
  // a: 1 + n²/10000, b: 5 + n/100
  const points = [100, 200, 400, 800].map((n) => ({ n, a: 1 + n ** 2 / 1e4, b: 5 + n / 100 }));
  const scaling = { points, a: { exponent: 2 }, b: { exponent: 1 } };
  assert.ok(Math.abs(model(scaling, startup, 'a')(10_000) - 10_001) < 1);
  assert.ok(Math.abs(model(scaling, startup, 'b')(10_000) - 105) < 0.1);
  const c = crossover(scaling, startup);
  assert.equal(c.fasterAbove, 'b');
  assert.ok(Math.abs(c.n - 256) <= 2, String(c.n)); // n² / 10000 = 4 + n / 100
  assert.equal(crossover({ ...scaling, b: null }, startup), null);
  assert.equal(model({ ...scaling, a: null }, startup, 'a'), null);
  assert.deepEqual([0.05, 1.05, 1.5, 2.02, 3].map(growthName), ['nearly constant', 'like n or n log n', 'between n and n²', 'like n²', 'like n³']);
});

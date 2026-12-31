// Share links, exercised with the web app's own code after a small bundle step.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

globalThis.location = { origin: 'https://example.test' };
const built = await build({
  configFile: false, logLevel: 'silent',
  build: { write: false, minify: false, target: 'esnext', lib: { entry: fileURLToPath(new URL('../web/src/share.ts', import.meta.url)), formats: ['es'] } },
});
const { makeFile, makeLink, readFile, readLink, isShareLink } = await import(`data:text/javascript;base64,${Buffer.from([built].flat()[0].output[0].code).toString('base64')}`);

const side = (language, code, over = {}) => ({ language, drafts: { [language]: { toolchain: 'gcc-13.2.0', standard: 'c++20', mode: '-O3', flags: '-Wall', code, ...over }, lua: { code: 'private draft' } } });
const { expandTemplate } = await import('../engine/inputs.js');
const work = {
  a: side('cpp', 'int main(){ /* größer × 結果 */ }'), b: side('python', 'print(1)'),
  cases: [{ id: 'x', name: 'One', stdin: '1\n', expected: '2' }, { id: 'z', name: 'Sorted', stdin: expandTemplate('{{ints n 1 1000000}}', 20000, 0, 'sorted'), gen: { template: '{{ints n 1 1000000}}', n: 20000, seed: 0, shape: 'sorted' } }, { id: 'y', name: 'Many', stdin: expandTemplate('{{ints n 1 1000000}}', 20000, 5), gen: { template: '{{ints n 1 1000000}}', n: 20000, seed: 5 } }],
  scaling: { enabled: true, template: '{{n}}', sizes: '1, 2' }, hunt: { template: '{{n}}', min: 2, max: 9, seconds: 10 }, probe: { template: '{{n}} x', n: 77, seconds: 2 },
  settings: { effort: 'quick', timeoutSeconds: 7, memoryMB: 512, compare: 'float', tolerance: 0.001 },
};
const encode = async (v) => `#share=${Buffer.from(await new Response(new Blob([typeof v === 'string' ? v : JSON.stringify(v)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()).toString('base64url')}`;

test('a comparison survives the trip, and generated inputs stay small', async () => {
  const link = await makeLink(work);
  assert.ok(isShareLink(link) && link.length < 1500, String(link.length));
  const back = await readLink(link);
  assert.deepEqual(back.a.drafts, { cpp: work.a.drafts.cpp }, 'other drafts are not included');
  assert.equal(back.b.drafts.python.code, 'print(1)');
  assert.deepEqual(back.probe, work.probe);
  assert.deepEqual(back.cases.map(({ id, ...c }) => c), work.cases.map(({ id, ...c }) => c));
  for (const k of ['scaling', 'hunt', 'settings']) assert.deepEqual(back[k], work[k]);
});

test('an edited input is sent as it is, not as its old recipe', async () => {
  const back = await readLink(await makeLink({ ...work, cases: [{ ...work.cases[1], stdin: 'edited' }] }));
  assert.deepEqual([back.cases[0].stdin, back.cases[0].gen], ['edited', undefined]);
});

test('folders of this computer never end up in a link', async () => {
  for (const toolchain of ['python:C:\\Users\\somebody\\python.exe', 'cpp:/home/somebody/bin/g++']) {
    const back = await readLink(await makeLink({ ...work, a: side('cpp', 'x', { toolchain }) }));
    assert.equal(back.a.drafts.cpp.toolchain, '');
    assert.equal(back.a.drafts.cpp.mode, '-O3');
  }
});

const NUMBERS = '{{n}}\n{{ints n 1 1000000}}\n';
const only = (c) => ({ ...work, cases: [{ id: 'x', name: 'x', ...c }] });

test('20,000 numbers of one\'s own fit in a link', async () => {
  for (const stdin of [expandTemplate(NUMBERS, 20000, 77), `${expandTemplate(NUMBERS, 20000, 0)} `, expandTemplate(NUMBERS, 20000, 5).trimEnd()]) {
    const back = await readLink(await makeLink(only({ stdin })));
    assert.equal(back.cases[0].stdin, stdin);
    assert.equal(back.cases[0].gen, undefined);
  }
});

test('a lost recipe is found again, but only for an exact match', async () => {
  const stdin = expandTemplate('{{n}} 100000\n{{ints n 1 100000}}\n', 20000); // the first example, as older versions saved it
  const link = await makeLink(only({ stdin }));
  assert.ok(link.length < 1500, String(link.length));
  assert.equal((await readLink(link)).cases[0].stdin, stdin);
  const own = expandTemplate(NUMBERS, 5000);
  assert.ok((await makeLink({ ...only({ stdin: own }), probe: { ...work.probe, template: NUMBERS } })).length < 1500);
});

test('a file carries what no link can', async () => {
  const big = only({ stdin: expandTemplate(NUMBERS, 900000, 9) });
  await assert.rejects(makeLink(big), /Save the comparison/);
  assert.equal((await readFile(makeFile(big))).cases[0].stdin, big.cases[0].stdin);
  await assert.rejects(makeLink(only({ stdin: expandTemplate(NUMBERS, 2000000, 9) })), /Save the comparison/);
  const path = makeFile({ ...work, a: side('cpp', 'x', { toolchain: 'cpp:/home/somebody/bin/g++' }) });
  assert.ok(!(await path.text()).includes('somebody'));
  for (const text of ['nonsense', '{}', 'null', '[1]']) await assert.rejects(readFile(new Blob([text])), /not a Hiyu comparison file/);
});

test('damaged and hostile links are refused or cleaned', async () => {
  const bad = /damaged or incomplete/;
  await assert.rejects(readLink('#share=%%%'), bad);
  await assert.rejects(readLink('#share='), bad);
  await assert.rejects(readLink((await makeLink(work)).slice(0, -40)), bad);
  await assert.rejects(readLink(await encode({ v: 2 })), bad);
  await assert.rejects(readLink(await encode({ v: 1, a: { language: '__proto__', code: '' }, b: {}, cases: [] })), bad);
  await assert.rejects(readLink(await encode(' '.repeat(20 << 20))), bad, 'does not unfold without limit');
  const ok = { language: 'c', code: 'x' };
  const w = await readLink(await encode({ v: 1, a: ok, b: ok, cases: [{ gen: { template: '{{n}}', n: 1e12 } }], settings: { effort: 'constructor', memoryMB: -1, compare: {} } }));
  assert.equal(w.cases[0].stdin, '0');
  assert.deepEqual([w.settings.effort, w.settings.memoryMB, w.settings.compare], ['standard', 2048, 'lines']);
});

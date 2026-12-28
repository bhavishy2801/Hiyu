// The cloud client and catalogue, without the network. test/cloud.mjs tries the real service.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { catalog } from '../engine/cloud/catalog.js';
import { cloudLanguages, runInCloud } from '../engine/cloud/client.js';
import { LANGUAGES } from '../engine/languages.js';
import { scalaEntry } from '../engine/more-languages.js';
import { STARTERS } from '../web/src/starters.js';

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));

const std = (...flags) => [{ name: 'std-cxx', options: flags.map((f) => ({ 'display-flags': `-std=${f}` })) }];

test('the catalogue names versions and standards', () => {
  const list = catalog([
    { name: 'gcc-9.3.0', language: 'C++', switches: std('c++98', 'c++1z', 'c++2a', 'gnu++2a') },
    { name: 'gcc-13.2.0', language: 'C++', switches: std('c++2a', 'c++2b') },
    { name: 'gcc-head', language: 'C++', switches: std('c++2b') },
    { name: 'clang-17.0.1', language: 'C++', switches: std('c++2b') },
    { name: 'cpython-3.9.25', language: 'Python', switches: [] },
    { name: 'cpython-3.15.2', language: 'Python', switches: [] },
    { name: 'pypy-3.11-v8.0.1', language: 'Python', switches: [] },
    { name: 'something-1', language: 'Brainfuck', switches: [] },
  ]);
  const of = (id) => list.find((l) => l.id === id).toolchains;
  assert.deepEqual(of('cpp').map((t) => t.name), ['GCC 13.2.0', 'GCC 9.3.0', 'GCC trunk', 'Clang 17.0.1']);
  assert.deepEqual(of('cpp')[1].standards.map((s) => s.label), ['C++20', 'C++17', 'C++98', 'GNU++20']);
  assert.equal(of('cpp')[1].defaultStandard, 'c++2a');
  assert.deepEqual(of('cpp')[3].standards.map((s) => s.label), ['C++26', 'C++23']);
  assert.deepEqual(of('python').map((t) => t.name), ['Python 3.15.2', 'Python 3.9.25', 'PyPy 3.11 (8.0.1)']);
  assert.deepEqual(of('rust'), []);
});

test('every catalogue language has an engine and a starter', () => {
  for (const l of catalog([])) {
    assert.ok(LANGUAGES.some((x) => x.id === l.id && x.ext === l.ext), l.id);
    assert.ok(STARTERS[l.id], l.id);
  }
});

/** Answers like the service: one JSON message per line, cut at awkward places. */
function serve(events, { cut = 7 } = {}) {
  const out = events.map((e) => `${JSON.stringify(e)}\n`).join('');
  const half = Math.floor(out.length / 2);
  const text = [['Control', 'Start'], ['StdOut', out.slice(0, half)], ['StdErr', 'noise'], ['StdOut', out.slice(half)], ['Control', 'Finish']]
    .map(([type, data]) => `${JSON.stringify({ type, data })}\n`).join('');
  const bytes = new TextEncoder().encode(text);
  globalThis.fetch = async (_url, options) => {
    serve.body = JSON.parse(options.body);
    return new Response(new ReadableStream({
      start(c) {
        for (let i = 0; i < bytes.length; i += cut) c.enqueue(bytes.slice(i, i + cut));
        c.close();
      },
    }));
  };
}
const run = async (signal) => {
  const seen = [];
  await runInCloud({ kind: 'test' }, { 'a.js': '1' }, (e) => seen.push(e), signal);
  return seen;
};

test('events survive any chunking, including non-ASCII text', async () => {
  const events = [{ type: 'stage', stage: 'build' }, { type: 'sample', a: 1, b: 2 }, { type: 'result', result: { text: 'größer “×” 結果' } }];
  serve(events);
  assert.deepEqual(await run(), [{ type: 'stage', stage: 'queue' }, ...events]);
  assert.equal(serve.body.save, false);
});

test('packed events are opened', async () => {
  const event = { type: 'result', result: { text: '×'.repeat(5000) } };
  serve([{ type: 'alive' }, { type: 'packed', data: gzipSync(JSON.stringify(event)).toString('base64') }]);
  assert.deepEqual((await run()).at(-1), event);
});

test('a slow start is tried once more, a slow measurement is not', async () => {
  const quiet = console.error;
  console.error = () => {};
  const good = [{ type: 'result', result: {} }];
  const slow = { type: 'failure', kind: 'compile', message: '', detail: { slow: true } };
  const answers = async (...rounds) => {
    let calls = 0;
    serve([]);
    const next = () => (serve(rounds[Math.min(calls++, rounds.length - 1)]), globalThis.fetch);
    const step = async (...a) => {
      const f = next();
      globalThis.fetch = step;
      return f(...a);
    };
    globalThis.fetch = step;
    const seen = await run().catch((e) => e.message);
    return { calls, seen };
  };
  let r = await answers([{ type: 'stage', stage: 'build' }], good);
  assert.equal(r.calls, 2);
  assert.deepEqual(r.seen.at(-1), good[0]);
  assert.ok(r.seen.some((e) => e.retry));
  r = await answers([slow], [slow]);
  assert.equal(r.calls, 2);
  assert.deepEqual(r.seen.at(-1), slow);
  r = await answers([{ type: 'sample', a: 1, b: 1 }], good);
  assert.equal(r.calls, 1);
  assert.match(r.seen, /ran out of time/);
  console.error = quiet;
});

test('trouble with the service is explained', async () => {
  const quiet = console.error;
  console.error = () => {};
  serve([{ type: 'stage', stage: 'build' }]);
  await assert.rejects(run(), /ran out of time/);
  console.error = quiet;
  globalThis.fetch = async () => new Response('', { status: 503 });
  await assert.rejects(run(), /not working right now \(status 503\)/);
  await assert.rejects(cloudLanguages(), /not working right now/);
  globalThis.fetch = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(run(), /cannot be reached/);
  await assert.rejects(run(AbortSignal.abort()), TypeError); // stopping is not reported as an outage
});

test('scala entry point', () => {
  assert.equal(scalaEntry('object Util {}\nobject Main { def main(args: Array[String]): Unit = {} }'), 'Main');
  assert.equal(scalaEntry('// object No extends App\nobject Go extends App { }'), 'Go');
  assert.equal(scalaEntry('@main def solve(): Unit = println(1)'), 'solve');
});

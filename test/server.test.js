import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { has, side } from './helpers.js';

const { createServer } = await import('../server/index.js');
const server = createServer();
let port;
before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => ((port = server.address().port), r()))));
after(() => {
  server.closeAllConnections();
  server.close();
});

const call = (path, body, headers = {}) =>
  fetch(`http://127.0.0.1:${port}${path}`, body === undefined ? { headers } : { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

const raw = (headers, path = '/api/environment') =>
  new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path, headers }, (r) => (r.resume(), resolve(r.statusCode))).on('error', reject));

test('other websites are kept out', async () => {
  assert.equal(await raw({ host: 'evil.example' }), 403);
  assert.equal(await raw({ origin: 'https://evil.example' }), 403);
  assert.equal(await raw({ origin: `http://127.0.0.1:${port}` }), 200);
  assert.equal((await call('/api/run', {}, { 'content-type': 'text/plain' })).status, 403);
  assert.notEqual(await raw({}, '/..%2f..%2fpackage.json'), 200);
});

test('the home page and the app are separate pages', { skip: !existsSync(new URL('../web/dist/app/index.html', import.meta.url)) }, async () => {
  assert.match(await (await call('/')).text(), /Find out which/);
  assert.match(await (await call('/app/')).text(), /id="root"/);
  const r = await fetch(`http://127.0.0.1:${port}/app?example=pairs`, { redirect: 'manual' });
  assert.equal(r.status, 308);
  assert.equal(r.headers.get('location'), '/app/?example=pairs');
  assert.equal((await call('/shots/midnight.webp')).headers.get('content-type'), 'image/webp');
  assert.equal((await call('/nothing')).status, 404);
});

test('bad requests get clear answers', async () => {
  assert.equal((await call('/api/nope')).status, 404);
  const r = await call('/api/config', { paths: ['relative'] });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /full path/);
  const f = await (await call('/api/run', { id: 'x', side: { language: 'cobol', code: 'x' } })).json();
  assert.equal(f.kind, 'setup');
});

test('a test streams its progress; only one runs at a time; disconnecting stops it', { skip: !has('javascript') }, async () => {
  const js = side('javascript', 'console.log(1)');
  const loop = side('javascript', 'for(;;);');
  const lines = (await (await call('/api/test', { id: '1', a: js, b: js, cases: [], settings: { effort: 'quick' } })).text()).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.at(-1).type, 'result');
  assert.ok(lines.some((l) => l.type === 'sample'));

  const running = { id: '2', a: loop, b: js, cases: [], settings: { timeoutSeconds: 100 } };
  const first = await call('/api/test', running);
  assert.equal((await call('/api/test', running)).status, 409);
  assert.equal((await (await call('/api/cancel', { id: '2' })).json()).cancelled, true);
  assert.equal(JSON.parse((await first.text()).trim().split('\n').at(-1)).type, 'cancelled');

  const c = new AbortController();
  const again = await fetch(`http://127.0.0.1:${port}/api/test`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...running, id: '3' }), signal: c.signal });
  const reader = again.body.getReader();
  await reader.read();
  c.abort();
  let status;
  for (let i = 0; i < 50 && status !== 200; i++) {
    await new Promise((r) => setTimeout(r, 100));
    status = (await call('/api/run', { id: '4', side: js })).status;
  }
  assert.equal(status, 200, 'the server is free again after a disconnect');
});

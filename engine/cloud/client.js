// Sends a test to a cloud machine and streams back its events. Runs in the browser and in Node.
//
// The machine is a sandbox at wandbox.org that has every compiler installed side by side. The
// engine itself is sent along and runs there, so both programs are built and timed on the same
// machine, in turns. That is what makes the comparison fair.
import { catalog } from './catalog.js';

const SERVICE = 'https://wandbox.org/api';
/** Runs were seen to be cut off some time after this. */
const DEADLINE_MS = 78_000;

export class CloudError extends Error {}
class SlowStart extends CloudError {}

async function call(path, options) {
  let r;
  try {
    r = await fetch(SERVICE + path, options);
  } catch (e) {
    if (options?.signal?.aborted) throw e;
    throw new CloudError('The cloud service cannot be reached. Check your internet connection, then try again.');
  }
  if (r.ok) return r;
  if (r.status === 413) throw new CloudError('The code and inputs are too large for the cloud service.');
  if (r.status === 429) throw new CloudError('The cloud service is asking for a pause. Wait a minute, then try again.');
  throw new CloudError(`The cloud service is not working right now (status ${r.status}). Try again in a few minutes.`);
}

export const cloudLanguages = async () => catalog(await (await call('/list.json')).json());

async function pack(value) {
  const stream = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

async function unpack(data) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}

const BOOT = `const fs=require('fs'),path=require('path'),{pathToFileURL}=require('url');
const p=JSON.parse(require('zlib').gunzipSync(Buffer.from(fs.readFileSync('payload','utf8'),'base64')));
const root=fs.mkdtempSync('/tmp/engine-');
p.files['package.json']='{"type":"module"}';
for(const [n,t] of Object.entries(p.files)){const f=path.join(root,n);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,t)}
import(pathToFileURL(path.join(root,'engine/cloud/sandbox.js'))).then(m=>m.main(p.request)).then(()=>process.exit(0));`;

/**
 * @param {object} request  what runTest or runSingle takes, plus kind: 'test' | 'run'; every side
 *   carries its toolchain from the catalogue as spec
 * @param {Record<string,string>} files  the engine's source, by path
 */
export async function runInCloud(request, files, onEvent, signal) {
  onEvent({ type: 'stage', stage: 'queue' });
  // A language nobody used recently may load too slowly to finish. The files it loaded stay in the
  // machine's memory for a while, so a second try usually succeeds.
  let measured = false;
  let slow = false;
  const first = (event) => {
    if (event.type === 'sample') measured = true;
    if (event.type === 'failure' && event.detail?.slow && !measured) slow = true;
    else onEvent(event);
  };
  try {
    await attempt(request, files, first, signal);
  } catch (e) {
    if (!(e instanceof SlowStart) || measured) throw e;
    slow = true;
  }
  if (!slow) return;
  onEvent({ type: 'stage', stage: 'queue', retry: true });
  await attempt(request, files, onEvent, signal);
}

async function attempt(request, files, onEvent, signal) {
  const payload = await pack({ files, request: { ...request, cloud: { deadlineMs: DEADLINE_MS } } });
  const script = `UV_THREADPOOL_SIZE=32 exec "$(ls -d /opt/wandbox/nodejs-*/bin/node | sort -V | tail -1)" -e "$(cat boot)"`;
  const r = await call('/compile.ndjson', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ compiler: 'bash', code: script, codes: [{ file: 'payload', code: payload }, { file: 'boot', code: BOOT }], save: false }),
  });

  let buffer = '';
  let output = '';
  let errors = '';
  let finished = false;
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  while (!finished) {
    const { done, value } = await reader.read().catch((e) => {
      if (signal?.aborted) throw e;
      throw new CloudError('The connection to the cloud machine was lost. Check your internet connection, then try again.');
    });
    if (done) break;
    const lines = (buffer + value).split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const { type, data } = JSON.parse(line);
      if (type === 'StdErr') errors += data;
      if (type !== 'StdOut') continue;
      const events = (output + data).split('\n');
      output = events.pop();
      for (const text of events) {
        let event = JSON.parse(text);
        if (event.type === 'alive') continue;
        if (event.type === 'packed') event = await unpack(event.data);
        if (event.type !== 'stage' && event.type !== 'sample') finished = true;
        onEvent(event);
      }
    }
  }
  // The answer is complete; no need to wait while the machine shuts down.
  reader.cancel().catch(() => {});
  if (!finished) {
    console.error('Cloud run ended early:', errors);
    throw new SlowStart('The cloud machine ran out of time before the test finished. It is probably very busy. Try again in a moment, or use a smaller input or the Quick setting.');
  }
}

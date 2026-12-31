// Tries languages for real in the cloud. Usage: node test/cloud.mjs [language | language@version ...] [--all-versions]
// Not part of "npm test": it needs the internet and borrows a public service, so it goes gently.
import { readFileSync } from 'node:fs';
import { cloudLanguages, runInCloud } from '../engine/cloud/client.js';
import { STARTERS } from '../web/src/starters.js';

export const FILES = ['engine/blame.js', 'engine/compare.js', 'engine/inputs.js', 'engine/lab.js', 'engine/languages.js', 'engine/more-languages.js', 'engine/metrics.js', 'engine/probe.js', 'engine/runner.js', 'engine/session.js', 'engine/stats.js', 'engine/toolchains.js', 'engine/cloud/sandbox.js', 'engine/cloud/preload.js', 'native/runner.c'];
const files = Object.fromEntries(FILES.map((f) => [f, readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')]));
const every = process.argv.includes('--all-versions');
const wanted = process.argv.slice(2).filter((x) => !x.startsWith('--'));
const languages = (await cloudLanguages()).filter((l) => !wanted.length || wanted.some((w) => w.split('@')[0] === l.id));

const choose = (l) => {
  const versions = wanted.filter((w) => w.startsWith(`${l.id}@`)).map((w) => w.split('@')[1]);
  if (versions.length) return l.toolchains.filter((t) => versions.includes(t.version));
  return every ? l.toolchains : l.toolchains.slice(0, 1);
};
const jobs = languages.flatMap((l) => choose(l).map((t) => ({ language: l.id, toolchain: t.id, spec: t, standard: t.defaultStandard, mode: t.defaultMode, flags: '', code: STARTERS[l.id] })));

// One machine tries a batch of languages: a small driver stands in for the sandbox entry point.
files['engine/cloud/real.js'] = files['engine/cloud/sandbox.js'];
files['engine/cloud/sandbox.js'] = `
import { main as real } from './real.js';
import { gunzipSync } from 'node:zlib';
export async function main({ jobs }) {
  const write = process.stdout.write.bind(process.stdout);
  for (const side of jobs) {
    let out = '';
    process.stdout.write = (t) => (t.includes('"alive"') ? write(t) : (out = t), true);
    await real({ kind: 'run', which: 'a', side, stdin: '42\\n', settings: { timeoutSeconds: 20 }, cloud: { deadlineMs: 70000 } });
    process.stdout.write = write;
    let event = JSON.parse(out);
    if (event.type === 'packed') event = JSON.parse(gunzipSync(Buffer.from(event.data, 'base64')));
    write(JSON.stringify({ type: 'sample', id: side.toolchain, out: event }) + '\\n');
  }
  write('{"type":"result"}\\n');
}`;

const size = Number(process.env.BATCH) || 3;
const batches = Array.from({ length: Math.ceil(jobs.length / size) }, (_, i) => jobs.slice(i * size, i * size + size));
let failed = 0;
async function worker() {
  for (let batch; (batch = batches.shift()); ) {
    const left = new Map(batch.map((j) => [j.toolchain, j]));
    try {
      await runInCloud({ jobs: batch }, files, ({ type, id, out }) => {
        if (type !== 'sample') return;
        const { spec, language } = left.get(id);
        left.delete(id);
        const ok = out.type === 'output' && !out.problem && out.stdout.trim() === '42';
        if (!ok) failed++;
        console.log(`${ok ? 'ok  ' : 'FAIL'} ${language}: ${spec.name}${ok ? `  run ${out.wallMs.toFixed(1)} ms, build ${out.compileMs?.toFixed(0) ?? '-'} ms, ${(out.peakBytes / 1048576).toFixed(1)} MB` : `\n     ${JSON.stringify(out).slice(0, 900)}`}`);
      });
    } catch (e) {
      console.log(`     batch stopped: ${e.message}`);
    }
    // Those that got no turn in time go again on their own machine.
    for (const j of left.values()) {
      if (batch.length > 1) batches.push([j]);
      else console.log(`FAIL ${j.language}: ${j.spec.name}  no answer`), failed++;
    }
  }
}
// One machine at a time: they share a disk, and this is a borrowed service.
await worker();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);

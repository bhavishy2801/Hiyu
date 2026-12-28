import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Test files run in parallel; a private temp folder lets each check its own cleanup.
const temp = mkdtempSync(path.join(os.tmpdir(), 'hiyu-test-'));
process.env.TEMP = process.env.TMP = process.env.TMPDIR = temp;
process.on('exit', () => rmSync(temp, { recursive: true, force: true }));

const { getToolchains } = await import('../engine/toolchains.js');
const { runTest } = await import('../engine/session.js');

const languages = await getToolchains();
export const has = (id) => languages.find((l) => l.id === id).toolchains.length > 0;

/** A side using the newest installed toolchain with its defaults. */
export function side(language, code, over = {}) {
  const t = languages.find((l) => l.id === language).toolchains[0];
  return { language, toolchain: t.id, standard: t.defaultStandard, mode: t.defaultMode, flags: '', code, ...over };
}

export async function compare(a, b, rest = {}, signal) {
  const events = [];
  const result = await runTest({ a, b, cases: [], settings: { effort: 'quick' }, ...rest }, (e) => events.push(e), signal);
  return { result, events };
}

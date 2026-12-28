// Writes the language list the home page shows, from what the cloud offers now. Run: node scripts/languages.js
import { writeFileSync } from 'node:fs';
import { cloudLanguages } from '../engine/cloud/client.js';

/** Newest first; C++98 and C99 belong to the last century. */
const era = (label) => {
  const n = Number(/(\d+)(?:\.(\d+))?\D*$/.exec(label)?.slice(1, 3).map((x) => (x ?? '').padStart(2, '0')).join('') ?? 0);
  return /^C(\+\+)?(89|9\d)$/.test(label) ? n - 10000 : n;
};
const list = (await cloudLanguages()).map((l) => ({
  name: l.label,
  versions: l.toolchains.map((t) => t.name),
  standards: l.toolchains[0].standards.length > 1 ? [...new Set(l.toolchains.flatMap((t) => t.standards.map((s) => s.label)))].filter((s) => !s.startsWith('GNU')).sort((a, b) => era(b) - era(a)) : [],
}));
writeFileSync(new URL('../web/src/home/languages.json', import.meta.url), `[\n${list.map((l) => `  ${JSON.stringify(l)}`).join(',\n')}\n]\n`);
console.log(`${list.length} languages, ${list.reduce((n, l) => n + l.versions.length, 0)} versions`);

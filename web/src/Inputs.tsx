import { useRef, useState } from 'react';
import { expandTemplate } from '../../engine/inputs.js';
import { newId } from './store';
import type { Workspace } from './types';
import { Dialog, Icon, IconButton, Num } from './ui';

const GENERATORS: [string, string][] = [
  ['{{n}}', 'the size itself; n*2 and n/2 work too'],
  ['{{ints n 1 1000}}', 'n whole numbers from 1 to 1000, in a row'],
  ['{{lines n 1 1000}}', 'the same, one per line'],
  ['{{perm n}}', '1 to n, shuffled'],
  ['{{floats n 0 1}}', 'n decimals'],
  ['{{string n abc}}', 'n letters chosen from abc'],
  ['{{grid n n 0 9}}', 'n rows of n numbers'],
];

/** A text box for an input template, with the generators at hand. */
export function Template({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const insert = (text: string) => {
    const el = box.current!;
    const at = [el.selectionStart, el.selectionEnd];
    onChange(el.value.slice(0, at[0]) + text + el.value.slice(at[1]));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at[0] + text.length, at[0] + text.length);
    });
  };
  return (
    <>
      <label className="field grow"><span>{label}</span><textarea ref={box} spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} /></label>
      <div className="chips">{GENERATORS.map(([code, about]) => <button key={code} type="button" title={`Insert ${about}`} onClick={() => insert(code)}>{code}</button>)}</div>
    </>
  );
}

function Generate({ start, onFill, onClose }: { start: { template: string; n: number }; onFill: (gen: { template: string; n: number; seed: number }, stdin: string) => void; onClose: () => void }) {
  const [template, setTemplate] = useState(start.template);
  const [n, setN] = useState(start.n);
  const [error, setError] = useState('');
  return (
    <Dialog title="Generate an input" onClose={onClose}>
      <form className="generate" onSubmit={(e) => {
        e.preventDefault();
        const gen = { template, n, seed: Math.floor(Math.random() * 1e6) };
        try {
          onFill(gen, expandTemplate(template, n, gen.seed));
          onClose();
        } catch (x) {
          setError((x as Error).message);
        }
      }}>
        <Template label="Template" value={template} onChange={setTemplate} />
        <label className="field"><span>Size, n</span><Num value={n} min={0} max={1_000_000} onChange={setN} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="primary">Fill in</button>
      </form>
    </Dialog>
  );
}

export function Inputs({ workspace: w, selected, onSelect, onChange }: { workspace: Workspace; selected: number; onSelect: (i: number) => void; onChange: (p: Partial<Workspace>) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [generating, setGenerating] = useState(false);
  const current = w.cases[selected] ?? w.cases[0];
  const patch = (p: Partial<typeof current>) => onChange({ cases: w.cases.map((c) => (c.id === current.id ? { ...c, ...p } : c)) });
  const add = (name: string, stdin: string) => {
    onChange({ cases: [...w.cases, { id: newId(), name, stdin }] });
    onSelect(w.cases.length);
  };
  return (
    <div className="inputs">
      <section className="case-list" aria-label="Inputs">
        <ul>
          {w.cases.map((c, i) => (
            <li key={c.id} className={c.id === current.id ? 'on' : ''}>
              <button type="button" aria-current={c.id === current.id} onClick={() => onSelect(i)}>{c.name || `Input ${i + 1}`}</button>
              {w.cases.length > 1 && (
                <IconButton icon="close" label={`Remove ${c.name}`} onClick={() => {
                  onChange({ cases: w.cases.filter((x) => x.id !== c.id) });
                  onSelect(Math.max(0, i <= selected ? selected - 1 : selected));
                }} />
              )}
            </li>
          ))}
        </ul>
        <button type="button" className="text-button" disabled={w.cases.length >= 50} onClick={() => add(`Input ${w.cases.length + 1}`, '')}><Icon name="plus" size={14} />Add input</button>
      </section>
      <section className="case-text">
        <div className="field-row">
          <input className="case-name" aria-label="Name of this input" value={current.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })} />
          <button type="button" className="text-button" onClick={() => file.current?.click()}><Icon name="open" size={14} />Load</button>
          <button type="button" className="text-button" onClick={() => setGenerating(true)}><Icon name="replay" size={14} />Generate</button>
          <button type="button" className="text-button" aria-pressed={current.expected !== undefined} title="Also check both programs against an answer you know" onClick={() => patch({ expected: current.expected === undefined ? '' : undefined })}><Icon name="check" size={14} />Expected answer</button>
          <input ref={file} type="file" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) patch({ name: f.name, stdin: await f.text() });
          }} />
        </div>
        {generating && <Generate start={current.gen ?? { template: w.scaling.enabled ? w.scaling.template : w.hunt.template, n: 1000 }} onClose={() => setGenerating(false)} onFill={(gen, stdin) => patch({ gen, stdin })} />}
        <div className="case-boxes">
        <textarea aria-label="Text passed to both programs" placeholder="Both programs receive this text on standard input. Leave it empty if they read nothing." spellCheck={false} value={current.stdin} onChange={(e) => patch({ stdin: e.target.value })} />
        {current.expected !== undefined && <textarea aria-label="Expected answer" placeholder="The answer both programs should print for this input." spellCheck={false} value={current.expected} onChange={(e) => patch({ expected: e.target.value })} />}
        </div>
      </section>
      <section className="scaling">
        <label className="switch">
          <input type="checkbox" checked={w.scaling.enabled} onChange={(e) => onChange({ scaling: { ...w.scaling, enabled: e.target.checked } })} />
          <span>Also try growing inputs</span>
        </label>
        {w.scaling.enabled ? (
          <>
            <label className="field"><span>Sizes for n</span><input value={w.scaling.sizes} spellCheck={false} onChange={(e) => onChange({ scaling: { ...w.scaling, sizes: e.target.value } })} /></label>
            <Template label="Input for each size" value={w.scaling.template} onChange={(template) => onChange({ scaling: { ...w.scaling, template } })} />
          </>
        ) : (
          <p className="hint">Generates inputs of increasing size to show whether the candidate is a better algorithm or only faster at one size.</p>
        )}
      </section>
    </div>
  );
}

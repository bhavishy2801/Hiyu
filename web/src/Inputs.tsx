import { useRef } from 'react';
import { newId } from './store';
import type { Workspace } from './types';
import { Icon, IconButton } from './ui';

const GENERATORS: [string, string][] = [
  ['{{n}}', 'the size itself; n*2 and n/2 work too'],
  ['{{ints n 1 1000}}', 'n whole numbers from 1 to 1000, in a row'],
  ['{{lines n 1 1000}}', 'the same, one per line'],
  ['{{perm n}}', '1 to n, shuffled'],
  ['{{floats n 0 1}}', 'n decimals'],
  ['{{string n abc}}', 'n letters chosen from abc'],
  ['{{grid n n 0 9}}', 'n rows of n numbers'],
];

export function Inputs({ workspace: w, selected, onSelect, onChange }: { workspace: Workspace; selected: number; onSelect: (i: number) => void; onChange: (p: Partial<Workspace>) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const template = useRef<HTMLTextAreaElement>(null);
  const current = w.cases[selected] ?? w.cases[0];
  const patch = (p: Partial<typeof current>) => onChange({ cases: w.cases.map((c) => (c.id === current.id ? { ...c, ...p } : c)) });
  const add = (name: string, stdin: string) => {
    onChange({ cases: [...w.cases, { id: newId(), name, stdin }] });
    onSelect(w.cases.length);
  };
  const insert = (text: string) => {
    const el = template.current!;
    const at = [el.selectionStart, el.selectionEnd];
    onChange({ scaling: { ...w.scaling, template: el.value.slice(0, at[0]) + text + el.value.slice(at[1]) } });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at[0] + text.length, at[0] + text.length);
    });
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
          <button type="button" className="text-button" onClick={() => file.current?.click()}><Icon name="open" size={14} />Load from file</button>
          <input ref={file} type="file" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) patch({ name: f.name, stdin: await f.text() });
          }} />
        </div>
        <textarea aria-label="Text passed to both programs" placeholder="Both programs receive this text on standard input. Leave it empty if they read nothing." spellCheck={false} value={current.stdin} onChange={(e) => patch({ stdin: e.target.value })} />
      </section>
      <section className="scaling">
        <label className="switch">
          <input type="checkbox" checked={w.scaling.enabled} onChange={(e) => onChange({ scaling: { ...w.scaling, enabled: e.target.checked } })} />
          <span>Also try growing inputs</span>
        </label>
        {w.scaling.enabled ? (
          <>
            <label className="field"><span>Sizes for n</span><input value={w.scaling.sizes} spellCheck={false} onChange={(e) => onChange({ scaling: { ...w.scaling, sizes: e.target.value } })} /></label>
            <label className="field grow"><span>Input for each size</span><textarea ref={template} spellCheck={false} value={w.scaling.template} onChange={(e) => onChange({ scaling: { ...w.scaling, template: e.target.value } })} /></label>
            <div className="chips">{GENERATORS.map(([code, about]) => <button key={code} type="button" title={`Insert ${about}`} onClick={() => insert(code)}>{code}</button>)}</div>
          </>
        ) : (
          <p className="hint">Generates inputs of increasing size to show whether the candidate is a better algorithm or only faster at one size.</p>
        )}
      </section>
    </div>
  );
}

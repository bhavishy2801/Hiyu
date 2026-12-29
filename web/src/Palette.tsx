import { useEffect, useRef, useState } from 'react';
import { Dialog } from './ui';

export type Command = { group: string; name: string; keys?: string; run: () => void; disabled?: boolean };

/** Every action in one searchable list. */
export function Palette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = commands.filter((c) => !c.disabled && words.every((w) => `${c.group} ${c.name}`.toLowerCase().includes(w)));
  const current = Math.min(at, shown.length - 1);
  useEffect(() => {
    // Not returned: newer browsers answer with a promise, which React would take for a cleanup.
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [current, query]);
  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };
  return (
    <Dialog title="Commands" bare onClose={onClose}>
      <input
        className="palette-input" autoFocus role="combobox" aria-expanded="true" aria-controls="palette-list" aria-label="Search commands" aria-activedescendant={shown.length ? `command-${current}` : undefined}
        placeholder="What do you want to do?" value={query} spellCheck={false}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (step && shown.length) setAt((current + step + shown.length) % shown.length);
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) run(shown[current]);
          else return;
          e.preventDefault();
        }}
      />
      <ul id="palette-list" role="listbox" aria-label="Commands" className="palette-list" ref={list}>
        {shown.map((c, i) => (
          <li key={c.group + c.name} id={`command-${i}`} role="option" aria-selected={i === current} onPointerMove={() => setAt(i)} onClick={() => run(c)}>
            <span>{c.group}</span>{c.name}{c.keys && <kbd>{c.keys}</kbd>}
          </li>
        ))}
        {!shown.length && <li className="hint">Nothing matches “{query}”.</li>}
      </ul>
    </Dialog>
  );
}

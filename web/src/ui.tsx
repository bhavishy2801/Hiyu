import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const PATHS: Record<string, string> = {
  play: 'M5 3.5v9l7.5-4.5z',
  stop: 'M4.5 4.5h7v7h-7z',
  swap: 'M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13',
  open: 'M2.5 12.5v-9h4l1.5 2h5.5v7z',
  save: 'M8 2.5v7.5M5 7.5l3 3 3-3M3 13.5h10',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3',
  gear: 'M2.5 4.5h6M12 4.5h1.5M2.5 11.5h1.5M7.5 11.5h6M10.25 3v3M5.75 10v3',
  tools: 'M2.5 4.5l3 3-3 3M7.5 11.5h6',
  sun: 'M8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1',
  moon: 'M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z',
  cloud: 'M4.6 12.5h6.6a2.8 2.8 0 0 0 .5-5.55A4 4 0 0 0 4.1 7.6a2.5 2.5 0 0 0 .5 4.9',
  computer: 'M2.5 3.5h11v7h-11zM6 13h4',
  auto: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11M8 2.5v11',
  plus: 'M8 3.5v9M3.5 8h9',
  close: 'M4 4l8 8M12 4l-8 8',
  up: 'M4 10l4-4 4 4',
  down: 'M4 6l4 4 4-4',
  check: 'M3.5 8.5l3 3 6-7',
  warn: 'M8 2.5l6 11H2zM8 7v3M8 11.8v.1',
  info: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11M8 7.5v3.5M8 5v.1',
  palette: 'M8 2.5a5.5 5.5 0 1 0 0 11c1 0 1.3-.7 1-1.4-.5-1 .1-1.9 1.1-1.9h1.4c1.3 0 2-.9 2-2.3C13.5 4.8 11 2.5 8 2.5M5.2 8.300v.1M6.5 5.500v.1M9.6 5.500v.1',
  search: 'M7 2.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9M10.300 10.300l3.200 3.200',
  share: 'M8 10V2.500M5 5.200l3-3 3 3M3.500 8.500v5h9v-5',
  diff: 'M2.500 3h4.500v10H2.500zM9 3h4.500v10H9zM10.300 6.500h2M10.300 9h2M3.800 6.500h2',
  image: 'M2.500 3h11v10h-11zM2.800 11l3.200-3 2.500 2.300L10.500 8l3 3',
  replay: 'M3 8a5 5 0 1 0 1.7-3.7M3 2.5v3h3',
};

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const solid = name === 'play' || name === 'stop';
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill={solid ? 'currentColor' : 'none'} stroke={solid ? 'none' : 'currentColor'} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Two lanes: the long bar took longer. */
export function Logo() {
  return <svg className="logo" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect className="a" x="1" y="4.5" width="22" height="6.5" rx="1.8" /><rect className="b" x="1" y="13" width="9.5" height="6.5" rx="1.8" /></svg>;
}

export function IconButton({ icon, label, onClick, disabled }: { icon: string; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <Icon name={icon} />
    </button>
  );
}

export function Select({ label, value, options, onChange, children, disabled }: { label: string; value: string; options?: { value: string; label: string }[]; onChange: (v: string) => void; children?: ReactNode; disabled?: boolean }) {
  return (
    <select className="select" aria-label={label} title={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {options?.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
      {children}
    </select>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; title?: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} title={o.title} disabled={o.disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A button with a panel under it. Closes on Escape, outside clicks, or when the content asks. */
export function Menu({ label, icon, children, wide, compact }: { label: string; icon?: string; compact?: boolean; wide?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      root.current?.querySelector('button')?.focus();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div className="menu" ref={root}>
      <button type="button" className={compact ? 'icon-button' : 'text-button'} aria-expanded={open} aria-label={label} title={compact ? label : undefined} onClick={() => setOpen(!open)}>
        {icon && <Icon name={icon} />}
        {!compact && label}
        {!compact && <Icon name="down" size={12} />}
      </button>
      {open && <div className={wide ? 'menu-panel wide' : 'menu-panel'}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

export function Dialog({ title, onClose, wide, bare, children }: { title: string; onClose: () => void; wide?: boolean; bare?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className={wide ? 'wide' : bare ? 'bare' : undefined} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className="dialog-body">
        {!bare && <header>
          <h2>{title}</h2>
          <IconButton icon="close" label="Close" onClick={() => ref.current?.close()} />
        </header>}
        {children}
      </div>
    </dialog>
  );
}

/** Lets you type freely; the value is brought into range when you leave the field. */
export function Num({ value, min, max, lazy, onChange }: { value: number; min: number; max: number; lazy?: boolean; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const typed = text.trim() === '' ? NaN : Math.round(Number(text));
    const v = Math.min(max, Math.max(min, Number.isFinite(typed) ? typed : value));
    setText(String(v));
    if (v !== value) onChange(v);
  };
  return <input inputMode="numeric" value={text} onChange={(e) => {
    setText(e.target.value);
    const v = Number(e.target.value);
    if (!lazy && Number.isInteger(v) && v >= min && v <= max) onChange(v);
  }} onBlur={commit} />;
}

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current!;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function download(name: string, content: string | Blob, type = 'text/plain') {
  const url = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type }) : content);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

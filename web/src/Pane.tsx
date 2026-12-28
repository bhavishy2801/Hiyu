import { useEffect, useRef, useState } from 'react';
import { THEMES, type ThemeId } from './themes';
import monaco, { editorLanguage, paintEditor } from './monaco';
import { draftOf, emptyDraft, settle } from './store';
import type { Diagnostic, Draft, Environment, SideId, SideState } from './types';
import { download, Icon, IconButton, Select } from './ui';

export const SIDE_NAME = { a: 'Reference', b: 'Candidate' } as const;

function Editor({ side, language, code, diagnostics, theme, reveal, onChange }: { side: SideId; language: string; code: string; diagnostics: Diagnostic[]; theme: ThemeId; reveal: { line: number; column: number } | null; onChange: (v: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<ReturnType<typeof monaco.editor.create> | null>(null);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    const e = monaco.editor.create(host.current!, {
      value: code,
      language: editorLanguage(language),
      ariaLabel: `${SIDE_NAME[side]} code`,
      automaticLayout: true,
      fontFamily: "'JetBrains Mono Variable', Consolas, monospace",
      fontSize: 13,
      lineHeight: 20,
      fontLigatures: false,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 10, bottom: 10 },
      tabSize: 4,
      lineNumbersMinChars: 4,
      renderLineHighlight: 'line',
      stickyScroll: { enabled: false },
      smoothScrolling: true,
      fixedOverflowWidgets: true,
      dropIntoEditor: { enabled: false },
      wordBasedSuggestions: 'currentDocument',
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, alwaysConsumeMouseWheel: false },
    });
    editor.current = e;
    const sub = e.onDidChangeModelContent(() => change.current(e.getValue()));
    return () => {
      sub.dispose();
      e.getModel()?.dispose();
      e.dispose();
    };
  }, []);

  useEffect(() => {
    const model = editor.current!.getModel()!;
    monaco.editor.setModelLanguage(model, editorLanguage(language));
  }, [language]);

  useEffect(() => {
    const e = editor.current!;
    const same = (s: string) => s.replace(/\r\n/g, '\n');
    if (same(e.getValue()) === same(code)) return;
    // As an edit, so Ctrl+Z can bring the previous text back.
    e.pushUndoStop();
    e.executeEdits('hiyu', [{ range: e.getModel()!.getFullModelRange(), text: code }]);
    e.pushUndoStop();
    e.setPosition({ lineNumber: 1, column: 1 });
    e.setScrollTop(0);
  }, [code]);

  useEffect(() => {
    paintEditor(THEMES.find((t) => t.id === theme)!.dark);
  }, [theme]);

  useEffect(() => {
    const model = editor.current!.getModel()!;
    const markers = diagnostics.map((d) => {
      const line = Math.min(Math.max(1, d.line), model.getLineCount());
      const word = model.getWordAtPosition({ lineNumber: line, column: d.column });
      return {
        startLineNumber: line,
        endLineNumber: line,
        startColumn: word?.startColumn ?? d.column,
        endColumn: d.column > 1 ? (word?.endColumn ?? d.column + 1) : model.getLineMaxColumn(line),
        message: d.message,
        severity: d.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
      };
    });
    monaco.editor.setModelMarkers(model, 'hiyu', markers);
  }, [diagnostics, language]);

  useEffect(() => {
    if (!reveal) return;
    const e = editor.current!;
    e.revealLineInCenter(reveal.line);
    e.setPosition({ lineNumber: reveal.line, column: reveal.column });
    e.focus();
  }, [reveal]);

  return <div className="editor" ref={host} />;
}

type Props = {
  side: SideId;
  state: SideState;
  env: Environment | null;
  diagnostics: Diagnostic[];
  theme: ThemeId;
  reveal: { line: number; column: number } | null;
  busy: boolean;
  onChange: (s: SideState) => void;
  onRun: () => void;
  onNotice: (text: string) => void;
};

export function Pane({ side, state, env, diagnostics, theme, reveal, busy, onChange, onRun, onNotice }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const draft = draftOf(state);
  const language = env?.languages.find((l) => l.id === state.language);
  const toolchain = language?.toolchains.find((t) => t.id === draft.toolchain);
  const latest = useRef(state);
  latest.current = state;

  const patch = (p: Partial<Draft>) => {
    const s = latest.current;
    onChange({ ...s, drafts: { ...s.drafts, [s.language]: { ...draftOf(s), ...p } } });
  };
  const switchTo = (id: string, code?: string) => {
    if (!env) return;
    const s = latest.current;
    const next = settle({ ...(s.drafts[id] ?? emptyDraft(id)), ...(code == null ? {} : { code }) }, id, env);
    onChange({ language: id, drafts: { ...s.drafts, [id]: next } });
  };
  const load = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) return onNotice(`${f.name} is larger than 2 MB.`);
    const text = await f.text();
    const ext = f.name.split('.').pop()!.toLowerCase();
    const id = ({ cc: 'cpp', cxx: 'cpp', hpp: 'cpp', mjs: 'javascript', cjs: 'javascript', mts: 'typescript', pyw: 'python' } as Record<string, string>)[ext] ?? env?.languages.find((l) => l.ext === ext)?.id;
    if (!id) patch({ code: text });
    else if (!env?.languages.find((l) => l.id === id)?.toolchains.length) onNotice(`${f.name} was not opened, because its language is not available here.`);
    else switchTo(id, text);
  };

  return (
    <section
      className={`pane side-${side}${dropping ? ' dropping' : ''}`}
      aria-label={SIDE_NAME[side]}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        load(e.dataTransfer.files[0]);
      }}
    >
      <header className="pane-head">
        <h2>
          <i className="swatch" />
          {SIDE_NAME[side]}
        </h2>
        <Select label={`${SIDE_NAME[side]} language`} value={state.language} onChange={(v) => switchTo(v)} disabled={!env}>
          {!env && <option value={state.language}>Finding languages…</option>}
          {env?.languages.filter((l) => l.toolchains.length).map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
          {env?.languages.some((l) => !l.toolchains.length) && (
            <optgroup label="Not available here">
              {env.languages.filter((l) => !l.toolchains.length).map((l) => (
                <option key={l.id} value={l.id} disabled>
                  {l.label}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
        <span className="spacer" />
        <IconButton icon="open" label="Open a file" onClick={() => file.current?.click()} />
        <IconButton icon="save" label="Save as a file" onClick={() => download(`${SIDE_NAME[side].toLowerCase()}.${language?.ext ?? 'txt'}`, draft.code)} />
        <button type="button" className="text-button outlined" onClick={onRun} disabled={busy || !toolchain} title={`Run only the ${SIDE_NAME[side].toLowerCase()} on the selected input`}>
          <Icon name="play" size={12} />
          Run
        </button>
        <input
          ref={file}
          type="file"
          hidden
          onChange={(e) => {
            load(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </header>
      <div className="pane-build">
        {language && !language.toolchains.length && <span className="hint">Not installed on this computer. Run in the cloud to use it.</span>}
        {language && language.toolchains.length > 0 && (
          <>
            <Select label="Compiler or runtime" value={draft.toolchain} onChange={(id) => patch(settle({ ...draft, toolchain: id }, state.language, env!))} options={language.toolchains.map((t) => ({ value: t.id, label: t.name }))} />
            {toolchain && toolchain.standards.length > 1 && <Select label="Language version" value={draft.standard} onChange={(v) => patch({ standard: v })} options={toolchain.standards} />}
            {toolchain && toolchain.modes.length > 1 && <Select label="Optimization" value={draft.mode} onChange={(v) => patch({ mode: v })} options={toolchain.modes} />}
            <input className="flags" aria-label="Extra flags" title="Extra compiler or runtime flags, for example -march=native" placeholder="Extra flags" spellCheck={false} value={draft.flags} onChange={(e) => patch({ flags: e.target.value })} />
          </>
        )}
      </div>
      <Editor side={side} language={state.language} code={draft.code} diagnostics={diagnostics} theme={theme} reveal={reveal} onChange={(code) => code !== draftOf(latest.current).code && patch({ code })} />
    </section>
  );
}

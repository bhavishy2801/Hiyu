import { useEffect, useRef } from 'react';
import monaco, { editorLanguage } from './monaco';
import { draftOf } from './store';
import type { Workspace } from './types';
import { Dialog } from './ui';

/** Both programs side by side with their differences marked. */
export function CodeDiff({ workspace: w, onClose }: { workspace: Workspace; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const same = draftOf(w.a).code === draftOf(w.b).code;
  useEffect(() => {
    if (!host.current) return;
    const narrow = window.innerWidth < 820;
    const editor = monaco.editor.createDiffEditor(host.current, {
      automaticLayout: true, readOnly: true, originalEditable: false, renderSideBySide: !narrow, fontFamily: "'JetBrains Mono Variable', Consolas, monospace", fontSize: 13, lineHeight: 20,
      minimap: { enabled: false }, scrollBeyondLastLine: false, renderOverviewRuler: false, stickyScroll: { enabled: false }, hideUnchangedRegions: { enabled: true }, padding: { top: 8, bottom: 8 },
    });
    const models = (['a', 'b'] as const).map((s) => monaco.editor.createModel(draftOf(w[s]).code, editorLanguage(w[s].language)));
    editor.setModel({ original: models[0], modified: models[1] });
    return () => {
      editor.dispose();
      models.forEach((m) => m.dispose());
    };
  }, []);
  return (
    <Dialog title="What changed in the code" wide onClose={onClose}>
      {same ? <p className="hint">Both sides hold the same code.</p> : (
        <>
          <div className="diff-names"><span><i className="swatch a" />Reference</span><span><i className="swatch b" />Candidate</span></div>
          <div className="code-diff" ref={host} />
        </>
      )}
    </Dialog>
  );
}

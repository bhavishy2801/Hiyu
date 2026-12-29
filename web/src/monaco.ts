// A trimmed Monaco: the full editor features, but only the languages Hiyu runs.
import 'monaco-editor/features/register.all';
import 'monaco-editor/languages/definitions/cpp/register';
import 'monaco-editor/languages/definitions/csharp/register';
import 'monaco-editor/languages/definitions/go/register';
import 'monaco-editor/languages/definitions/java/register';
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/definitions/lua/register';
import 'monaco-editor/languages/definitions/php/register';
import 'monaco-editor/languages/definitions/python/register';
import 'monaco-editor/languages/definitions/ruby/register';
import 'monaco-editor/languages/definitions/rust/register';
import 'monaco-editor/languages/definitions/typescript/register';
import 'monaco-editor/languages/definitions/elixir/register';
import 'monaco-editor/languages/definitions/fsharp/register';
import 'monaco-editor/languages/definitions/julia/register';
import 'monaco-editor/languages/definitions/pascal/register';
import 'monaco-editor/languages/definitions/perl/register';
import 'monaco-editor/languages/definitions/r/register';
import 'monaco-editor/languages/definitions/scala/register';
import 'monaco-editor/languages/definitions/scheme/register';
import 'monaco-editor/languages/definitions/shell/register';
import 'monaco-editor/languages/definitions/sql/register';
import 'monaco-editor/languages/definitions/swift/register';
import * as monaco from 'monaco-editor/editor/editor.api';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import { themeColor } from './themes';

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

/** Highlighting for languages Monaco does not know: comments, strings, numbers and keywords. */
function define(id: string, line: RegExp, block: [RegExp, RegExp] | null, words: string) {
  monaco.languages.register({ id });
  monaco.languages.setMonarchTokensProvider(id, {
    keywords: words.split(' '),
    tokenizer: {
      root: [
        ...(block ? ([[block[0], 'comment', '@block']] as [RegExp, string, string][]) : []),
        [line, 'comment'],
        [/"(?:[^"\\]|\\.)*"/, 'string'],
        [/'(?:[^'\\]|\\.)'/, 'string'],
        [/\d[\w.]*/, 'number'],
        [/[A-Z]\w*/, 'type'],
        [/[a-z_]\w*/, { cases: { '@keywords': 'keyword', '@default': '' } }],
      ],
      ...(block ? { block: [[block[1], 'comment', '@pop'], [/./, 'comment']] as [RegExp, string, string?][] } : {}),
    } as monaco.languages.IMonarchLanguage['tokenizer'],
  });
}
const C_BLOCK: [RegExp, RegExp] = [/\/\*/, /\*\//];
define('haskell', /--.*$/, [/\{-/, /-\}/], 'case class data default deriving do else forall foreign if import in infix infixl infixr instance let module newtype of qualified then type where');
define('erlang', /%.*$/, null, 'after and andalso band begin bor bsl bsr bxor case catch div end fun if not of or orelse receive rem try when xor');
define('pony', /\/\/.*$/, C_BLOCK, 'actor as be break class consume continue do else elseif embed end error for fun if in interface is iso let match new not object or primitive recover ref repeat return struct tag then trait trn try type until use val var where while with xor and box');
define('zig', /\/\/.*$/, null, 'align allowzero and anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern false fn for if inline noalias noinline null or orelse packed pub resume return struct suspend switch test threadlocal true try undefined union unreachable usingnamespace var volatile while');
define('nim', /#.*$/, [/#\[/, /\]#/], 'addr and as asm bind block break case cast concept const continue converter defer discard distinct div do echo elif else end enum except export finally for from func if import in include interface is isnot iterator let macro method mixin mod nil not notin object of or out proc ptr raise ref return shl shr static template try tuple type using var when while xor yield');
define('d', /\/\/.*$/, C_BLOCK, 'abstract alias assert auto bool break byte case cast catch char class const continue default delegate do double else enum export extern false final finally float for foreach foreach_reverse function if immutable import in int interface invariant is lazy long mixin module new nothrow null out override package pragma private protected public pure real ref return scope shared short static string struct super switch synchronized template this throw true try typeof ubyte uint ulong union unittest ushort version void while with');
define('groovy', /\/\/.*$/, C_BLOCK, 'abstract as assert boolean break byte case catch char class const continue def default do double else enum extends false final finally float for if implements import in instanceof int interface long new null package private protected public return short static super switch this throw throws trait true try var void while');
/** Languages that borrow the highlighting of a close relative. */
const RELATED: Record<string, string> = { bash: 'shell', lisp: 'scheme', ocaml: 'fsharp' };
export const editorLanguage = (id: string) => RELATED[id] ?? id;

const rules = (c: Record<string, string>) => [
  { token: '', foreground: c.text },
  { token: 'comment', foreground: c.comment, fontStyle: 'italic' },
  { token: 'keyword', foreground: c.keyword },
  { token: 'string', foreground: c.string },
  { token: 'number', foreground: c.number },
  { token: 'type', foreground: c.type },
  { token: 'delimiter', foreground: c.punct },
  { token: 'annotation', foreground: c.type },
  { token: 'tag', foreground: c.type },
];

/** Gives the editor the colors of the page's theme. Call again after the theme changes. */
export function paintEditor(dark: boolean) {
  const c = (name: string) => themeColor(name);
  const token = (name: string) => c(name).slice(1);
  monaco.editor.defineTheme('hiyu', {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: rules({ text: token('text'), comment: token('code-comment'), keyword: token('code-keyword'), string: token('code-string'), number: token('code-number'), type: token('code-type'), punct: token('muted') }),
    colors: {
      'editor.background': c('surface'), 'editor.foreground': c('text'), 'editorLineNumber.foreground': `${c('muted')}88`, 'editorLineNumber.activeForeground': c('text'),
      'editor.lineHighlightBackground': `${c('raised')}99`, 'editor.lineHighlightBorder': '#00000000', 'editor.selectionBackground': `${c('a')}${dark ? '55' : '38'}`, 'editorIndentGuide.background1': c('rule'),
      'editorWidget.background': c('raised'), 'editorWidget.border': c('rule'), 'editorCursor.foreground': c('text'), 'scrollbarSlider.background': `${c('muted')}33`, 'scrollbarSlider.hoverBackground': `${c('muted')}55`,
      'diffEditor.removedLineBackground': `${c('bad')}1c`, 'diffEditor.insertedLineBackground': `${c('good')}1c`, 'diffEditor.removedTextBackground': `${c('bad')}3a`, 'diffEditor.insertedTextBackground': `${c('good')}3a`, 'diffEditor.diagonalFill': c('rule'),
      'editorOverviewRuler.border': '#00000000', focusBorder: c('focus'),
    },
  });
  monaco.editor.setTheme('hiyu');
}

document.fonts.ready.then(() => monaco.editor.remeasureFonts());
export default monaco;

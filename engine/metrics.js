// Approximate source metrics. Lexical, not a parser: good for comparing two versions of a
// program, not for auditing one.

const HASH = new Set(['python', 'ruby', 'php', 'perl', 'r', 'julia', 'elixir', 'crystal', 'nim', 'bash']);
const SLASH = new Set(['c', 'cpp', 'java', 'csharp', 'go', 'rust', 'javascript', 'typescript', 'php', 'swift', 'scala', 'groovy', 'd', 'zig', 'pony', 'pascal']);
const DASH = new Set(['haskell', 'lua', 'sql']);
const BLOCKS = { ocaml: ['(*', '*)'], pascal: ['{', '}'], haskell: ['{-', '-}'], lua: ['--[[', ']]'], nim: ['#[', ']#'] };
const LINE = { erlang: '%', lisp: ';' };
const BRACES = new Set(['c', 'cpp', 'java', 'csharp', 'go', 'rust', 'javascript', 'typescript', 'php', 'swift', 'scala', 'groovy', 'd', 'zig', 'perl', 'r']);
const TICK_STRINGS = new Set(['javascript', 'typescript', 'go']);
const SINGLE_STRINGS = new Set(['python', 'javascript', 'typescript', 'ruby', 'php', 'lua', 'perl', 'r', 'groovy', 'bash', 'sql', 'pascal']);

/** Blank out comments and string contents, keeping line structure. */
export function strip(code, language) {
  let out = '';
  let i = 0;
  const skipTo = (end) => {
    out += code.slice(i, end).replace(/[^\n]/g, ' ');
    i = end;
  };
  const find = (needle, from) => {
    const at = code.indexOf(needle, from);
    return at < 0 ? code.length : at + needle.length;
  };
  const endOfLine = () => {
    const at = code.indexOf('\n', i);
    return at < 0 ? code.length : at;
  };
  while (i < code.length) {
    const two = code.slice(i, i + 2);
    const ch = code[i];
    if (SLASH.has(language) && two === '//') skipTo(endOfLine());
    else if (SLASH.has(language) && two === '/*') skipTo(find('*/', i + 2));
    else if (BLOCKS[language] && code.startsWith(BLOCKS[language][0], i)) skipTo(find(BLOCKS[language][1], i + 2));
    else if (HASH.has(language) && ch === '#') skipTo(endOfLine());
    else if (DASH.has(language) && two === '--') skipTo(endOfLine());
    else if (LINE[language] === ch) skipTo(endOfLine());
    else if (language === 'python' && (code.startsWith('"""', i) || code.startsWith("'''", i))) {
      const end = find(code.slice(i, i + 3), i + 3);
      out += '""';
      skipTo(end);
    } else if (ch === '"' || (ch === '`' && TICK_STRINGS.has(language)) || (ch === "'" && SINGLE_STRINGS.has(language))) {
      let j = i + 1;
      while (j < code.length && code[j] !== ch && (ch === '`' || code[j] !== '\n')) j += code[j] === '\\' ? 2 : 1;
      out += '""';
      skipTo(Math.min(code.length, j + 1));
    } else if (ch === "'") {
      // Character literal, unless it is a digit separator (1'000) or a lifetime ('a).
      const m = /^'(\\[^\n']+|\\'|[^'\\\n])'/.exec(code.slice(i, i + 16));
      if (m && !/[0-9a-f]/i.test(code[i - 1] ?? ' ')) {
        out += '""';
        i += m[0].length;
      } else {
        out += ' ';
        i++;
      }
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function braceLoopDepth(code, language) {
  const loops = language === 'go' ? 'for' : language === 'rust' ? 'for|while|loop' : language === 'swift' ? 'for|while|repeat' : 'for|foreach|while|do';
  const token = new RegExp(`\\b(?:${loops}|impl)\\b|[(){};]`, 'g');
  const blocks = [];
  let active = 0;
  let pending = 0;
  let isDo = false;
  let closedDo = false;
  let paren = 0;
  let max = 0;
  for (const [t] of code.matchAll(token)) {
    if (t === '(') paren++;
    else if (t === ')') paren = Math.max(0, paren - 1);
    else if (t === '{') {
      blocks.push({ loops: pending, paren, isDo });
      active += pending;
      pending = 0;
      paren = 0;
      isDo = false;
      closedDo = false;
    } else if (t === '}') {
      const b = blocks.pop();
      if (!b) continue;
      active -= b.loops;
      paren = b.paren;
      pending = 0;
      closedDo = b.isDo;
    } else if (t === ';') {
      if (paren === 0) pending = 0;
      closedDo = false;
    } else if (t === 'impl') {
      // "impl Trait for Type" is not a loop: swallow its "for" with a negative count.
      pending = language === 'rust' ? -1 : pending;
    } else {
      if (t === 'while' && closedDo) {
        closedDo = false; // the tail of do { } while (...)
        continue;
      }
      pending++;
      isDo = t === 'do';
      max = Math.max(max, active + pending);
    }
  }
  return max;
}

function pythonLoopDepth(code) {
  const stack = [];
  let max = 0;
  let bracket = 0;
  for (const line of code.split('\n')) {
    if (!line.trim()) continue;
    const continued = bracket > 0;
    if (!continued) {
      const indent = line.length - line.trimStart().length;
      while (stack.length && stack[stack.length - 1] >= indent) stack.pop();
      if (/^\s*(async\s+)?for\b|^\s*while\b/.test(line)) {
        stack.push(indent);
        max = Math.max(max, stack.length);
      }
    }
    // Loops inside comprehensions and generator expressions.
    const head = !continued && /^\s*(async\s+)?for\b/.test(line) ? 1 : 0;
    const inline = (line.match(/\bfor\b/g)?.length ?? 0) - head;
    if (inline > 0) max = Math.max(max, stack.length + inline);
    for (const c of line) {
      if ('([{'.includes(c)) bracket++;
      else if (')]}'.includes(c)) bracket = Math.max(0, bracket - 1);
    }
  }
  return max;
}

const BRANCHES = {
  python: /\b(if|elif|for|while|except|and|or|case)\b/g,
  ruby: /\b(if|elsif|unless|for|while|until|when|rescue|and|or)\b|&&|\|\|/g,
  lua: /\b(if|elseif|for|while|repeat|and|or)\b/g,
  haskell: /\b(if|case|where)\b|&&|\|\||->|^\s*\|/gm,
  lisp: /\((if|when|unless|cond|case|loop|do|dotimes|dolist|and|or)\b/gi,
  erlang: /\b(if|case|receive|catch)\b|->/g,
  rust: /\b(if|for|while|loop)\b|&&|\|\||=>/g,
  default: /\b(if|for|foreach|while|case|catch)\b|&&|\|\||\?(?![.?:>])/g,
};

export function codeMetrics(code, language) {
  const bare = strip(code, language);
  const branches = bare.match(BRANCHES[language] ?? BRANCHES.default)?.length ?? 0;
  const loopDepth =
    language === 'python' || language === 'nim' ? pythonLoopDepth(bare) : BRACES.has(language) ? braceLoopDepth(bare, language) : null;
  return {
    lines: bare.split('\n').filter((l) => l.trim()).length,
    bytes: Buffer.byteLength(code),
    complexity: branches + 1,
    loopDepth,
  };
}

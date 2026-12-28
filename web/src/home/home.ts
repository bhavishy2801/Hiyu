import '@fontsource-variable/instrument-sans/wdth.css';
import '@fontsource-variable/jetbrains-mono';
import { version } from '../../../package.json';
import { ms, times } from '../format';
import { applyTheme, DOWNLOAD, loadTheme, onSystemTheme, resolveTheme, saveTheme, THEMES } from '../themes';
import '../themes.css';
import './home.css';
import languages from './languages.json';
import results from './results.json';

const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector<T>(q)!;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
type Match = (typeof results)[number];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};
/** Exactly one button of a group is pressed. */
function choices<T>(box: HTMLElement, items: readonly T[], make: (item: T) => HTMLButtonElement, pick: (item: T) => void) {
  const buttons = items.map((item) => {
    const b = make(item);
    b.type = 'button';
    b.onclick = () => select(item, true);
    return b;
  });
  box.append(...buttons);
  const select = (item: T, byHand = false) => {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i] === item)));
    if (byHand) pick(item);
  };
  return select;
}

/* The race: both bars start together, and each stops when its program would have finished. */
const lanes = (['a', 'b'] as const).map((side) => ({ side, bar: $(`.lane.${side} .lane-run i`), clock: $(`.lane.${side} .lane-run b`), name: $(`.lane.${side} strong`), on: $(`.lane.${side} span`) }));
const SECONDS = 3.6; // how long the slower program takes on screen
let frame = 0;
function race(m: Match) {
  cancelAnimationFrame(frame);
  const longest = Math.max(m.a.ms, m.b.ms);
  for (const l of lanes) {
    l.name.textContent = m[l.side].name;
    l.on.textContent = m[l.side].on;
  }
  const speedup = $('.speedup');
  $<HTMLAnchorElement>('#try').href = `/app/?example=${m.id}`;
  $('.slowed').textContent = `Replayed ${Math.round((SECONDS * 1000) / longest)} times slower than real. Processor time, measured by Hiyu.`;
  const draw = (now: number) => {
    for (const l of lanes) {
      const t = Math.min(now, m[l.side].ms);
      l.bar.style.width = l.clock.style.left = `calc((100% - var(--clock)) * ${t / longest})`;
      l.clock.textContent = ms(Math.max(t, 0.001));
      l.clock.classList.toggle('done', now >= m[l.side].ms);
    }
  };
  const end = () => {
    draw(longest);
    speedup.textContent = `${times(m.speedup)} faster`;
    speedup.classList.remove('waiting');
  };
  if (calm.matches) return end();
  // Keeps its height while the race runs, so nothing below it moves.
  speedup.textContent = `${times(m.speedup)} faster`;
  speedup.classList.add('waiting');
  let start = 0;
  const step = (at: number) => {
    start ||= at;
    const now = ((at - start) / (SECONDS * 1000)) * longest;
    if (now >= longest) return end();
    draw(now);
    frame = requestAnimationFrame(step);
  };
  draw(0);
  frame = requestAnimationFrame(step);
}
let match = results[0];
const pressMatch = choices($('.matchups'), results, (m) => el('button', { textContent: m.name }), (m) => race((match = m)));
pressMatch(match);
$('#replay').onclick = () => race(match);
document.fonts.ready.then(() => race(match));

/* Theme: repaints the page and shows the app in the same colors. */
const shot = $<HTMLImageElement>('#shot');
const showTheme = () => {
  const id = resolveTheme(loadTheme());
  pressTheme(THEMES.find((t) => t.id === id)!);
  shot.src = `/shots/${id}.webp`;
};
const pressTheme = choices($('.swatches'), THEMES, (t) => {
  const chip = el('i', { className: 'theme-chip' }, el('b'), el('b'));
  chip.dataset.theme = t.id;
  return el('button', {}, chip, t.name);
}, (t) => {
  saveTheme(t.id);
  applyTheme(t.id);
  showTheme();
});
showTheme();
onSystemTheme(() => {
  applyTheme(loadTheme());
  showTheme();
});

/* Real rounds of one test, in the order they ran. */
const turns = results.find((r) => r.id === 'matrix')!;
const tallest = Math.max(...turns.rounds.a, ...turns.rounds.b);
$('.turns').append(...turns.rounds.a.flatMap((a, i) => (['a', 'b'] as const).map((side) => {
  const t = side === 'a' ? a : turns.rounds.b[i];
  const bar = el('i', { className: side, title: `Round ${i + 1}, ${side === 'a' ? 'reference' : 'candidate'}: ${ms(t)}` });
  bar.style.height = `${(t / tallest) * 100}%`;
  return bar;
})));
$('.turns').setAttribute('aria-label', `Bar chart of ${turns.rounds.a.length} rounds. The candidate was faster in ${turns.wins}.`);
$('#turns-note').textContent = `Every round of the matrix example: taller took longer. The candidate won ${turns.wins} of ${turns.rounds.a.length}.`;

/* 95% intervals on a logarithmic axis from 1× to 100×. */
const at = (v: number) => `${(Math.log10(v) / 2) * 100}%`;
const axis = el('div', { className: 'range-axis' }, ...[1, 3, 10, 30, 100].map((v) => {
  const tick = el('span', { textContent: `${v}×` });
  tick.style.left = at(v);
  return tick;
}));
$('.ranges').append(...[...results].sort((x, y) => y.speedup - x.speedup).map((r) => {
  const span = el('i');
  span.style.left = at(r.low);
  span.style.width = `calc(${at(r.high)} - ${at(r.low)})`;
  const point = el('b');
  point.style.left = at(r.speedup);
  return el('div', { className: 'range', title: `${r.name}: ${times(r.low)} to ${times(r.high)}` }, el('span', { textContent: r.name }), el('div', {}, span, point), el('strong', { textContent: times(r.speedup) }));
}), axis);
$('.ranges').setAttribute('aria-label', results.map((r) => `${r.name}: ${times(r.speedup)}, between ${times(r.low)} and ${times(r.high)}`).join('. '));

/* Languages */
type Language = (typeof languages)[number];
const detail = (l: Language) => {
  $('.language-detail').replaceChildren(el('strong', { textContent: l.name }), el('p', { textContent: l.versions.join(', ') }), ...(l.standards.length ? [el('p', { textContent: `With ${l.standards.join(', ')}` })] : []));
};
const pressLanguage = choices($('.language-names'), languages as Language[], (l) => el('button', { textContent: l.name }), detail);
pressLanguage(languages[0]);
detail(languages[0]);

$('#version').textContent = version;
for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-download]')) a.href = DOWNLOAD;

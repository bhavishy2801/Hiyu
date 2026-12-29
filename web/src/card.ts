// Draws a verdict as a picture for posts and chats, in the colors of the current theme.
import { describeSide, ms, times } from './format';
import { themeColor } from './themes';
import type { Result } from './types';

const W = 1200;
const H = 630;
const EDGE = 64;

export async function drawCard(r: Result): Promise<Blob> {
  await document.fonts.ready;
  const canvas = Object.assign(document.createElement('canvas'), { width: W * 2, height: H * 2 });
  const c = canvas.getContext('2d')!;
  c.scale(2, 2);
  const box = (x: number, y: number, w: number, h: number, radius: number, color: string) => {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
    c.fill();
  };
  const text = (s: string, x: number, y: number, size: number, { color = 'text', weight = 500, narrow = false, right = false, max = W - 2 * EDGE } = {}) => {
    c.fontStretch = narrow ? 'condensed' : 'normal';
    c.font = `${weight} ${size}px 'Instrument Sans Variable', sans-serif`;
    c.fillStyle = themeColor(color);
    c.textAlign = right ? 'right' : 'left';
    let shown = s;
    while (c.measureText(shown).width > max && shown.length > 2) shown = `${shown.slice(0, -2).trimEnd()}…`;
    c.fillText(shown, x, y);
    return c.measureText(shown).width;
  };

  c.fillStyle = themeColor('bg');
  c.fillRect(0, 0, W, H);
  box(EDGE, 52, 34, 10, 3, themeColor('a'));
  box(EDGE, 66, 15, 10, 3, themeColor('b'));
  text('Hiyu', EDGE + 46, 76, 32, { weight: 700, narrow: true });
  text('hiyu.bhavishy.dev', W - EDGE, 74, 22, { color: 'muted', right: true });

  const t = r.speed.total;
  if (t.verdict === 'same') text('No clear difference', EDGE, 224, 110, { weight: 700, narrow: true });
  else {
    const w = text(times(t.verdict === 'slower' ? 1 / t.value : t.value), EDGE, 236, 168, { weight: 700, narrow: true, color: t.verdict === 'faster' ? 'good' : 'bad' });
    text(t.verdict, EDGE + w + 22, 236, 72, { weight: 650, narrow: true });
  }

  const max = Math.max(r.stats.a.median, r.stats.b.median);
  (['a', 'b'] as const).forEach((s, i) => {
    const y = 316 + i * 118;
    const time = r.stats[s].median;
    const label = text(s === 'a' ? 'Reference' : 'Candidate', EDGE, y, 24, { weight: 650 });
    text(describeSide(r.sides[s]), EDGE + label + 16, y, 20, { color: 'muted', max: 760 - label });
    text(ms(time), W - EDGE, y, 26, { weight: 700, right: true });
    box(EDGE, y + 16, W - 2 * EDGE, 48, 10, themeColor('raised'));
    box(EDGE, y + 16, Math.max(6, ((W - 2 * EDGE) * time) / max), 48, 10, themeColor(s));
  });
  const facts = [`Same output on ${r.checked === 1 ? '1 input' : `${r.checked} inputs`}`, `95% interval ${times(t.low)} to ${times(t.high)}`, `${r.settings.rounds} rounds`, r.cloud ? 'processor time' : ''];
  text(facts.filter(Boolean).join('   ·   '), EDGE, H - 48, 21, { color: 'muted' });
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be drawn.'))), 'image/png'));
}

import { useEffect, useState } from 'react';
import { ms, times } from './format';
import type { Result } from './types';
import { Icon, useWidth } from './ui';

/** Round axis steps: 1, 2 or 5 times a power of ten. */
function ticks(max: number, want = 4) {
  const raw = max / want;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
  return Array.from({ length: Math.floor(max / step + 1e-9) + 1 }, (_, i) => i * step);
}

export function Legend() {
  return (
    <div className="legend">
      <span><i className="swatch a" />Reference</span>
      <span><i className="swatch b" />Candidate</span>
    </div>
  );
}

/** Two bars that fill at the programs' real relative speed; dots are single rounds. */
export function Race({ a, b, labelA, labelB, rounds }: { a: number; b: number; labelA: string; labelB: string; rounds: { a: number[]; b: number[] } }) {
  const [run, setRun] = useState(0);
  const max = Math.max(a, b, ...rounds.a, ...rounds.b);
  const full = 1.6; // seconds the slower bar takes
  return (
    <div className="race" key={run}>
      {([['a', a, labelA], ['b', b, labelB]] as const).map(([side, time, label]) => (
        <div className="lane" key={side}>
          <div className="lane-label">
            <span><i className={`swatch ${side}`} />{side === 'a' ? 'Reference' : 'Candidate'} <small>{label}</small></span>
            <strong>{ms(time)}</strong>
          </div>
          <div className="track">
            <div className={`fill ${side}`} style={{ width: `max(3px, ${(time / max) * 100}%)`, animationDuration: `${Math.max(0.03, (time / Math.max(a, b)) * full)}s` }} />
            {rounds[side].map((t, i) => (
              <i key={i} className="dot" style={{ left: `${(t / max) * 100}%` }} />
            ))}
          </div>
        </div>
      ))}
      <div className="race-foot">
        <span>Bars show the median, marks show each round.</span>
        <button type="button" className="text-button small" onClick={() => setRun(run + 1)}><Icon name="replay" size={13} />Replay</button>
      </div>
    </div>
  );
}

const M = { top: 10, right: 14, bottom: 26, left: 58 };

function Tip({ x, width, children }: { x: number; width: number; children: React.ReactNode }) {
  const right = x > width / 2;
  return <div className="tip" style={right ? { right: width - x + 10 } : { left: x + 10 }}>{children}</div>;
}
const TipRow = ({ side, children }: { side: 'a' | 'b'; children: React.ReactNode }) => <div><i className={`swatch ${side}`} />{side === 'a' ? 'Reference' : 'Candidate'}<strong>{children}</strong></div>;

export function RoundsChart({ rounds }: { rounds: { a: number[]; b: number[] } }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 190;
  const n = rounds.a.length;
  const max = Math.max(...rounds.a, ...rounds.b) * 1.08;
  const iw = Math.max(10, width - M.left - M.right);
  const ih = height - M.top - M.bottom;
  const x = (i: number) => M.left + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => M.top + ih - (v / max) * ih;
  const every = Math.ceil(n / Math.max(2, Math.floor(iw / 40)));
  useEffect(() => setHover(null), [rounds]);
  return (
    <div className="chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Time of each round for both programs">
          {ticks(max).map((t) => (
            <g key={t}>
              <line className={t === 0 ? 'axis' : 'grid'} x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} />
              <text x={M.left - 8} y={y(t) + 4} textAnchor="end">{t === 0 ? '0' : ms(t)}</text>
            </g>
          ))}
          {rounds.a.map((_, i) => (i % every === 0 ? <text key={i} x={x(i)} y={height - 8} textAnchor="middle">{i + 1}</text> : null))}
          {hover !== null && <line className="cross" x1={x(hover)} x2={x(hover)} y1={M.top} y2={M.top + ih} />}
          {(['a', 'b'] as const).map((s) => (
            <g key={s} className={`series ${s}`}>
              <polyline points={rounds[s].map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
              {rounds[s].map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 5 : n > 25 ? 3 : 4} />)}
            </g>
          ))}
          <rect
            x={M.left - 10} y={0} width={iw + 20} height={height} fill="transparent"
            onPointerMove={(e) => {
              const px = e.clientX - e.currentTarget.ownerSVGElement!.getBoundingClientRect().left;
              setHover(Math.min(n - 1, Math.max(0, Math.round(((px - M.left) / iw) * (n - 1)))));
            }}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
      )}
      {hover !== null && hover < n && (
        <Tip x={x(hover)} width={width}>
          <b>Round {hover + 1}</b>
          <TipRow side="a">{ms(rounds.a[hover])}</TipRow>
          <TipRow side="b">{ms(rounds.b[hover])}</TipRow>
        </Tip>
      )}
    </div>
  );
}

export function ScalingChart({ scaling }: { scaling: NonNullable<Result['scaling']> }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 210;
  const pts = scaling.points;
  const lx = pts.map((p) => Math.log10(p.n));
  const all = pts.flatMap((p) => [Math.log10(p.a), Math.log10(p.b)]);
  const y0 = Math.floor(Math.min(...all) * 2) / 2;
  const y1 = Math.max(y0 + 0.5, Math.ceil(Math.max(...all) * 2) / 2);
  const iw = Math.max(10, width - M.left - M.right);
  const ih = height - M.top - M.bottom;
  const x = (v: number) => M.left + ((v - lx[0]) / (lx[lx.length - 1] - lx[0])) * iw;
  const y = (v: number) => M.top + ih - ((v - y0) / (y1 - y0)) * ih;
  const marks: number[] = [];
  for (let d = Math.floor(y0); d <= y1; d++) for (const m of y1 - y0 > 2 ? [1] : [1, 2, 5]) {
    const v = d + Math.log10(m);
    if (v >= y0 - 1e-9 && v <= y1 + 1e-9) marks.push(v);
  }
  // Leave out size labels that would touch the previous one.
  let edge = -Infinity;
  const labels = pts.map((p, i) => {
    const text = p.n.toLocaleString('en-US');
    const w = text.length * 7;
    const at = Math.min(Math.max(x(lx[i]), M.left), width - w / 2);
    if (at - w / 2 < edge + 8) return null;
    edge = at + w / 2;
    return { text, at };
  });
  return (
    <div className="chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Time against input size for both programs, logarithmic scales">
          {marks.map((v) => (
            <g key={v}>
              <line className="grid" x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} />
              <text x={M.left - 8} y={y(v) + 4} textAnchor="end">{ms(10 ** v)}</text>
            </g>
          ))}
          {labels.map((l, i) => l && <text key={i} x={l.at} y={height - 8} textAnchor="middle">{l.text}</text>)}
          {hover !== null && <line className="cross" x1={x(lx[hover])} x2={x(lx[hover])} y1={M.top} y2={M.top + ih} />}
          {(['a', 'b'] as const).map((s) => (
            <g key={s} className={`series ${s}`}>
              <polyline points={pts.map((p, i) => `${x(lx[i])},${y(Math.log10(p[s]))}`).join(' ')} />
              {pts.map((p, i) => <circle key={i} cx={x(lx[i])} cy={y(Math.log10(p[s]))} r={hover === i ? 5 : 4} />)}
            </g>
          ))}
          <rect
            x={M.left - 10} y={0} width={iw + 20} height={height} fill="transparent"
            onPointerMove={(e) => {
              const px = e.clientX - e.currentTarget.ownerSVGElement!.getBoundingClientRect().left;
              setHover(lx.reduce((best, v, i) => (Math.abs(x(v) - px) < Math.abs(x(lx[best]) - px) ? i : best), 0));
            }}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
      )}
      {hover !== null && (
        <Tip x={x(lx[hover])} width={width}>
          <b>n = {pts[hover].n.toLocaleString('en-US')}</b>
          <TipRow side="a">{ms(pts[hover].a)}</TipRow>
          <TipRow side="b">{ms(pts[hover].b)}</TipRow>
          <div>Speedup<strong>{times(pts[hover].speedup)}</strong></div>
        </Tip>
      )}
    </div>
  );
}

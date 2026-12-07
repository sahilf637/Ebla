import { useLayoutEffect, useRef, useState } from 'react';

function useWidth() {
  const ref = useRef();
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export const niceMax = (v) => {
  if (v <= 0) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = [1, 2, 2.5, 5, 10].find((m) => m * p >= v);
  return n * p;
};

/** Single-series bar chart with per-bar hover/tap tooltip. points: [{key, full, value}] */
export function BarChart({ points, height = 170, unit = '', format = (v) => v, nice = niceMax }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const max = nice(Math.max(...points.map((p) => p.value)));
  const ticks = [0, max / 2, max];
  // room for the longest y-axis label (11px text ≈ 6.3px a character)
  const padL = Math.max(22, Math.ceil(Math.max(...ticks.map((t) => String(format(t)).length)) * 6.3) + 8), padB = 22, padT = 8;
  const innerW = Math.max(0, width - padL), innerH = height - padB - padT;
  const step = innerW / points.length;
  const barW = Math.max(2, Math.min(28, step * 0.62));
  const y = (v) => padT + innerH - (v / max) * innerH;

  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label="Bar chart">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={width} y1={y(t)} y2={y(t)} className="grid" />
              <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="axis">{format(t)}</text>
            </g>
          ))}
          {points.map((p, i) => {
            const x = padL + i * step + (step - barW) / 2;
            const h = Math.max(0, (p.value / max) * innerH);
            const r = Math.min(4, barW / 2, h);
            const top = padT + innerH - h;
            return (
              <g key={i} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
                <rect x={padL + i * step} y={padT} width={step} height={innerH + padB} fill="transparent" />
                {h > 0 && (
                  <path className={'bar-mark' + (hover === i ? ' hl' : '')}
                    d={`M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + h} Z`} />
                )}
                {p.key && <text x={x + barW / 2} y={height - 6} textAnchor="middle" className="axis">{p.key}</text>}
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && points[hover] && (
        <div className="tooltip" style={{ left: Math.min(Math.max(padL + hover * step + step / 2, 60), width - 60), top: Math.max(0, y(points[hover].value) - 46) }}>
          <b>{format(points[hover].value)}{unit}</b>
          <small>{points[hover].full}</small>
        </div>
      )}
    </div>
  );
}

const RAMP = ['var(--heat-0)', 'var(--heat-1)', 'var(--heat-2)', 'var(--heat-3)', 'var(--heat-4)'];

/** GitHub-style calendar heatmap of minutes read per day. */
export function Heatmap({ daily }) {
  const [ref, width] = useWidth();
  const weeks = width ? Math.min(53, Math.max(12, Math.floor((width - 18) / 17))) : 20;
  const [hover, setHover] = useState(null);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const end = new Date(today); end.setDate(end.getDate() + (6 - end.getDay()));
  const cells = [];
  let maxMs = 0;
  for (let i = weeks * 7 - 1; i >= 0; i--) {
    const d = new Date(end); d.setDate(end.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const v = daily.get(k);
    const ms = v?.ms || 0;
    maxMs = Math.max(maxMs, ms);
    cells.push({ d, ms, pages: v?.pages || 0, future: d > today });
  }
  const gap = 3, padL = 18;
  const size = width ? Math.min(16, Math.floor((width - padL) / weeks) - gap) : 12;
  const level = (ms) => (ms <= 0 ? 0 : Math.min(4, 1 + Math.floor((ms / Math.max(maxMs, 1)) * 3.999)));
  const svgH = 7 * (size + gap) + 16;
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={svgH} role="img" aria-label="Reading calendar">
          {['M', 'W', 'F'].map((l, i) => <text key={l} x={0} y={(i * 2 + 1) * (size + gap) + size - 2} className="axis">{l}</text>)}
          {cells.map((c, i) => {
            const col = Math.floor(i / 7), row = i % 7;
            const showMonth = row === 0 && c.d.getDate() <= 7;
            return (
              <g key={i}>
                {showMonth && <text x={padL + col * (size + gap)} y={svgH - 2} className="axis">{c.d.toLocaleDateString(undefined, { month: 'short' })}</text>}
                {!c.future && (
                  <rect x={padL + col * (size + gap)} y={row * (size + gap)} width={size} height={size} rx={3}
                    fill={RAMP[level(c.ms)]} className={hover === i ? 'cell hl' : 'cell'}
                    onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
                )}
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && (
        <div className="tooltip" style={{ left: Math.min(Math.max(padL + Math.floor(hover / 7) * (size + gap), 70), width - 70), top: (hover % 7) * (size + gap) - 48 }}>
          <b>{Math.round(cells[hover].ms / 60000)} min · {cells[hover].pages} pages</b>
          <small>{cells[hover].d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</small>
        </div>
      )}
      <div className="legend-ramp"><span>Less</span>{RAMP.map((c) => <i key={c} style={{ background: c }} />)}<span>More</span></div>
    </div>
  );
}

export function Ring({ value, max, size = 56, stroke = 6, children }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const pct = max ? Math.min(1, value / max) : 0;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-bg" strokeWidth={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-fg" strokeWidth={stroke} fill="none" style={{ '--c': c }}
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} strokeLinecap="round" transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <span>{children}</span>
    </div>
  );
}

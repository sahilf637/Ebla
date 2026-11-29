import { useEffect, useRef, useState } from 'react';
import { DAY_LETTERS } from '../reminders';

const SIZE = 260, C = SIZE / 2, R_NUM = 96, R_KNOB = 19;
const pad = (n) => String(n).padStart(2, '0');
const parse = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return { h, m }; };
const join = (h, m) => `${pad(h)}:${pad(m)}`;

/**
 * Analog clock-dial time picker (12-hour with AM/PM). Drag or tap the dial: pick the hour,
 * it flips to minutes. Keyboard: arrows change the value (Shift = 5 min), Enter moves on.
 * value / onChange use "HH:MM" (24h).
 */
export function ClockPicker({ value, onChange, presets = true }) {
  const { h, m } = parse(value);
  const pm = h >= 12;
  const h12 = h % 12 || 12;
  const [mode, setMode] = useState('hour');
  const [drag, setDrag] = useState(false);
  const faceRef = useRef();
  const angleRef = useRef(null);

  const target = mode === 'hour' ? (h12 % 12) * 30 : m * 6;
  // rotate the shortest way round so 55 → 0 doesn't spin backwards
  if (angleRef.current === null) angleRef.current = target;
  else angleRef.current += ((target - angleRef.current) % 360 + 540) % 360 - 180;
  const angle = angleRef.current;

  const set = (nh, nm) => onChange(join(((nh % 24) + 24) % 24, ((nm % 60) + 60) % 60));
  const setHour12 = (x) => set((x % 12) + (pm ? 12 : 0), m);

  const fromPointer = (e, done) => {
    const r = faceRef.current.getBoundingClientRect();
    const x = (e.clientX - r.left) * (SIZE / r.width) - C, y = (e.clientY - r.top) * (SIZE / r.height) - C;
    let deg = (Math.atan2(x, -y) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    if (mode === 'hour') {
      setHour12(Math.round(deg / 30) % 12 || 12);
      if (done) setTimeout(() => setMode('minute'), 180);
    } else {
      set(h, Math.round(deg / 6) % 60);
    }
  };

  const onKey = (e) => {
    const step = mode === 'minute' && e.shiftKey ? 5 : 1;
    if (['ArrowUp', 'ArrowRight'].includes(e.key)) { e.preventDefault(); mode === 'hour' ? set(h + 1, m) : set(h, m + step); }
    else if (['ArrowDown', 'ArrowLeft'].includes(e.key)) { e.preventDefault(); mode === 'hour' ? set(h - 1, m) : set(h, m - step); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (mode === 'hour') setMode('minute'); }
  };

  const nums = mode === 'hour'
    ? Array.from({ length: 12 }, (_, i) => ({ v: i === 0 ? 12 : i, label: String(i === 0 ? 12 : i), a: i * 30 }))
    : Array.from({ length: 12 }, (_, i) => ({ v: i * 5, label: pad(i * 5), a: i * 30 }));
  const knob = { x: C + R_NUM * Math.sin((target * Math.PI) / 180), y: C - R_NUM * Math.cos((target * Math.PI) / 180) };
  const selectedNum = mode === 'hour' ? h12 : m;

  return (
    <div className="clock-picker">
      <div className="clock-readout" aria-live="polite">
        <button type="button" className={mode === 'hour' ? 'on' : ''} onClick={() => setMode('hour')} aria-label={`Hour ${h12}, change`}>{pad(h12)}</button>
        <span className="colon">:</span>
        <button type="button" className={mode === 'minute' ? 'on' : ''} onClick={() => setMode('minute')} aria-label={`Minute ${pad(m)}, change`}>{pad(m)}</button>
        <div className="ampm" role="radiogroup" aria-label="AM or PM">
          <button type="button" role="radio" aria-checked={!pm} className={!pm ? 'on' : ''} onClick={() => pm && set(h - 12, m)}>AM</button>
          <button type="button" role="radio" aria-checked={pm} className={pm ? 'on' : ''} onClick={() => !pm && set(h + 12, m)}>PM</button>
        </div>
      </div>

      <div ref={faceRef} className={'clock-face' + (drag ? ' dragging' : '')} tabIndex={0} role="slider"
        aria-label={mode === 'hour' ? 'Hour' : 'Minute'} aria-valuemin={mode === 'hour' ? 1 : 0} aria-valuemax={mode === 'hour' ? 12 : 59}
        aria-valuenow={selectedNum} aria-valuetext={`${h12}:${pad(m)} ${pm ? 'PM' : 'AM'}`}
        onKeyDown={onKey}
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.focus({ preventScroll: true }); setDrag(true); fromPointer(e); }}
        onPointerMove={(e) => drag && fromPointer(e)}
        onPointerUp={(e) => { if (drag) { setDrag(false); fromPointer(e, true); } }}
        onPointerCancel={() => setDrag(false)}>
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <circle cx={C} cy={C} r={C - 2} className="face-bg" />
          {mode === 'minute' && Array.from({ length: 60 }, (_, i) => i % 5 !== 0 && (
            <circle key={i} cx={C + (R_NUM + 22) * Math.sin((i * 6 * Math.PI) / 180)} cy={C - (R_NUM + 22) * Math.cos((i * 6 * Math.PI) / 180)} r={1.4} className="tick" />
          ))}
          <g className="hand" style={{ transform: `rotate(${angle}deg)`, transformOrigin: `${C}px ${C}px` }}>
            <line x1={C} y1={C} x2={C} y2={C - R_NUM + R_KNOB} />
            <circle cx={C} cy={C - R_NUM} r={R_KNOB} className="knob" />
            {mode === 'minute' && m % 5 !== 0 && <circle cx={C} cy={C - R_NUM} r={3} className="knob-dot" />}
          </g>
          <circle cx={C} cy={C} r={5} className="hub" />
          <g key={mode} className="nums">
            {nums.map((n) => {
              const x = C + R_NUM * Math.sin((n.a * Math.PI) / 180), y = C - R_NUM * Math.cos((n.a * Math.PI) / 180);
              const sel = n.v === selectedNum && Math.hypot(x - knob.x, y - knob.y) < 2;
              return <text key={n.v} x={x} y={y} className={sel ? 'sel' : ''} textAnchor="middle" dominantBaseline="central">{n.label}</text>;
            })}
          </g>
        </svg>
      </div>

      {presets && (
        <div className="clock-presets">
          {[['☀️', 'Morning', '07:00'], ['🥪', 'Lunch', '13:00'], ['🌆', 'Evening', '19:00'], ['🌙', 'Bedtime', '22:00']].map(([e, l, t]) => (
            <button type="button" key={l} className={'chip sm' + (value === t ? ' on' : '')} onClick={() => { onChange(t); setMode('minute'); }}>
              <span aria-hidden="true">{e}</span> {l}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Weekday toggles (Mon first) plus Every day / Weekdays / Weekends shortcuts. */
export function DayPicker({ days, onChange }) {
  const toggle = (d) => onChange(days.includes(d) ? days.filter((x) => x !== d) : [...days, d]);
  const same = (a, b) => [...a].sort().join() === [...b].sort().join();
  return (
    <div className="day-picker">
      <div className="days">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => (
          <button type="button" key={d} className={'day-btn' + (days.includes(d) ? ' on' : '')} onClick={() => toggle(d)} aria-pressed={days.includes(d)}
            aria-label={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}>{DAY_LETTERS[d]}</button>
        ))}
      </div>
      <div className="chips">
        {[['Every day', [0, 1, 2, 3, 4, 5, 6]], ['Weekdays', [1, 2, 3, 4, 5]], ['Weekends', [0, 6]]].map(([l, d]) => (
          <button type="button" key={l} className={'chip sm' + (same(days, d) ? ' on' : '')} onClick={() => onChange(d)}>{l}</button>
        ))}
      </div>
    </div>
  );
}

/** Live "in 3 h 20 min" text for a reminder time. */
export function useCountdown(next) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  if (!next) return null;
  const min = Math.max(0, Math.round((next - now) / 60000));
  if (min < 1) return 'in less than a minute';
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60), r = min % 60;
  if (h < 24) return `in ${h} h${r ? ` ${r} min` : ''}`;
  const d = Math.round(h / 24);
  return `in ${d} day${d > 1 ? 's' : ''}`;
}

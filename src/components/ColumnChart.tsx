import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatMoney, formatMoneyCompact } from '../lib/money';

export interface Column {
  key: string;
  /** Short label under the column; empty to leave the slot unlabelled. */
  axis: string;
  /** Full label for the readout and the table: "Fri 4 Dec". */
  label: string;
  /** null for a day that has not happened yet. */
  value: number | null;
  emphasis?: boolean;
}

interface Props {
  columns: Column[];
  currency: string;
  /** What the chart shows, for screen readers: "Spending per day". */
  description: string;
}

const TOP = 26;
const PLOT = 128;
const AXIS = 22;
const GUTTER = 40;
const HEIGHT = TOP + PLOT + AXIS;

/** Rounds a maximum up to 1, 2, 2.5 or 5 times a power of ten, so the ticks are clean. */
function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const scaled = value / power;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
  return step * power;
}

/** A column with a rounded top and a square foot on the baseline. */
function columnPath(x: number, y: number, width: number, height: number): string {
  const r = Math.min(4, width / 2, height);
  const bottom = y + height;
  return `M${x},${bottom}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${bottom}Z`;
}

export function ColumnChart({ columns, currency, description }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const descId = useId();

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A tap elsewhere puts the readout away.
  useEffect(() => {
    if (active === null) return;
    const away = (event: Event) => {
      if (!wrap.current?.contains(event.target as Node)) setActive(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [active]);

  useEffect(() => setActive(null), [columns]);

  const values = columns.map((c) => c.value ?? 0);
  const peak = Math.max(0, ...values);
  const top = niceCeil(peak);
  const plotWidth = Math.max(0, width - GUTTER);
  const band = columns.length > 0 ? plotWidth / columns.length : 0;
  const barWidth = Math.max(2, Math.min(24, band - 2));
  const y = (value: number) => TOP + PLOT - (value / top) * PLOT;
  const centre = (i: number) => GUTTER + band * i + band / 2;
  const peakIndex = peak > 0 ? values.indexOf(peak) : -1;

  const indexAt = (event: PointerEvent<SVGRectElement>): number | null => {
    const box = event.currentTarget.getBoundingClientRect();
    const i = Math.floor(((event.clientX - box.left) / box.width) * columns.length);
    const clamped = Math.max(0, Math.min(columns.length - 1, i));
    return columns[clamped].value === null ? null : clamped;
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = columns.reduce((acc, c, i) => (c.value === null ? acc : i), -1);
    if (last < 0) return;
    if (event.key === 'Escape') setActive(null);
    else if (event.key === 'ArrowRight') setActive((i) => (i === null ? 0 : Math.min(last, i + 1)));
    else if (event.key === 'ArrowLeft') setActive((i) => (i === null ? last : Math.max(0, i - 1)));
    else return;
    event.preventDefault();
  };

  const summary =
    peakIndex >= 0
      ? `${description}. Highest: ${columns[peakIndex].label}, ${formatMoney(peak, currency)}. Use the arrow keys to read each day.`
      : `${description}. Nothing spent.`;

  const tipLeft = active === null ? 0 : Math.max(GUTTER + 36, Math.min(width - 40, centre(active)));

  return (
    <div className="chart" ref={wrap} tabIndex={0} role="group" aria-describedby={descId} onKeyDown={onKey} onBlur={() => setActive(null)}>
      <p className="visually-hidden" id={descId}>
        {summary}
      </p>
      {width > 0 && (
        <svg viewBox={`0 0 ${width} ${HEIGHT}`} height={HEIGHT} aria-hidden="true">
          {[top / 2, top].map((tick) => (
            <g key={tick}>
              <line className="grid" x1={GUTTER} x2={width} y1={y(tick)} y2={y(tick)} />
              <text className="tick" x={GUTTER - 6} y={y(tick) + 4} textAnchor="end">
                {formatMoneyCompact(tick, currency)}
              </text>
            </g>
          ))}
          <line className="base" x1={GUTTER} x2={width} y1={TOP + PLOT} y2={TOP + PLOT} />

          {columns.map((c, i) => {
            if (!c.value) return null;
            const h = Math.max(2, TOP + PLOT - y(c.value));
            return (
              <path
                key={c.key}
                className={i === active ? 'bar active' : 'bar'}
                d={columnPath(centre(i) - barWidth / 2, TOP + PLOT - h, barWidth, h)}
              />
            );
          })}

          {peakIndex >= 0 && active === null && (
            <text
              className="peak"
              x={Math.max(GUTTER + 22, Math.min(width - 22, centre(peakIndex)))}
              y={y(peak) - 6}
              textAnchor="middle"
            >
              {formatMoneyCompact(peak, currency)}
            </text>
          )}

          {columns.map((c, i) =>
            c.axis ? (
              <text key={c.key} className={c.emphasis ? 'axis today' : 'axis'} x={centre(i)} y={HEIGHT - 6} textAnchor="middle">
                {c.axis}
              </text>
            ) : null,
          )}

          <rect
            className="hit"
            x={GUTTER}
            y={0}
            width={plotWidth}
            height={HEIGHT}
            onPointerDown={(event) => setActive(indexAt(event))}
            onPointerMove={(event) => {
              if (event.pointerType === 'mouse' || event.buttons > 0) setActive(indexAt(event));
            }}
            onPointerLeave={(event) => {
              if (event.pointerType === 'mouse') setActive(null);
            }}
          />
        </svg>
      )}
      {active !== null && columns[active] && (
        <div className="tip" style={{ left: tipLeft, top: Math.max(y(columns[active].value ?? 0) - 6, 40) }} role="status">
          <strong>{formatMoney(columns[active].value ?? 0, currency)}</strong>
          {columns[active].label}
        </div>
      )}
    </div>
  );
}

/**
 * Small hand-built SVG charts (no chart library).
 * Colours come from CSS variables (--series-1..3, --status-*) that have
 * separate light and dark values; text always uses text colours, never series colours.
 */
import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { formatINR } from '../lib/money';
import type { BudgetLevel } from '../db';

/** ₹1.2L / ₹25k / ₹900 for axis labels. */
export function compactINR(paise: number): string {
  const r = Math.abs(paise) / 100;
  const sign = paise < 0 ? '-' : '';
  // One decimal only when it carries information: ₹12.5k, ₹25k, ₹1.2L.
  const d1 = (x: number) => String(Math.round(x * 10) / 10);
  if (r >= 1e7) return `${sign}₹${d1(r / 1e7)}Cr`;
  if (r >= 1e5) return `${sign}₹${d1(r / 1e5)}L`;
  if (r >= 1e3) return `${sign}₹${d1(r / 1e3)}k`;
  return `${sign}₹${Math.round(r)}`;
}

/** Round the axis maximum up to a readable step. */
function niceMax(v: number): number {
  if (v <= 0) return 100_00;
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
}

/** Bar path with 4px rounded top corners, square at the baseline. */
function barPath(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export interface Series { name: string; color: string; values: number[] }

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <ul class="legend">
      {series.map(s => <li><i style={{ background: s.color }} />{s.name}</li>)}
    </ul>
  );
}

function TableView({ caption, labels, series, extra }: {
  caption: string; labels: string[]; series: Series[]; extra?: { name: string; values: number[] };
}) {
  return (
    <details class="table-view">
      <summary>Show as table</summary>
      <table>
        <caption class="sr-only">{caption}</caption>
        <thead><tr><th scope="col" /> {series.map(s => <th scope="col">{s.name}</th>)}{extra && <th scope="col">{extra.name}</th>}</tr></thead>
        <tbody>
          {labels.map((l, i) => (
            <tr>
              <th scope="row">{l}</th>
              {series.map(s => <td>{formatINR(s.values[i])}</td>)}
              {extra && <td>{formatINR(extra.values[i])}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/**
 * Vertical bars per period: grouped (side by side) or stacked.
 * Tap a period to see its values in the readout above the plot.
 */
export function BarChart({ labels, fullLabels, series, stacked, caption, readoutExtra }: {
  labels: string[];
  fullLabels?: string[];
  series: Series[];
  stacked?: boolean;
  caption: string;
  /** Extra line per period in the readout and table (e.g. Saved = income − spent). */
  readoutExtra?: { name: string; values: number[] };
}) {
  const [sel, setSel] = useState<number | null>(null);
  const W = 340, H = 170, padL = 40, padB = 22, padT = 8;
  const plotW = W - padL - 4, plotH = H - padT - padB;
  const n = labels.length;
  const totals = labels.map((_, i) => (stacked ? series.reduce((s, x) => s + Math.max(0, x.values[i]), 0) : Math.max(...series.map(x => x.values[i]))));
  const max = niceMax(Math.max(...totals, 0));
  const y = (v: number) => padT + plotH - (Math.max(0, v) / max) * plotH;
  const slot = plotW / n;
  const groupW = Math.min(slot * 0.72, stacked ? 22 : 30);
  const barW = stacked ? groupW : Math.max(3, (groupW - 2 * (series.length - 1)) / series.length);
  const ticks = [0, max / 2, max];
  const shown = sel ?? n - 1;
  const every = Math.ceil(n / 7); // thin out x labels on narrow screens

  return (
    <figure class="chart">
      <div class="readout" aria-live="polite">
        <b>{(fullLabels ?? labels)[shown]}</b>
        {series.map(s => <span><i style={{ background: s.color }} />{s.name} {formatINR(s.values[shown])}</span>)}
        {readoutExtra && <span>{readoutExtra.name} {formatINR(readoutExtra.values[shown])}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={caption}>
        {ticks.map(t => (
          <g>
            <line x1={padL} x2={W - 4} y1={y(t)} y2={y(t)} class={t === 0 ? 'axis' : 'grid'} />
            <text x={padL - 6} y={y(t) + 4} class="tick" text-anchor="end">{compactINR(t)}</text>
          </g>
        ))}
        {labels.map((l, i) => {
          const gx = padL + i * slot + (slot - groupW) / 2;
          let acc = 0;
          return (
            <g class={`bar-group ${sel === i ? 'on' : ''} ${sel !== null && sel !== i ? 'dim' : ''}`}>
              {series.map((s, k) => {
                const v = Math.max(0, s.values[i]);
                if (stacked) {
                  const top = y(acc + v), h = y(acc) - top;
                  acc += v;
                  // 2px surface gap between stacked segments
                  const gap = k > 0 && h > 2 ? 2 : 0;
                  return <path d={barPath(gx, top, groupW, h - gap, k === series.length - 1 || !series.slice(k + 1).some(x => x.values[i] > 0) ? 4 : 0)} fill={s.color} />;
                }
                const x = gx + k * (barW + 2);
                return <path d={barPath(x, y(v), barW, y(0) - y(v))} fill={s.color} />;
              })}
              {i % every === 0 || i === n - 1 ? <text x={padL + i * slot + slot / 2} y={H - 6} class="tick" text-anchor="middle">{l}</text> : null}
              {/* hit target larger than the bars */}
              <rect x={padL + i * slot} y={padT} width={slot} height={plotH + padB} fill="transparent"
                onClick={() => setSel(sel === i ? null : i)} />
            </g>
          );
        })}
      </svg>
      <Legend series={series} />
      <TableView caption={caption} labels={fullLabels ?? labels} series={series} extra={readoutExtra} />
    </figure>
  );
}

/** Ranked horizontal bars (one hue: length carries the magnitude). */
export function RankBars({ items, total, href }: {
  items: { label: string; value: number }[]; total: number; href?: (label: string) => string;
}) {
  const max = Math.max(...items.map(i => i.value), 1);
  if (!items.length) return <p class="empty">No spending in this period.</p>;
  return (
    <ul class="rank">
      {items.map(i => {
        const body = (
          <>
            <span class="rank-label">{i.label}</span>
            <span class="rank-value">{formatINR(i.value)} <small class="muted">{total ? Math.round((i.value / total) * 100) : 0}%</small></span>
            <span class="rank-track"><span class="rank-bar" style={{ width: `${(i.value / max) * 100}%` }} /></span>
          </>
        );
        return <li>{href ? <a href={href(i.label)}>{body}</a> : body}</li>;
      })}
    </ul>
  );
}

/** One horizontal bar split into parts, with legend values. */
export function SplitChart({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  if (!total) return <p class="empty">No spending in this period.</p>;
  return (
    <div class="splitchart">
      <div class="splitchart-bar" role="img" aria-label={parts.map(p => `${p.label} ${formatINR(p.value)}`).join(', ')}>
        {parts.filter(p => p.value > 0).map(p => <span style={{ flexGrow: String(p.value), background: p.color }} />)}
      </div>
      <ul class="legend vertical">
        {parts.map(p => (
          <li><i style={{ background: p.color }} />{p.label}<span class="legend-val">{formatINR(p.value)} <small class="muted">{Math.round((p.value / total) * 100)}%</small></span></li>
        ))}
      </ul>
    </div>
  );
}

const LEVEL: Record<BudgetLevel, { icon: string; label: string }> = {
  within: { icon: '✓', label: 'Within budget' },
  near: { icon: '!', label: 'Near limit' },
  over: { icon: '✕', label: 'Over budget' },
};

/** Budget progress: status colour always paired with an icon and a label. */
export function BudgetBar({ spent, budget, status, children }: { spent: number; budget: number; status: BudgetLevel; children?: ComponentChildren }) {
  const pct = budget ? spent / budget : 0;
  const s = LEVEL[status];
  return (
    <div class={`budget ${status}`}>
      <div class="budget-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)} aria-label={s.label}>
        <span class="budget-fill" style={{ width: `${Math.min(100, pct * 100)}%` }} />
      </div>
      <div class="budget-meta">
        <span class="status-chip"><b aria-hidden="true">{s.icon}</b>{s.label}</span>
        <span>{formatINR(spent)} of {formatINR(budget)} · {Math.round(pct * 100)}%</span>
        {children}
      </div>
    </div>
  );
}

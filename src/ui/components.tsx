import type { ComponentChildren } from 'preact';
import { useLocation } from 'preact-iso';
import { formatINR } from '../lib/money';
import { toastMsg } from '../state';

export function Header({ title, back, action }: { title: string; back?: boolean; action?: ComponentChildren }) {
  return (
    <header class="top">
      {back && <button class="icon-btn" aria-label="Back" onClick={() => history.back()}>←</button>}
      <h1>{title}</h1>
      <div class="top-action">{action}</div>
    </header>
  );
}

export function Money({ value, signed, class: cls = '' }: { value: number; signed?: boolean; class?: string }) {
  const tone = signed ? (value > 0 ? 'pos' : value < 0 ? 'neg' : '') : '';
  const text = signed && value > 0 ? `+${formatINR(value)}` : formatINR(value);
  return <span class={`money ${tone} ${cls}`}>{text}</span>;
}

export function Card({ children, class: cls = '', onClick }: { children: ComponentChildren; class?: string; onClick?: () => void }) {
  return <div class={`card ${cls} ${onClick ? 'tappable' : ''}`} onClick={onClick}>{children}</div>;
}

/**
 * Labelled form field. Use `group` when the content is several controls
 * (chips, multiple inputs): a <label> would forward taps to the first one.
 */
export function Field({ label, children, hint, group }: { label: string; children: ComponentChildren; hint?: string; group?: boolean }) {
  const inner = (
    <>
      <span class="field-label">{label}</span>
      {children}
      {hint && <span class="field-hint">{hint}</span>}
    </>
  );
  return group
    ? <div class="field" role="group" aria-label={label}>{inner}</div>
    : <label class="field">{inner}</label>;
}

export interface ChipOption<T extends string> { value: T; label: string; color?: string }

export function Chips<T extends string>({ options, value, onChange, wrap }: {
  options: ChipOption<T>[]; value: T | undefined; onChange: (v: T) => void; wrap?: boolean;
}) {
  return (
    <div class={`chips ${wrap ? 'wrap' : ''}`} role="radiogroup">
      {options.map(o => (
        <button
          type="button" role="radio" aria-checked={o.value === value}
          class={`chip ${o.value === value ? 'on' : ''}`}
          style={o.color && o.value === value ? { background: o.color, borderColor: o.color } : undefined}
          onClick={() => onChange(o.value)}
        >{o.label}</button>
      ))}
    </div>
  );
}

export function Select<T extends string>({ value, onChange, options, placeholder }: {
  value: T | ''; onChange: (v: T) => void; options: { value: T; label: string }[]; placeholder?: string;
}) {
  return (
    <select class="input" value={value} onChange={e => onChange((e.target as HTMLSelectElement).value as T)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map(o => <option value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Empty({ children }: { children: ComponentChildren }) {
  return <p class="empty">{children}</p>;
}

/** Proportional owner split bar. */
export function SplitBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const pos = parts.filter(p => p.value > 0);
  const total = pos.reduce((s, p) => s + p.value, 0);
  if (!total) return null;
  return (
    <div class="split">
      <div class="split-bar">
        {pos.map(p => <span style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={p.label} />)}
      </div>
      <ul class="split-legend">
        {parts.map(p => (
          <li><i style={{ background: p.color }} />{p.label}<Money value={p.value} /></li>
        ))}
      </ul>
    </div>
  );
}

export function Toast() {
  return toastMsg.value ? <div class="toast" role="status">{toastMsg.value}</div> : null;
}

const NAV: [string, string, string][] = [
  ['/', 'Home', '⌂'], ['/txns', 'Activity', '≡'], ['/add', 'Add', '+'], ['/accounts', 'Accounts', '▤'], ['/more', 'More', '⋯'],
];

export function BottomNav() {
  const { path } = useLocation();
  const active = (p: string) => (p === '/' ? path === '/' : path.startsWith(p));
  // The add/edit form is a full-screen task: no tab bar (it would float over the form and keyboard).
  if (path === '/add' || path.startsWith('/txn/')) return null;
  return (
    <nav class="bottom-nav">
      {NAV.map(([href, label, icon]) => (
        <a href={href} class={`${active(href) ? 'on' : ''} ${href === '/add' ? 'fab' : ''}`} aria-label={label}>
          <span class="nav-icon">{icon}</span>
          {href !== '/add' && <span class="nav-label">{label}</span>}
        </a>
      ))}
    </nav>
  );
}

/** Value of an input/textarea/select from its event. */
export const val = (e: Event) => (e.currentTarget as HTMLInputElement).value;

import { cloneElement, isValidElement, useId, useState, type ReactElement, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Clock,
  Copy,
  LoaderCircle,
  type LucideIcon,
} from 'lucide-react';
import { HubError } from '../lib/hub-api';

// Shared pieces of the control plane. Two rules hold everywhere in the hub:
//   • depth is a border (#2a2a2a → #3a3a3a), never a shadow;
//   • a state always reads the same way, so `Pill`, `Dot` and `StatusPill`
//     are the only places a colour is allowed to mean something.

export const money = (value: number, digits = 0) =>
  new Intl.NumberFormat('ro-RO', {
    style: 'currency',
    currency: 'RON',
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(value);

export const shortMoney = (value: number) => {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
};

export const day = (value: number | null | undefined) =>
  value ? new Date(value).toLocaleDateString('ro-RO') : '—';

export const dateTime = (value: number | null | undefined) =>
  value ? new Date(value).toLocaleString('ro-RO') : '—';

export const ago = (value: number | null | undefined) => {
  if (!value) return 'niciodată';
  const minutes = Math.round((Date.now() - value) / 60000);
  if (minutes < 2) return 'chiar acum';
  if (minutes < 60) return `acum ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `acum ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `acum ${days} z`;
  return day(value);
};

export const errorText = (error: unknown) =>
  error instanceof HubError
    ? error.message
    : 'Operațiunea nu a putut fi finalizată.';

// -------------------------------------------------------------- surfaces

export function Panel({
  title,
  description,
  actions,
  children,
  className = '',
  bodyClassName = '',
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`waas-card min-w-0 ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 space-y-0.5">
            {title && <h2 className="text-[15px] font-semibold text-white">{title}</h2>}
            {description && <p className="text-xs text-[#8b8b8b]">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={`min-w-0 p-4 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export const Eyebrow = ({ children }: { children: ReactNode }) => (
  <p className="waas-label">{children}</p>
);

export function Loading({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-[#9ca3af]">
      <LoaderCircle size={15} className="animate-spin text-accent" /> {label}
    </p>
  );
}

export const LoadError = ({ error }: { error: unknown }) =>
  error ? (
    <p
      role="alert"
      className="rounded-lg border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad"
    >
      {errorText(error)}
    </p>
  ) : null;

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="rounded-lg border border-dashed border-line-strong bg-raised/40 px-4 py-6 text-center text-sm text-[#8b8b8b]">
    {children}
  </p>
);

// ---------------------------------------------------------------- buttons

type Tone = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';

export const buttonClass = (tone: Tone = 'secondary', size: 'sm' | 'md' = 'md') => {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none';
  const sizes = {
    sm: 'px-2.5 py-1.5 text-[11px]',
    md: 'px-3 py-2 text-xs',
  };
  const tones: Record<Tone, string> = {
    primary:
      'bg-accent text-[#1a1a1a] hover:bg-accent-bright disabled:hover:bg-accent',
    secondary:
      'border border-line-soft bg-raised text-[#d7d7d7] hover:border-[#4a4a4a] hover:bg-[#2f2f2f] hover:text-white',
    ghost:
      'border border-transparent text-[#9ca3af] hover:bg-raised hover:text-white',
    danger:
      'border border-bad/30 bg-bad/10 text-bad hover:border-bad/50 hover:bg-bad/15',
    success:
      'border border-ok/30 bg-ok/10 text-ok hover:border-ok/50 hover:bg-ok/15',
  };
  return `${base} ${sizes[size]} ${tones[tone]}`;
};

export function Button({
  children,
  onClick,
  disabled,
  tone = 'secondary',
  size = 'md',
  href,
  testId,
  title,
  type = 'button',
  target,
  ariaLabel,
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: Tone;
  size?: 'sm' | 'md';
  href?: string;
  testId?: string;
  title?: string;
  type?: 'button' | 'submit';
  target?: string;
  ariaLabel?: string;
  className?: string;
}) {
  const classes = `${buttonClass(tone, size)} ${className}`;
  // A disabled link is not a thing: it renders as a disabled button so the
  // reason (title) is still reachable and the action cannot fire.
  return href && !disabled ? (
    <a
      href={href}
      className={classes}
      title={title}
      aria-label={ariaLabel}
      data-testid={testId}
      target={target}
      rel={target === '_blank' ? 'noreferrer' : undefined}
    >
      {children}
    </a>
  ) : (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      data-testid={testId}
      className={classes}
    >
      {children}
    </button>
  );
}

export function CopyButton({ value, label = 'Copiază' }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      title="Copiază în clipboard"
      onClick={() => {
        void navigator.clipboard
          .writeText(value)
          .then(() => {
            setDone(true);
            window.setTimeout(() => setDone(false), 2000);
          })
          .catch(() => setDone(false));
      }}
    >
      {done ? <CheckCircle2 size={12} className="text-ok" /> : <Copy size={12} />}
      {done ? 'Copiat' : label}
    </Button>
  );
}

// ---------------------------------------------------------------- states

export const Dot = ({
  tone,
}: {
  tone: 'ok' | 'warn' | 'bad' | 'muted';
}) => {
  const tones = { ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad', muted: 'bg-[#666666]' };
  return <span aria-hidden className={`inline-block size-1.5 rounded-full ${tones[tone]}`} />;
};

export function Pill({
  tone = 'muted',
  children,
  dot = true,
}: {
  tone?: 'ok' | 'warn' | 'bad' | 'muted' | 'accent';
  children: ReactNode;
  dot?: boolean;
}) {
  const tones = {
    ok: 'bg-ok/10 text-ok border-ok/20',
    warn: 'bg-warn/10 text-warn border-warn/20',
    bad: 'bg-bad/10 text-bad border-bad/20',
    muted: 'bg-[#2a2a2a] text-[#9ca3af] border-[#3a3a3a]',
    accent: 'bg-accent/15 text-accent border-accent/25',
  };
  const dots = { ok: 'ok', warn: 'warn', bad: 'bad', muted: 'muted', accent: 'warn' } as const;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] whitespace-nowrap ${tones[tone]}`}
    >
      {dot && <Dot tone={dots[tone]} />}
      {children}
    </span>
  );
}

export function IconTile({
  icon: Icon,
  tone = 'muted',
  size = 32,
}: {
  icon: LucideIcon;
  tone?: 'accent' | 'ok' | 'bad' | 'muted';
  size?: number;
}) {
  const tones = {
    accent: 'border-accent/25 bg-accent/10 text-accent',
    ok: 'border-ok/25 bg-ok/10 text-ok',
    bad: 'border-bad/25 bg-bad/10 text-bad',
    muted: 'border-line-soft bg-raised text-[#9ca3af]',
  };
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-lg border ${tones[tone]}`}
      style={{ width: size, height: size }}
    >
      <Icon size={Math.round(size * 0.48)} />
    </span>
  );
}

// A field is a label above a dark input; the same shape everywhere, so a form
// and a filter never drift apart.
export const fieldClass =
  'w-full rounded-lg border border-line-soft bg-[#1e1e1e] px-3 py-2 text-sm text-white placeholder:text-[#666666] outline-none transition-colors duration-200 hover:border-[#4a4a4a] focus:border-accent disabled:cursor-not-allowed disabled:opacity-60';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  // The label is wired with htmlFor/aria-describedby instead of wrapping the
  // control: a hint rendered inside a <label> becomes part of the field's
  // accessible name ("Domeniu Hostname-ul exact…"), which is not what a screen
  // reader should announce.
  const id = useId(),
    hintId = `${id}-hint`;
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        id,
        'aria-describedby': hint ? hintId : undefined,
      })
    : children;
  return (
    <div className="block space-y-1.5">
      <label htmlFor={id} className="waas-label block">
        {label}
      </label>
      {control}
      {hint && (
        <span id={hintId} className="block text-[11px] text-[#7a7a7a]">
          {hint}
        </span>
      )}
    </div>
  );
}

// ------------------------------------------------------------- sparkline

// Five bars, two of them dimmed: the youngest value reads as the last bar, so
// the eye lands on "now" without a legend.
export function Sparkline({
  values,
  tone = 'accent',
}: {
  values: number[];
  tone?: 'accent' | 'ok' | 'bad';
}) {
  const bars = values.length ? values.slice(-5) : [1, 1, 1, 1, 1];
  const max = Math.max(...bars, 1);
  const colours = { accent: '#e8822a', ok: '#4ade80', bad: '#f87171' };
  return (
    <div className="flex h-10 items-end gap-0.5" aria-hidden>
      {bars.map((value, index) => {
        const dim = index < bars.length - 3;
        return (
          <span
            key={index}
            className="w-1.5 rounded-sm transition-all duration-300"
            style={{
              height: `${Math.max(18, Math.round((value / max) * 100))}%`,
              backgroundColor: colours[tone],
              opacity: dim ? 0.4 : 1,
            }}
          />
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- telemetry

export const AlertTypeIcon = ({ type }: { type: string }) => {
  const icon =
    type.includes('ssl') || type.includes('licen')
      ? AlertTriangle
      : type.includes('ping') || type.includes('uptime')
        ? Clock
        : CircleDot;
  return <IconTile icon={icon} tone="bad" size={28} />;
};

export function ConfirmBar({
  question,
  detail,
  confirmLabel,
  onConfirm,
  onCancel,
  tone = 'danger',
}: {
  question: string;
  detail?: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  tone?: 'danger' | 'primary';
}) {
  return (
    <div
      role="alertdialog"
      aria-label={question}
      className="flex flex-wrap items-center gap-3 rounded-lg border border-line-soft bg-raised px-3 py-2.5"
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-white">{question}</p>
        {detail && <p className="text-[11px] text-[#8b8b8b]">{detail}</p>}
      </div>
      <Button size="sm" tone={tone} onClick={onConfirm} testId="confirm-action">
        {confirmLabel}
      </Button>
      <Button size="sm" tone="ghost" onClick={onCancel}>
        Renunță
      </Button>
    </div>
  );
}

import type { ButtonHTMLAttributes, ReactNode } from 'react';

/** Small shared UI primitives for the terminal-style dark theme. */

export type BadgeTone = 'neutral' | 'accent' | 'amber' | 'sky' | 'violet' | 'danger';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'border-term-border bg-term-raised text-term-muted',
  accent: 'border-term-accent/40 bg-term-accent/10 text-term-accent',
  amber: 'border-term-user/40 bg-term-user/10 text-term-user',
  sky: 'border-sky-400/40 bg-sky-400/10 text-sky-300',
  violet: 'border-violet-400/40 bg-violet-400/10 text-violet-300',
  danger: 'border-term-danger/40 bg-term-danger/10 text-term-danger',
};

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] leading-none ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

export function trackTone(track: string): BadgeTone {
  switch (track) {
    case 'SYSTEM_DESIGN':
      return 'accent';
    case 'LANGUAGE_RUNTIME':
      return 'amber';
    case 'OPERATING_SYSTEMS':
      return 'sky';
    case 'DATABASES':
      return 'violet';
    default:
      return 'neutral';
  }
}

export function sessionStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'IN_PROGRESS':
      return 'accent';
    case 'COMPLETED':
      return 'sky';
    case 'PAUSED':
      return 'amber';
    case 'ABORTED':
    case 'FAILED':
      return 'danger';
    default:
      return 'neutral';
  }
}

type ButtonVariant = 'primary' | 'ghost' | 'danger';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'border-term-accent/50 bg-term-accent/15 text-term-accent hover:bg-term-accent/25',
  ghost: 'border-term-border bg-term-panel text-zinc-300 hover:border-zinc-500 hover:text-zinc-100',
  danger: 'border-term-danger/50 bg-term-danger/10 text-term-danger hover:bg-term-danger/20',
};

export function Button({
  variant = 'ghost',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${BUTTON_VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs text-term-muted" role="status" aria-live="polite">
      <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-term-border border-t-term-accent" aria-hidden="true" />
      {label}
    </span>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-[11px] uppercase tracking-wider text-term-muted">
        {label}
      </label>
      {children}
      {hint !== undefined && hint !== null && error === undefined && error !== '' ? (
        <p className="text-[11px] text-term-muted">{hint}</p>
      ) : null}
      {error !== undefined && error !== null && error !== '' ? (
        <p className="text-[11px] text-term-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function ErrorBanner({ title, detail }: { title: string; detail?: string | null }) {
  return (
    <div className="rounded border border-term-danger/40 bg-term-danger/10 px-3 py-2 text-xs text-term-danger" role="alert">
      <p className="font-semibold">{title}</p>
      {detail !== null && detail !== undefined && detail.length > 0 ? <p className="mt-0.5 text-term-danger/80">{detail}</p> : null}
    </div>
  );
}

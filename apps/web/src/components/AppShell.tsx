import { useEffect, useState, type ReactNode } from 'react';
import { api, type HealthPayload } from '../lib/api';
import { Badge } from './ui';

export type ViewKey = 'dashboard' | 'chat' | 'providers';

const NAV_ITEMS: Array<{ key: ViewKey; label: string }> = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'chat', label: 'Interview' },
  { key: 'providers', label: 'Providers' },
];

function HealthDot(): ReactNode {
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [reachable, setReachable] = useState(true);

  useEffect(() => {
    let alive = true;
    const poll = async (): Promise<void> => {
      try {
        const payload = await api.health();
        if (alive) {
          setHealth(payload);
          setReachable(true);
        }
      } catch {
        if (alive) {
          setReachable(false);
        }
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!reachable) {
    return (
      <Badge tone="danger">
        <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-term-danger" aria-hidden="true" />
        API offline
      </Badge>
    );
  }
  return (
    <Badge tone={health?.db.ok === true ? 'accent' : 'danger'}>
      <span
        className={`mr-1 inline-block h-1.5 w-1.5 rounded-full ${health?.db.ok === true ? 'bg-term-accent' : 'bg-term-danger'}`}
        aria-hidden="true"
      />
      API {health?.db.ok === true ? `online · ${health.db.journalMode ?? '?'} · ${health.db.latencyMs}ms` : 'degraded'}
    </Badge>
  );
}

export function AppShell({
  view,
  onNavigate,
  chatEnabled,
  children,
}: {
  view: ViewKey;
  onNavigate: (view: ViewKey) => void;
  chatEnabled: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-term-border bg-term-panel">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-3 px-4 py-3">
          <p className="text-sm font-semibold tracking-tight text-zinc-50">
            <span className="text-term-accent">›_</span> MockForge
            <span className="ml-2 hidden text-[11px] font-normal text-term-muted sm:inline">technical interview studio</span>
          </p>
          <nav className="ml-auto flex items-center gap-1" aria-label="Main navigation">
            {NAV_ITEMS.map((item) => {
              const disabled = item.key === 'chat' && !chatEnabled;
              const active = view === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={disabled}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    if (!disabled) {
                      onNavigate(item.key);
                    }
                  }}
                  className={`rounded border px-3 py-1.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    active
                      ? 'border-term-accent/50 bg-term-accent/15 text-term-accent'
                      : 'border-transparent text-zinc-400 hover:border-term-border hover:text-zinc-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
          <HealthDot />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-5">{children}</main>
      <footer className="border-t border-term-border px-4 py-3 text-center text-[11px] text-term-muted">
        Local-first · self-hosted · zero telemetry · all data stays on this machine
      </footer>
    </div>
  );
}

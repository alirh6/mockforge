import { useCallback, useEffect, useState } from 'react';
import { AppShell, type ViewKey } from './components/AppShell';
import { ChatView } from './components/ChatView';
import { DashboardView } from './components/DashboardView';
import { ProviderSettingsView } from './components/ProviderSettingsView';

/** Minimal hash router — zero dependencies, local-first. */

function viewFromHash(hash: string): ViewKey {
  if (hash.startsWith('#/chat')) return 'chat';
  if (hash.startsWith('#/providers')) return 'providers';
  return 'dashboard';
}

export function App() {
  const [view, setView] = useState<ViewKey>(() => viewFromHash(window.location.hash));
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  useEffect(() => {
    const onHashChange = (): void => {
      setView(viewFromHash(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  const navigate = useCallback((next: ViewKey): void => {
    window.location.hash = `#/${next}`;
    setView(next);
  }, []);

  const openSession = useCallback(
    (sessionId: string): void => {
      setActiveSessionId(sessionId);
      navigate('chat');
    },
    [navigate],
  );

  return (
    <AppShell view={view} onNavigate={navigate} chatEnabled={activeSessionId !== null}>
      {view === 'dashboard' ? <DashboardView onOpenSession={openSession} /> : null}
      {view === 'chat' ? (
        activeSessionId !== null ? (
          <ChatView sessionId={activeSessionId} onBack={() => navigate('dashboard')} />
        ) : (
          <p className="rounded border border-term-border bg-term-panel px-3 py-2 text-xs text-term-muted">
            No interview selected. Open one from the dashboard.
          </p>
        )
      ) : null}
      {view === 'providers' ? <ProviderSettingsView /> : null}
    </AppShell>
  );
}

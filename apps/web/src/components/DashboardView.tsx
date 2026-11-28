import { DIFFICULTIES, type Difficulty } from '@mockforge/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import type { SessionSummary, TopicSummary } from '../types';
import { Badge, Button, ErrorBanner, Spinner, sessionStatusTone, trackTone } from './ui';

/**
 * Interview dashboard: pick a drill from the seeded topic bank, launch a
 * session, and manage existing sessions. Everything reads from the local
 * API — no external services.
 */

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DashboardView({ onOpenSession }: { onOpenSession: (sessionId: string) => void }) {
  const [topics, setTopics] = useState<TopicSummary[] | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('SENIOR');
  const [creating, setCreating] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Guards every async state update: results of in-flight requests must never
  // reach state after the component has unmounted (Finding B hardening).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const [topicList, sessionList] = await Promise.all([api.listTopics(), api.listSessions()]);
      if (!mountedRef.current) {
        return;
      }
      setTopics(topicList);
      setSessions(sessionList);
      setLoadError(null);
    } catch (cause) {
      if (!mountedRef.current) {
        return;
      }
      setLoadError(cause instanceof ApiError ? cause.message : 'Failed to load dashboard data.');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectedTopic = topics?.find((topic) => topic.slug === selectedSlug) ?? null;

  useEffect(() => {
    if (selectedTopic !== null) {
      setDifficulty(selectedTopic.difficulty);
    }
  }, [selectedTopic]);

  const startDrill = async (): Promise<void> => {
    if (selectedTopic === null || creating) {
      return;
    }
    setCreating(true);
    setActionError(null);
    try {
      const session = await api.createSession({ topicSlug: selectedTopic.slug, difficulty });
      onOpenSession(session.id);
    } catch (cause) {
      setActionError(cause instanceof ApiError ? cause.message : 'Failed to create the session.');
    } finally {
      setCreating(false);
    }
  };

  const finishSession = async (id: string): Promise<void> => {
    setActionError(null);
    try {
      await api.finishSession(id, 'COMPLETED');
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof ApiError ? cause.message : 'Failed to finish the session.');
    }
  };

  if (topics === null || sessions === null) {
    return loadError !== null ? (
      <ErrorBanner title="Dashboard unavailable" detail={loadError} />
    ) : (
      <Spinner label="Loading dashboard…" />
    );
  }

  const activeSessions = sessions.filter((session) => session.status === 'CREATED' || session.status === 'IN_PROGRESS');
  const pastSessions = sessions.filter((session) => activeSessions.every((active) => active.id !== session.id));

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="drill-library-heading">
        <div className="mb-3 flex items-baseline justify-between">
          <h1 id="drill-library-heading" className="text-sm font-semibold text-zinc-50">
            Drill library <span className="text-term-muted">· {topics.length} scenarios</span>
          </h1>
          {selectedTopic !== null ? (
            <p className="text-[11px] text-term-muted">
              selected: <span className="text-term-accent">{selectedTopic.title}</span>
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {topics.map((topic) => {
            const selected = topic.slug === selectedSlug;
            return (
              <button
                key={topic.slug}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setSelectedSlug(topic.slug);
                  setActionError(null);
                }}
                className={`flex h-full flex-col gap-2 rounded border p-3 text-left transition-colors ${
                  selected
                    ? 'border-term-accent/60 bg-term-accent/5'
                    : 'border-term-border bg-term-panel hover:border-zinc-500'
                }`}
              >
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={trackTone(topic.track)}>{topic.track.replaceAll('_', ' ')}</Badge>
                  <Badge tone="neutral">{topic.difficulty}</Badge>
                  <Badge tone="neutral">~{topic.estimatedMinutes}m</Badge>
                </span>
                <span className="text-xs font-semibold leading-snug text-zinc-50">{topic.title}</span>
                <span className="text-[11.5px] leading-snug text-term-muted">{topic.description}</span>
                <span className="mt-auto flex flex-wrap gap-1 pt-1">
                  {/* Defensive: the API contract guarantees string[], but a
                      malformed payload must never crash the dashboard. */}
                  {(Array.isArray(topic.tags) ? topic.tags : []).slice(0, 4).map((tag) => (
                    <span key={tag} className="rounded bg-term-raised px-1.5 py-0.5 text-[10px] text-term-muted">
                      {tag}
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
        </div>

        {selectedTopic !== null ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded border border-term-accent/40 bg-term-accent/5 p-3">
            <label htmlFor="difficulty-select" className="text-[11px] uppercase tracking-wider text-term-muted">
              Difficulty
            </label>
            <select
              id="difficulty-select"
              value={difficulty}
              onChange={(event) => setDifficulty(event.target.value as Difficulty)}
              className="rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
            >
              {DIFFICULTIES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <Button variant="primary" onClick={() => void startDrill()} disabled={creating}>
              {creating ? 'Starting…' : '▶ Start drill'}
            </Button>
            <p className="text-[11px] text-term-muted">
              Opens an SSE interview session with an immutable snapshot of this drill.
            </p>
          </div>
        ) : null}

        {actionError !== null ? <div className="mt-3"><ErrorBanner title="Action failed" detail={actionError} /></div> : null}
      </section>

      <section aria-labelledby="active-sessions-heading">
        <h2 id="active-sessions-heading" className="mb-2 text-sm font-semibold text-zinc-50">
          Active sessions <span className="text-term-muted">· {activeSessions.length}</span>
        </h2>
        {activeSessions.length === 0 ? (
          <p className="rounded border border-term-border bg-term-panel px-3 py-2 text-xs text-term-muted">
            No active interviews. Pick a drill above to start one.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {activeSessions.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center gap-2 rounded border border-term-border bg-term-panel px-3 py-2">
                <Badge tone={trackTone(session.track)}>{session.track.replaceAll('_', ' ')}</Badge>
                <Badge tone={sessionStatusTone(session.status)}>{session.status}</Badge>
                <span className="text-xs text-zinc-100">{session.topic?.title ?? 'Custom drill'}</span>
                <span className="text-[11px] text-term-muted">
                  {session.turnCount} turns · started {session.startedAt !== null ? formatDate(session.startedAt) : '—'}
                </span>
                <span className="ml-auto flex gap-1.5">
                  <Button onClick={() => onOpenSession(session.id)}>Open</Button>
                  <Button variant="primary" onClick={() => void finishSession(session.id)}>
                    Complete
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {pastSessions.length > 0 ? (
        <section aria-labelledby="past-sessions-heading">
          <h2 id="past-sessions-heading" className="mb-2 text-sm font-semibold text-zinc-50">
            History <span className="text-term-muted">· {pastSessions.length}</span>
          </h2>
          <ul className="flex flex-col gap-2">
            {pastSessions.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center gap-2 rounded border border-term-border bg-term-panel px-3 py-2 opacity-80">
                <Badge tone={trackTone(session.track)}>{session.track.replaceAll('_', ' ')}</Badge>
                <Badge tone={sessionStatusTone(session.status)}>{session.status}</Badge>
                <span className="text-xs text-zinc-300">{session.topic?.title ?? 'Custom drill'}</span>
                <span className="text-[11px] text-term-muted">
                  score: {session.totalScore !== null ? session.totalScore.toFixed(1) : '—'} · {formatDate(session.createdAt)}
                </span>
                <span className="ml-auto">
                  <Button onClick={() => onOpenSession(session.id)}>View transcript</Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

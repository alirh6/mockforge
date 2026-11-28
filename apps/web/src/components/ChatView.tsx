import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { streamChat } from '../lib/sse';
import type { SessionDetail } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { Badge, Button, ErrorBanner, Spinner, sessionStatusTone } from './ui';

/**
 * Real-time interview studio: consumes the SSE chat stream, renders
 * interviewer turns as markdown (code blocks + mermaid diagrams), and keeps
 * the local transcript in sync with the server after each exchange.
 */

interface Bubble {
  id: string;
  kind: 'user' | 'assistant' | 'notice';
  content: string;
  streaming?: boolean;
  error?: boolean;
  meta?: string;
}

function newId(): string {
  return crypto.randomUUID();
}

function toBubbles(session: SessionDetail): Bubble[] {
  const out: Bubble[] = [];
  for (const turn of session.turns) {
    if (turn.role === 'SYSTEM') {
      out.push({ id: turn.id, kind: 'notice', content: turn.transcript });
      continue;
    }
    const usage = turn.payload?.tokenUsage;
    out.push({
      id: turn.id,
      kind: turn.role === 'USER' ? 'user' : 'assistant',
      content: turn.transcript,
      meta:
        usage !== undefined
          ? `↑${usage.promptTokens} ↓${usage.completionTokens} tokens${turn.payload?.usageEstimated === true ? ' (est.)' : ''}${
              turn.payload?.model !== undefined ? ` · ${turn.payload.model}` : ''
            }`
          : undefined,
    });
  }
  return out;
}

export function ChatView({ sessionId, onBack }: { sessionId: string; onBack: () => void }) {
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [finishInfo, setFinishInfo] = useState<{ status: string; score: number | null } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Transcript seeding guard: bubbles are seeded from persisted turns exactly
  // once per session. Later session refreshes (after a live stream) update the
  // header/metadata WITHOUT resetting the transcript — otherwise the refresh
  // following every SSE stream would wipe streamed deltas and error notices.
  const bubblesSeededForRef = useRef<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const detail = await api.getSession(sessionId);
      setSession(detail);
      if (bubblesSeededForRef.current !== sessionId) {
        bubblesSeededForRef.current = sessionId;
        setBubbles(toBubbles(detail));
      }
      setLoadError(null);
    } catch (cause) {
      setLoadError(cause instanceof ApiError ? cause.message : 'Failed to load the session.');
    }
  }, [sessionId]);

  useEffect(() => {
    bubblesSeededForRef.current = null;
    setBubbles([]);
    setSession(null);
    setLoadError(null);
    setFinishInfo(null);
    void refresh();
    // Abort any in-flight stream when the view unmounts so the backend's
    // upstream generator is released and no orphaned stream keeps running.
    return () => {
      abortRef.current?.abort();
    };
  }, [refresh]);

  useEffect(() => {
    const container = scrollRef.current;
    if (container !== null) {
      container.scrollTop = container.scrollHeight;
    }
  }, [bubbles]);

  const send = useCallback(
    async (message: string | null): Promise<void> => {
      if (streaming || session === null) {
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);
      setLoadError(null);

      const placeholderId = newId();
      if (message !== null) {
        setBubbles((current) => [...current, { id: newId(), kind: 'user', content: message }]);
      }
      setBubbles((current) => [...current, { id: placeholderId, kind: 'assistant', content: '', streaming: true }]);

      let completed = false;
      await streamChat(
        sessionId,
        message === null ? {} : { message },
        {
          onEvent: (event) => {
            switch (event.type) {
              case 'delta': {
                setBubbles((current) =>
                  current.map((bubble) => (bubble.id === placeholderId ? { ...bubble, content: bubble.content + event.text } : bubble)),
                );
                break;
              }
              case 'status': {
                const label = event.event === 'failover' ? 'Provider failover' : 'Config skipped';
                setBubbles((current) => [
                  ...current,
                  { id: newId(), kind: 'notice', content: `${label}: ${event.label} (${event.reason})` },
                ]);
                break;
              }
              case 'done': {
                completed = true;
                setBubbles((current) =>
                  current.map((bubble) =>
                    bubble.id === placeholderId
                      ? {
                          ...bubble,
                          streaming: false,
                          meta: `↑${event.usage.promptTokens} ↓${event.usage.completionTokens} tokens${
                            event.usageEstimated ? ' (est.)' : ''
                          }${event.model !== null ? ` · ${event.model}` : ''}`,
                        }
                      : bubble,
                  ),
                );
                break;
              }
              case 'error': {
                setBubbles((current) =>
                  current.map((bubble) => (bubble.id === placeholderId ? { ...bubble, streaming: false, error: true } : bubble)),
                );
                setBubbles((current) => [
                  ...current,
                  { id: newId(), kind: 'notice', error: true, content: `${event.code}: ${event.message}` },
                ]);
                break;
              }
            }
          },
        },
        controller.signal,
      );

      if (!completed) {
        setBubbles((current) => current.map((bubble) => (bubble.id === placeholderId ? { ...bubble, streaming: false } : bubble)));
      }
      setStreaming(false);
      abortRef.current = null;
      await refresh();
    },
    [refresh, session, sessionId, streaming],
  );

  const finish = async (status: 'COMPLETED' | 'ABORTED'): Promise<void> => {
    try {
      const finished = await api.finishSession(sessionId, status);
      if (finished.evaluationStatus !== null) {
        setFinishInfo({ status: finished.evaluationStatus, score: finished.evaluationScore });
      }
      await refresh();
    } catch (cause) {
      setLoadError(cause instanceof ApiError ? cause.message : 'Failed to update the session.');
    }
  };

  const canInteract = session !== null && (session.status === 'CREATED' || session.status === 'IN_PROGRESS');
  const isOpening = session !== null && session.turns.length === 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onBack}>← Dashboard</Button>
        {session !== null ? (
          <>
            <Badge tone={sessionStatusTone(session.status)}>{session.status}</Badge>
            <Badge tone="accent">{session.phase.replaceAll('_', ' ')}</Badge>
            <Badge tone="neutral">{session.track.replaceAll('_', ' ')}</Badge>
            <span className="text-xs text-zinc-100">{session.topic?.title ?? 'Custom drill'}</span>
            <span className="text-[11px] text-term-muted">
              {session.meta.tokenUsage !== undefined
                ? `session tokens: ↑${session.meta.tokenUsage.promptTokens} ↓${session.meta.tokenUsage.completionTokens} across ${session.meta.tokenUsage.assistantTurns} turns${
                    session.totalScore !== null ? ` · score ${Math.round(session.totalScore)}` : ''
                  }`
                : 'no tokens yet'}
            </span>
          </>
        ) : null}
        <span className="ml-auto flex gap-1.5">
          {streaming ? (
            <Button
              variant="danger"
              onClick={() => {
                abortRef.current?.abort();
              }}
            >
              ■ Stop stream
            </Button>
          ) : null}
          {canInteract ? (
            <>
              <Button variant="primary" onClick={() => void finish('COMPLETED')}>
                Complete interview
              </Button>
              <Button variant="danger" onClick={() => void finish('ABORTED')}>
                Abort
              </Button>
            </>
          ) : null}
        </span>
      </div>

      {loadError !== null ? <ErrorBanner title="Session unavailable" detail={loadError} /> : null}
      {finishInfo !== null ? (
        <p
          className={`rounded border px-3 py-2 text-xs ${
            finishInfo.status === 'COMPLETED'
              ? 'border-term-accent/40 bg-term-accent/10 text-term-accent'
              : 'border-term-user/40 bg-term-user/10 text-term-user'
          }`}
          role="status"
        >
          {finishInfo.status === 'COMPLETED'
            ? `Structured evaluation completed${finishInfo.score !== null ? ` — overall score ${Math.round(finishInfo.score)}/100` : ''}.`
            : 'Automated evaluation could not complete (see Providers / API logs). You can retry it later.'}
        </p>
      ) : null}
      {session === null && loadError === null ? <Spinner label="Loading transcript…" /> : null}

      {session !== null ? (
        <>
          <div
            ref={scrollRef}
            role="log"
            aria-live="polite"
            aria-label="Interview transcript"
            className="flex max-h-[62vh] min-h-[40vh] flex-col gap-3 overflow-y-auto rounded border border-term-border bg-term-panel p-4"
          >
            {bubbles.length === 0 ? (
              <p className="text-xs text-term-muted">
                The transcript is empty. Send an empty message to let the interviewer open the drill.
              </p>
            ) : null}
            {bubbles.map((bubble) => {
              if (bubble.kind === 'notice') {
                return (
                  <p
                    key={bubble.id}
                    className={`self-center rounded border px-2 py-1 text-[11px] ${
                      bubble.error === true
                        ? 'border-term-danger/40 bg-term-danger/10 text-term-danger'
                        : 'border-term-border bg-term-bg text-term-muted'
                    }`}
                  >
                    {bubble.content}
                  </p>
                );
              }
              const isUser = bubble.kind === 'user';
              return (
                <div key={bubble.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                  <span className="mb-0.5 text-[10.5px] uppercase tracking-wider text-term-muted">
                    {isUser ? 'you (candidate)' : 'interviewer'}
                  </span>
                  <div
                    className={`max-w-[92%] rounded border px-3 py-2 ${
                      isUser ? 'border-term-user/40 bg-term-user/10' : 'border-term-border bg-term-bg'
                    } ${bubble.error === true ? 'border-term-danger/50' : ''}`}
                  >
                    {isUser ? (
                      <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-term-user">{bubble.content}</p>
                    ) : (
                      <MarkdownRenderer content={bubble.content} />
                    )}
                    {bubble.streaming ? (
                      <span className="mt-1 inline-block h-2 w-2 animate-pulse rounded-full bg-term-accent" aria-hidden="true" />
                    ) : null}
                    {bubble.meta !== undefined ? <p className="mt-1 text-[10.5px] text-term-muted">{bubble.meta}</p> : null}
                  </div>
                </div>
              );
            })}
          </div>

          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const text = draft.trim();
              if (isOpening) {
                setDraft('');
                void send(null);
                return;
              }
              if (text.length === 0 || !canInteract) {
                return;
              }
              setDraft('');
              void send(text);
            }}
          >
            <label htmlFor="composer" className="sr-only">
              Your answer
            </label>
            <textarea
              id="composer"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              disabled={!canInteract || streaming}
              rows={3}
              placeholder={
                !canInteract
                  ? 'This session is closed.'
                  : isOpening
                    ? 'Press Enter (or the button) to let the interviewer open the drill…'
                    : 'Answer the interviewer. Markdown supported. Enter sends, Shift+Enter for a newline.'
              }
              className="flex-1 resize-y rounded border border-term-border bg-term-bg px-3 py-2 text-[13px] text-zinc-100 placeholder:text-term-muted/60 disabled:opacity-50"
            />
            <Button
              variant="primary"
              className="h-[42px] px-4"
              disabled={!canInteract || streaming || (!isOpening && draft.trim().length === 0)}
              onClick={(event) => {
                event.currentTarget.form?.requestSubmit();
              }}
            >
              {isOpening ? '▶ Open interview' : 'Send ↵'}
            </Button>
          </form>
          {!canInteract ? (
            <p className="text-[11px] text-term-muted">
              This session is {session.status}. Scoring transcripts is handled by the assessment engine (later phase).
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

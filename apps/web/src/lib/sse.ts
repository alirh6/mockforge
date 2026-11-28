import { API_BASE } from './api';

/**
 * Client-side consumer for the chat SSE endpoint (POST + fetch streaming).
 * Parses `data:` frames with the same boundary semantics as the server-side
 * parser (LF / CRLF, comment heartbeat lines ignored, multi-line data
 * joined) and emits typed events to the caller.
 */

export interface ChatDeltaEvent {
  type: 'delta';
  text: string;
}

export interface ChatStatusEvent {
  type: 'status';
  event: string;
  configId: string;
  label: string;
  reason: string;
}

export interface ChatDoneEvent {
  type: 'done';
  turnIndex: number | null;
  usage: { promptTokens: number; completionTokens: number };
  usageEstimated: boolean;
  model: string | null;
  configId: string | null;
  label: string | null;
  sessionId: string;
}

export interface ChatErrorEvent {
  type: 'error';
  code: string;
  message: string;
  partial?: boolean;
}

export type ChatStreamEvent = ChatDeltaEvent | ChatStatusEvent | ChatDoneEvent | ChatErrorEvent;

export interface ChatStreamHandlers {
  onEvent: (event: ChatStreamEvent) => void;
}

interface Boundary {
  index: number;
  length: number;
}

function nextBoundary(buffer: string): Boundary | null {
  const lf = buffer.indexOf('\n\n');
  const crlf = buffer.indexOf('\r\n\r\n');
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    return { index: crlf, length: 4 };
  }
  if (lf !== -1) {
    return { index: lf, length: 2 };
  }
  return null;
}

function extractData(block: string): string | null {
  const dataLines: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''));
    }
  }
  if (dataLines.length === 0) {
    return null;
  }
  return dataLines.join('\n');
}

function isChatEvent(value: unknown): value is ChatStreamEvent {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const type = (value as { type?: unknown }).type;
  return type === 'delta' || type === 'status' || type === 'done' || type === 'error';
}

/** Streams one interviewer turn. Resolves when the stream ends or is aborted. */
export async function streamChat(
  sessionId: string,
  body: { message?: string },
  handlers: ChatStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/sessions/${encodeURIComponent(sessionId)}/chat/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (cause) {
    if (signal?.aborted) {
      return;
    }
    handlers.onEvent({
      type: 'error',
      code: 'NETWORK',
      message: cause instanceof Error ? cause.message : 'Could not reach the MockForge API.',
    });
    return;
  }

  if (!response.ok || response.body === null) {
    let code = `HTTP_${response.status}`;
    let message = `Stream request failed (${response.status}).`;
    try {
      const bodyJson: unknown = await response.json();
      if (typeof bodyJson === 'object' && bodyJson !== null) {
        const err = bodyJson as { code?: unknown; message?: unknown };
        if (typeof err.code === 'string') code = err.code;
        if (typeof err.message === 'string') message = err.message;
      }
    } catch {
      // non-JSON error body — keep defaults
    }
    handlers.onEvent({ type: 'error', code, message });
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const emitBlock = (block: string): void => {
    const data = extractData(block);
    if (data === null) {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return; // malformed frame — never render unvalidated content
    }
    if (isChatEvent(parsed)) {
      handlers.onEvent(parsed);
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      for (let boundary = nextBoundary(buffer); boundary !== null; boundary = nextBoundary(buffer)) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary.length);
        emitBlock(block);
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) {
      emitBlock(buffer);
    }
  } catch (cause) {
    if (signal?.aborted) {
      return;
    }
    handlers.onEvent({
      type: 'error',
      code: 'NETWORK',
      message: cause instanceof Error ? cause.message : 'Stream interrupted.',
    });
  } finally {
    reader.releaseLock();
  }
}

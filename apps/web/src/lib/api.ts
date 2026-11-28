import type { Difficulty, Track } from '@mockforge/contracts';
import type {
  FinishSessionResponse,
  LlmConfigView,
  ProbeResult,
  SessionDetail,
  SessionSummary,
  TopicSummary,
} from '../types';

/**
 * Typed API client. Base URL is relative by default (same origin / dev
 * proxy); overridable via VITE_API_BASE for exotic setups. All data stays on
 * the local machine — this client talks to nothing but the local Fastify API.
 */

export const API_BASE: string = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: Record<string, string[]> | undefined;

  constructor(status: number, code: string, message: string, fieldErrors?: Record<string, string[]>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

async function request<T>(path: string, init?: { method?: string; body?: string; signal?: AbortSignal }): Promise<T> {
  const method = init?.method ?? 'GET';
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: init?.body,
      signal: init?.signal,
    });
  } catch (cause) {
    if (init?.signal?.aborted) {
      throw new ApiError(0, 'ABORTED', 'Request aborted');
    }
    throw new ApiError(0, 'NETWORK', cause instanceof Error ? cause.message : 'Network request failed — is the API running?');
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text.length > 0) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const body = (typeof payload === 'object' && payload !== null ? payload : {}) as {
      code?: unknown;
      message?: unknown;
      details?: { fieldErrors?: Record<string, string[]> };
    };
    throw new ApiError(
      response.status,
      typeof body.code === 'string' ? body.code : `HTTP_${response.status}`,
      typeof body.message === 'string' ? body.message : `Request failed (${response.status}).`,
      body.details?.fieldErrors,
    );
  }

  return payload as T;
}

export interface CreateSessionPayload {
  topicSlug?: string;
  topicId?: string;
  scenarioPrompt?: string;
  track?: Track;
  difficulty?: Difficulty;
  mode?: 'VOICE' | 'TEXT';
  plannedTurns?: number;
  llmConfigId?: string;
}

export interface HealthPayload {
  status: string;
  uptimeMs: number;
  db: { ok: boolean; journalMode: string | null; foreignKeysEnabled: boolean | null; latencyMs: number; error: string | null };
}

export const api = {
  health: (): Promise<HealthPayload> => request<HealthPayload>('/health'),
  listTopics: (): Promise<TopicSummary[]> => request<TopicSummary[]>('/api/topics'),
  getTopic: (slug: string): Promise<TopicSummary> => request<TopicSummary>(`/api/topics/${encodeURIComponent(slug)}`),
  createSession: (body: CreateSessionPayload): Promise<SessionDetail> =>
    request<SessionDetail>('/api/sessions', { method: 'POST', body: JSON.stringify(body) }),
  listSessions: (): Promise<SessionSummary[]> => request<SessionSummary[]>('/api/sessions'),
  getSession: (id: string): Promise<SessionDetail> => request<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`),
  appendTurn: (id: string, message: string): Promise<unknown> =>
    request<unknown>(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: 'POST', body: JSON.stringify({ message }) }),
  finishSession: (id: string, status: 'COMPLETED' | 'ABORTED' | 'FAILED'): Promise<FinishSessionResponse> =>
    request<FinishSessionResponse>(`/api/sessions/${encodeURIComponent(id)}/finish`, { method: 'POST', body: JSON.stringify({ status }) }),
  listConfigs: (): Promise<LlmConfigView[]> => request<LlmConfigView[]>('/api/llm-configs'),
  createConfig: (body: unknown): Promise<LlmConfigView> =>
    request<LlmConfigView>('/api/llm-configs', { method: 'POST', body: JSON.stringify(body) }),
  updateConfig: (id: string, body: unknown): Promise<LlmConfigView> =>
    request<LlmConfigView>(`/api/llm-configs/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteConfig: (id: string): Promise<void> =>
    request<void>(`/api/llm-configs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  setDefaultConfig: (id: string): Promise<LlmConfigView> =>
    request<LlmConfigView>(`/api/llm-configs/${encodeURIComponent(id)}/default`, { method: 'POST' }),
  validateConfig: (id: string): Promise<ProbeResult> =>
    request<ProbeResult>(`/api/llm-configs/${encodeURIComponent(id)}/validate`, { method: 'POST' }),
};

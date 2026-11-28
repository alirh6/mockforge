import type { ChatMessage } from './messages';

/**
 * Token accounting. Provider-reported usage is preferred; when a provider
 * (e.g. local Ollama without stream_options) omits it, counts are estimated
 * with a documented characters-per-token heuristic and flagged `estimated`
 * so Phase 5 analytics can distinguish the two.
 */

export const CHARS_PER_TOKEN_ESTIMATE = 4;
/** Per-message structural overhead (role framing, delimiters). */
const PER_MESSAGE_OVERHEAD_TOKENS = 4;

export interface TokenUsageRecord {
  promptTokens: number;
  completionTokens: number;
  estimated: boolean;
}

export function estimateTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(text.length / CHARS_PER_TOKEN_ESTIMATE));
}

export function estimatePromptTokens(messages: ReadonlyArray<Pick<ChatMessage, 'content'>>): number {
  return messages.reduce(
    (total, message) => total + estimateTokens(message.content) + PER_MESSAGE_OVERHEAD_TOKENS,
    0,
  );
}

export function estimateCompletionTokens(text: string): number {
  return estimateTokens(text);
}

export function buildEstimatedUsage(
  messages: ReadonlyArray<Pick<ChatMessage, 'content'>>,
  completionText: string,
): TokenUsageRecord {
  return {
    promptTokens: estimatePromptTokens(messages),
    completionTokens: estimateCompletionTokens(completionText),
    estimated: true,
  };
}

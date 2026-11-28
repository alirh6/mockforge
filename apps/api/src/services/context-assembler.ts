import { estimateTokens, type ChatMessage } from '@mockforge/llm';

/**
 * Phase 4 — defensive context assembler.
 *
 * Enforces a prompt-token budget over the interview transcript while keeping
 * the system prompt (persona + drill brief + phase steering + evaluation
 * anchors) intact and the most recent turns verbatim. Older turns are
 * gracefully compacted into a structured, phase-annotated summary instead of
 * being dropped silently.
 */

export interface AssemblerTurn {
  role: 'user' | 'assistant';
  content: string;
  phase: string;
}

export interface AssembleContextInput {
  systemPrompt: string;
  /** Chronological turns (oldest first). */
  turns: readonly AssemblerTurn[];
  /** Maximum turns kept verbatim at the end of the conversation. Default 12. */
  maxRecentTurns?: number;
  /** Total token budget for the assembled prompt. Default 6000. */
  promptTokenBudget?: number;
  /** Tokens reserved for the model's completion. Default 1200. */
  completionReserveTokens?: number;
}

export interface ContextCompaction {
  compactedTurnCount: number;
  recentTurnCount: number;
  summaryText: string | null;
  estimatedPromptTokens: number;
  tokenBudget: number;
}

export interface AssembledContext {
  messages: ChatMessage[];
  compaction: ContextCompaction;
}

const PER_MESSAGE_OVERHEAD_TOKENS = 4;
const SUMMARY_ENTRY_MAX_CHARS = 200;

function messageTokens(content: string): number {
  return estimateTokens(content) + PER_MESSAGE_OVERHEAD_TOKENS;
}

function tokensOf(messages: ReadonlyArray<{ content: string }>): number {
  return messages.reduce((total, message) => total + messageTokens(message.content), 0);
}

function truncateLine(content: string, maxChars: number): string {
  const singleLine = content.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxChars) {
    return singleLine;
  }
  return `${singleLine.slice(0, maxChars - 1)}…`;
}

function buildSummary(turns: ReadonlyArray<AssemblerTurn>, startIndex: number): string {
  const entries = turns.map((turn, offset) => {
    const turnNumber = startIndex + offset + 1;
    return `[turn ${turnNumber} · ${turn.role} · ${turn.phase}] ${truncateLine(turn.content, SUMMARY_ENTRY_MAX_CHARS)}`;
  });
  return [
    `[COMPACTED EARLIER TURNS — ${turns.length} turns omitted from verbatim context.]`,
    'The drill brief, evaluation criteria and phase directives above remain authoritative. Recent turns follow verbatim.',
    ...entries,
  ].join('\n');
}

/**
 * Assembles the LLM message list. Never throws: when the budget cannot be met
 * even with a single recent turn, the system prompt + last turn are still
 * returned and `compaction.estimatedPromptTokens` reports the overflow.
 */
export function assembleInterviewContext(input: AssembleContextInput): AssembledContext {
  const maxRecentTurns = Math.max(1, input.maxRecentTurns ?? 12);
  const promptTokenBudget = Math.max(0, input.promptTokenBudget ?? 6_000);
  const completionReserveTokens = Math.max(0, input.completionReserveTokens ?? 1_200);
  const tokenBudget = Math.max(0, promptTokenBudget - completionReserveTokens);

  const systemMessage: ChatMessage = { role: 'system', content: input.systemPrompt };
  const systemTokens = messageTokens(input.systemPrompt);
  const conversationBudget = Math.max(0, tokenBudget - systemTokens);

  let recent = input.turns.slice(-maxRecentTurns).map((turn) => ({ ...turn }));
  let compacted = input.turns.slice(0, input.turns.length - recent.length);

  const recentTokens = (): number => tokensOf(recent);
  while (recent.length > 1 && recentTokens() > conversationBudget) {
    const dropped = recent.shift();
    if (dropped !== undefined) {
      compacted = [...compacted, dropped];
    }
  }

  const compactedStartIndex = input.turns.length - (recent.length + compacted.length);
  const summaryText = compacted.length > 0 ? buildSummary(compacted, compactedStartIndex) : null;

  const messages: ChatMessage[] = [systemMessage];
  if (summaryText !== null) {
    messages.push({ role: 'system', content: summaryText });
  }
  for (const turn of recent) {
    messages.push({ role: turn.role, content: turn.content });
  }

  return {
    messages,
    compaction: {
      compactedTurnCount: compacted.length,
      recentTurnCount: recent.length,
      summaryText,
      estimatedPromptTokens: tokensOf(messages),
      tokenBudget,
    },
  };
}

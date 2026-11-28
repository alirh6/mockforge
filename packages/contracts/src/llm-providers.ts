/**
 * Registry of OpenAI-compatible LLM providers supported by the local
 * configuration engine. This is pure domain data — no network or SDK code —
 * so both the API layer and the UI can import it safely.
 */

export const LLM_PROVIDER_IDS = ['openai', 'groq', 'ollama', 'custom'] as const;
export type LlmProviderId = (typeof LLM_PROVIDER_IDS)[number];

export interface LlmProviderPreset {
  id: LlmProviderId;
  displayName: string;
  /** Base URL including the version segment (e.g. /v1). Empty for `custom`. */
  defaultBaseUrl: string;
  requiresApiKey: boolean;
  /** Whether plain http:// base URLs are acceptable (local runtimes). */
  allowInsecureBase: boolean;
  authScheme: 'bearer' | 'none';
  /** Path appended to the base URL for the compatibility probe. */
  modelsPath: string;
  suggestedModels: readonly string[];
  docsUrl: string;
  notes: string;
}

export const LLM_PROVIDER_PRESETS: Record<LlmProviderId, LlmProviderPreset> = {
  openai: {
    id: 'openai',
    displayName: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    requiresApiKey: true,
    allowInsecureBase: false,
    authScheme: 'bearer',
    modelsPath: '/models',
    suggestedModels: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'o4-mini'],
    docsUrl: 'https://platform.openai.com/docs/api-reference',
    notes: 'Reference OpenAI Chat Completions API. Requires an HTTPS endpoint.',
  },
  groq: {
    id: 'groq',
    displayName: 'Groq',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    requiresApiKey: true,
    allowInsecureBase: false,
    authScheme: 'bearer',
    modelsPath: '/models',
    suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'deepseek-r1-distill-llama-70b'],
    docsUrl: 'https://console.groq.com/docs/openai',
    notes: 'OpenAI-compatible inference endpoint hosted by Groq. Requires an HTTPS endpoint.',
  },
  ollama: {
    id: 'ollama',
    displayName: 'Ollama (local)',
    defaultBaseUrl: 'http://localhost:11434/v1',
    requiresApiKey: false,
    allowInsecureBase: true,
    authScheme: 'none',
    modelsPath: '/models',
    suggestedModels: ['llama3.1:8b', 'qwen2.5-coder:14b', 'deepseek-r1:14b'],
    docsUrl: 'https://github.com/ollama/ollama/blob/main/docs/openai.md',
    notes: 'Fully local runtime exposing an OpenAI-compatible endpoint. No API key required.',
  },
  custom: {
    id: 'custom',
    displayName: 'Custom (OpenAI-compatible)',
    defaultBaseUrl: '',
    requiresApiKey: false,
    allowInsecureBase: true,
    authScheme: 'bearer',
    modelsPath: '/models',
    suggestedModels: [],
    docsUrl: '',
    notes: 'Any OpenAI-compatible gateway (LM Studio, vLLM, OpenRouter, ...). Base URL must include the version segment, e.g. http://host:1234/v1.',
  },
};

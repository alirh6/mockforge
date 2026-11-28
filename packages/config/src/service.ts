import {
  LLM_PROVIDER_PRESETS,
  llmProviderConfigDraftSchema,
  llmProviderConfigPatchSchema,
  normalizeBaseUrl,
  type LlmProviderConfigDraftInput,
  type LlmProviderConfigPatch,
  type LlmProviderId,
} from '@mockforge/contracts';
import { SecretBox, SecretCryptoError } from '@mockforge/crypto';
import { Prisma, type LlmConfig, type PrismaClient } from '@prisma/client';
import { ZodError } from 'zod';
import { ConfigServiceError } from './errors';
import { probeProviderEndpoint, type ProbeFetch, type ProviderProbeResult } from './probe';

/**
 * Core configuration engine: CRUD over LLM provider configs with
 * encryption-at-rest for API keys, default-config exclusivity, and live
 * connectivity validation. Decoupled from any LLM SDK — persistence is the
 * only side effect; networking is the injectable probe.
 */

export const LLM_KEY_AAD_PREFIX = 'mf:llm-config';

/** Associated data binds every ciphertext to its owning config row. */
export function llmKeyAad(configId: string): string {
  return `${LLM_KEY_AAD_PREFIX}:${configId}`;
}

export interface LlmConfigServiceDeps {
  prisma: PrismaClient;
  secrets: SecretBox;
}

export interface LlmConfigView {
  id: string;
  preferencesId: string;
  label: string;
  provider: LlmProviderId;
  baseUrl: string;
  model: string;
  temperature: number;
  topP: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
  maxRetries: number;
  isDefault: boolean;
  apiKeyHint: string | null;
  hasApiKey: boolean;
  lastValidatedAt: Date | null;
  lastValidationStatus: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CreateLlmConfigInput = LlmProviderConfigDraftInput;
export type UpdateLlmConfigInput = LlmProviderConfigPatch;

export interface RevealSecretOptions {
  /** Decrypt and return the API key (plaintext) for this config. */
  revealSecret?: boolean;
}

export interface ValidateConnectivityOptions {
  fetchImpl?: ProbeFetch;
  timeoutMs?: number;
  retries?: number;
}

export function toLlmConfigView(row: LlmConfig): LlmConfigView {
  return {
    id: row.id,
    preferencesId: row.preferencesId,
    label: row.label,
    provider: row.provider as LlmProviderId,
    baseUrl: row.baseUrl,
    model: row.model,
    temperature: row.temperature,
    topP: row.topP,
    maxOutputTokens: row.maxOutputTokens,
    requestTimeoutMs: row.requestTimeoutMs,
    maxRetries: row.maxRetries,
    isDefault: row.isDefault,
    apiKeyHint: row.apiKeyHint,
    hasApiKey: row.apiKeyCipher !== null && row.apiKeyCipher.length > 0,
    lastValidatedAt: row.lastValidatedAt,
    lastValidationStatus: row.lastValidationStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class LlmConfigService {
  private readonly deps: LlmConfigServiceDeps;

  constructor(deps: LlmConfigServiceDeps) {
    this.deps = deps;
  }

  async create(preferencesId: string, input: CreateLlmConfigInput): Promise<LlmConfigView> {
    const parsed = llmProviderConfigDraftSchema.safeParse(input);
    if (!parsed.success) {
      throw this.validationError(parsed.error);
    }
    const draft = parsed.data;
    const baseUrl = this.resolveBaseUrl(draft.provider, draft.baseUrl);
    const apiKeyHint = draft.apiKey !== undefined ? this.deps.secrets.mask(draft.apiKey) : null;

    try {
      const id = await this.deps.prisma.$transaction(async (tx) => {
        const preferences = await tx.userPreferences.findUnique({ where: { id: preferencesId } });
        if (preferences === null) {
          throw new ConfigServiceError('NOT_FOUND', `Preferences '${preferencesId}' do not exist.`);
        }
        const row = await tx.llmConfig.create({
          data: {
            preferencesId,
            label: draft.label,
            provider: draft.provider,
            baseUrl,
            model: draft.model,
            temperature: draft.temperature,
            topP: draft.topP,
            maxOutputTokens: draft.maxOutputTokens,
            requestTimeoutMs: draft.requestTimeoutMs,
            maxRetries: draft.maxRetries,
            apiKeyHint,
            apiKeyCipher: null,
          },
        });
        if (draft.apiKey !== undefined) {
          const cipher = this.deps.secrets.encryptSecret(draft.apiKey, llmKeyAad(row.id));
          await tx.llmConfig.update({ where: { id: row.id }, data: { apiKeyCipher: cipher } });
        }
        return row.id;
      });
      return await this.get(id);
    } catch (cause) {
      this.rethrowKnown(cause);
      throw cause;
    }
  }

  async list(preferencesId: string): Promise<LlmConfigView[]> {
    const rows = await this.deps.prisma.llmConfig.findMany({
      where: { preferencesId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map(toLlmConfigView);
  }

  async get(id: string, options: RevealSecretOptions = {}): Promise<LlmConfigView & { apiKey?: string }> {
    const row = await this.requireRow(id);
    const view = toLlmConfigView(row);
    if (options.revealSecret !== true || row.apiKeyCipher === null) {
      return view;
    }
    return { ...view, apiKey: this.decryptStored(row.id, row.apiKeyCipher) };
  }

  async update(id: string, patch: UpdateLlmConfigInput): Promise<LlmConfigView> {
    const parsedPatch = llmProviderConfigPatchSchema.safeParse(patch);
    if (!parsedPatch.success) {
      throw this.validationError(parsedPatch.error);
    }
    const existing = await this.requireRow(id);

    const currentKey =
      existing.apiKeyCipher !== null ? this.decryptStored(existing.id, existing.apiKeyCipher) : undefined;
    const provider = parsedPatch.data.provider ?? (existing.provider as LlmProviderId);
    const targetBaseUrl = parsedPatch.data.baseUrl ?? existing.baseUrl;
    const mergedInput = {
      label: parsedPatch.data.label ?? existing.label,
      provider,
      baseUrl: targetBaseUrl,
      apiKey: parsedPatch.data.apiKey ?? currentKey,
      model: parsedPatch.data.model ?? existing.model,
      temperature: parsedPatch.data.temperature ?? existing.temperature,
      topP: parsedPatch.data.topP ?? existing.topP,
      maxOutputTokens: parsedPatch.data.maxOutputTokens ?? existing.maxOutputTokens,
      requestTimeoutMs: parsedPatch.data.requestTimeoutMs ?? existing.requestTimeoutMs,
      maxRetries: parsedPatch.data.maxRetries ?? existing.maxRetries,
      allowInsecureBase: parsedPatch.data.allowInsecureBase ?? targetBaseUrl.startsWith('http://'),
    };

    const merged = llmProviderConfigDraftSchema.safeParse(mergedInput);
    if (!merged.success) {
      throw this.validationError(merged.error);
    }
    const draft = merged.data;
    const baseUrl = this.resolveBaseUrl(draft.provider, draft.baseUrl);

    try {
      const updated = await this.deps.prisma.$transaction(async (tx) => {
        const data: Record<string, string | number | boolean | null> = {
          label: draft.label,
          provider: draft.provider,
          baseUrl,
          model: draft.model,
          temperature: draft.temperature,
          topP: draft.topP,
          maxOutputTokens: draft.maxOutputTokens,
          requestTimeoutMs: draft.requestTimeoutMs,
          maxRetries: draft.maxRetries,
        };
        if (parsedPatch.data.apiKey !== undefined) {
          data.apiKeyCipher = this.deps.secrets.encryptSecret(parsedPatch.data.apiKey, llmKeyAad(id));
          data.apiKeyHint = this.deps.secrets.mask(parsedPatch.data.apiKey);
        }
        return tx.llmConfig.update({ where: { id }, data });
      });
      return toLlmConfigView(updated);
    } catch (cause) {
      this.rethrowKnown(cause);
      throw cause;
    }
  }

  async remove(id: string): Promise<void> {
    await this.requireRow(id);
    await this.deps.prisma.llmConfig.delete({ where: { id } });
  }

  /** Exclusive default: exactly one config per preferences row is flagged, and the preferences pointer follows. */
  async setDefault(preferencesId: string, configId: string): Promise<LlmConfigView> {
    try {
      const row = await this.deps.prisma.$transaction(async (tx) => {
        const target = await tx.llmConfig.findUnique({ where: { id: configId } });
        if (target === null || target.preferencesId !== preferencesId) {
          throw new ConfigServiceError(
            'NOT_FOUND',
            `LLM config '${configId}' was not found under preferences '${preferencesId}'.`,
          );
        }
        await tx.llmConfig.updateMany({
          where: { preferencesId, isDefault: true },
          data: { isDefault: false },
        });
        const updated = await tx.llmConfig.update({ where: { id: configId }, data: { isDefault: true } });
        await tx.userPreferences.update({
          where: { id: preferencesId },
          data: { defaultLlmConfigId: configId },
        });
        return updated;
      });
      return toLlmConfigView(row);
    } catch (cause) {
      this.rethrowKnown(cause);
      throw cause;
    }
  }

  /**
   * Runs the OpenAI-compatibility probe against the stored endpoint and
   * persists the outcome. Probe failures are results, not exceptions — the
   * service only throws for missing rows or undecryptable keys.
   */
  async validateConnectivity(id: string, options: ValidateConnectivityOptions = {}): Promise<ProviderProbeResult> {
    const row = await this.requireRow(id);
    const preset = LLM_PROVIDER_PRESETS[row.provider as LlmProviderId];
    const storedKey = row.apiKeyCipher !== null ? this.decryptStored(row.id, row.apiKeyCipher) : undefined;
    const result = await probeProviderEndpoint({
      provider: row.provider as LlmProviderId,
      baseUrl: row.baseUrl,
      apiKey: preset.authScheme === 'none' ? undefined : storedKey,
      timeoutMs: options.timeoutMs,
      retries: options.retries,
      fetchImpl: options.fetchImpl,
    });
    await this.deps.prisma.llmConfig.update({
      where: { id },
      data: {
        lastValidatedAt: new Date(),
        lastValidationStatus: result.status,
        lastValidationDetail: result.detail !== null ? result.detail.slice(0, 500) : null,
      },
    });
    return result;
  }

  private requireRow = async (id: string): Promise<LlmConfig> => {
    const row = await this.deps.prisma.llmConfig.findUnique({ where: { id } });
    if (row === null) {
      throw new ConfigServiceError('NOT_FOUND', `LLM config '${id}' was not found.`);
    }
    return row;
  };

  private resolveBaseUrl(provider: LlmProviderId, baseUrl: string | undefined): string {
    const preset = LLM_PROVIDER_PRESETS[provider];
    const raw = baseUrl ?? preset.defaultBaseUrl;
    try {
      return normalizeBaseUrl(raw);
    } catch (cause) {
      throw new ConfigServiceError(
        'VALIDATION_FAILED',
        cause instanceof Error ? cause.message : 'Invalid baseUrl.',
        undefined,
        { cause },
      );
    }
  }

  private decryptStored(configId: string, cipher: string): string {
    try {
      return this.deps.secrets.decryptSecret(cipher, llmKeyAad(configId));
    } catch (cause) {
      // Any crypto failure (GCM auth mismatch, malformed/corrupted envelope)
      // is operationally the same problem: this stored key is unusable until
      // the user re-enters it.
      if (cause instanceof SecretCryptoError) {
        throw new ConfigServiceError(
          'DECRYPTION_FAILED',
          'Stored API key could not be decrypted. The master key may have been rotated or the ciphertext corrupted; re-enter the key.',
          { cryptoCode: cause.code },
          { cause },
        );
      }
      throw cause;
    }
  }

  private validationError(error: ZodError): ConfigServiceError {
    return new ConfigServiceError('VALIDATION_FAILED', 'LLM provider configuration failed validation.', error.flatten());
  }

  private rethrowKnown(cause: unknown): void {
    if (cause instanceof ConfigServiceError) {
      throw cause;
    }
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') {
      throw new ConfigServiceError('DUPLICATE_LABEL', 'A config with this label already exists.', undefined, {
        cause,
      });
    }
  }
}

import {
  DIFFICULTIES,
  llmProviderConfigDraftSchema,
  LLM_PROVIDER_IDS,
  LLM_PROVIDER_PRESETS,
  type LlmProviderId,
} from '@mockforge/contracts';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import type { LlmConfigView, ProbeResult } from '../types';
import { Badge, Button, ErrorBanner, Field, Spinner } from './ui';

/**
 * LLM provider settings: manage encrypted provider configurations (base
 * URL, model, sampling, API key). Keys are write-only in the UI — the API
 * stores them AES-256-GCM encrypted and only ever returns a masked hint.
 * Validation calls the local API's compatibility probe.
 */

interface FormState {
  label: string;
  provider: LlmProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: string;
  maxOutputTokens: string;
  requestTimeoutMs: string;
  maxRetries: string;
}

const EMPTY_FORM: FormState = {
  label: '',
  provider: 'openai',
  baseUrl: '',
  apiKey: '',
  model: '',
  temperature: '0.7',
  maxOutputTokens: '2048',
  requestTimeoutMs: '60000',
  maxRetries: '3',
};

function formFromConfig(config: LlmConfigView): FormState {
  return {
    label: config.label,
    provider: config.provider,
    baseUrl: config.baseUrl,
    apiKey: '',
    model: config.model,
    temperature: String(config.temperature),
    maxOutputTokens: String(config.maxOutputTokens),
    requestTimeoutMs: String(config.requestTimeoutMs),
    maxRetries: String(config.maxRetries),
  };
}

function buildDraft(form: FormState): Record<string, unknown> {
  return {
    label: form.label,
    provider: form.provider,
    ...(form.baseUrl.trim().length > 0 ? { baseUrl: form.baseUrl } : {}),
    ...(form.apiKey.trim().length > 0 ? { apiKey: form.apiKey } : {}),
    model: form.model,
    temperature: Number(form.temperature),
    maxOutputTokens: Number(form.maxOutputTokens),
    requestTimeoutMs: Number(form.requestTimeoutMs),
    maxRetries: Number(form.maxRetries),
  };
}

const preset = (provider: LlmProviderId) => LLM_PROVIDER_PRESETS[provider];

export function ProviderSettingsView() {
  const [configs, setConfigs] = useState<LlmConfigView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<'new' | string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [probes, setProbes] = useState<Record<string, ProbeResult>>({});

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setConfigs(await api.listConfigs());
      setLoadError(null);
    } catch (cause) {
      setLoadError(cause instanceof ApiError ? cause.message : 'Failed to load provider configs.');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openCreate = (): void => {
    setEditingId('new');
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError(null);
  };

  const openEdit = (config: LlmConfigView): void => {
    setEditingId(config.id);
    setForm(formFromConfig(config));
    setFieldErrors({});
    setFormError(null);
  };

  const closeForm = (): void => {
    setEditingId(null);
    setFieldErrors({});
    setFormError(null);
  };

  const applyServerFieldErrors = (error: unknown): void => {
    if (error instanceof ApiError && error.fieldErrors !== undefined) {
      const mapped: Record<string, string> = {};
      for (const [field, messages] of Object.entries(error.fieldErrors)) {
        mapped[field] = messages.join('; ');
      }
      setFieldErrors(mapped);
      setFormError('The API rejected this configuration — fix the highlighted fields.');
      return;
    }
    setFormError(error instanceof Error ? error.message : 'Failed to save the configuration.');
  };

  const submit = async (): Promise<void> => {
    if (saving || editingId === null) {
      return;
    }
    setFieldErrors({});
    setFormError(null);

    const draft = buildDraft(form);
    const parsed = llmProviderConfigDraftSchema.safeParse(draft);
    if (!parsed.success) {
      const mapped: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.') || 'form';
        mapped[key] = issue.message;
      }
      setFieldErrors(mapped);
      return;
    }

    setSaving(true);
    try {
      if (editingId === 'new') {
        await api.createConfig(draft);
      } else {
        await api.updateConfig(editingId, draft);
      }
      closeForm();
      await refresh();
    } catch (cause) {
      applyServerFieldErrors(cause);
    } finally {
      setSaving(false);
    }
  };

  const validate = async (id: string): Promise<void> => {
    setProbingId(id);
    try {
      const result = await api.validateConfig(id);
      setProbes((current) => ({ ...current, [id]: result }));
    } catch (cause) {
      setProbes((current) => ({
        ...current,
        [id]: { status: 'probe_failed', httpStatus: null, latencyMs: 0, attempts: 1, modelsSample: [], detail: cause instanceof Error ? cause.message : 'Probe failed.' },
      }));
    } finally {
      setProbingId(null);
    }
  };

  const remove = async (config: LlmConfigView): Promise<void> => {
    const confirmed = window.confirm(`Delete provider config '${config.label}'? Stored API keys are destroyed with it.`);
    if (!confirmed) {
      return;
    }
    try {
      await api.deleteConfig(config.id);
      await refresh();
    } catch (cause) {
      setLoadError(cause instanceof ApiError ? cause.message : 'Failed to delete the configuration.');
    }
  };

  const makeDefault = async (id: string): Promise<void> => {
    try {
      await api.setDefaultConfig(id);
      await refresh();
    } catch (cause) {
      setLoadError(cause instanceof ApiError ? cause.message : 'Failed to set the default provider.');
    }
  };

  if (configs === null) {
    return loadError !== null ? (
      <ErrorBanner title="Provider settings unavailable" detail={loadError} />
    ) : (
      <Spinner label="Loading provider configs…" />
    );
  }

  const isCreate = editingId === 'new';
  const activePreset = preset(form.provider);
  const validationTone = (status: string): 'accent' | 'danger' | 'amber' | 'neutral' => {
    if (status === 'ok') return 'accent';
    if (status === 'auth_failed' || status === 'probe_failed') return 'danger';
    if (status === 'rate_limited') return 'amber';
    return 'neutral';
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-sm font-semibold text-zinc-50">LLM providers</h1>
          <p className="text-[11px] text-term-muted">
            OpenAI-compatible endpoints. Keys are AES-256-GCM encrypted at rest and never returned by the API.
          </p>
        </div>
        {editingId === null ? <Button variant="primary" onClick={openCreate}>+ New provider</Button> : null}
      </div>

      {editingId !== null ? (
        <form
          className="flex flex-col gap-3 rounded border border-term-accent/40 bg-term-accent/5 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <p className="text-xs font-semibold text-zinc-50">{isCreate ? 'New provider configuration' : `Edit configuration`}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Label" htmlFor="cfg-label" error={fieldErrors['label'] ?? null}>
              <input
                id="cfg-label"
                value={form.label}
                onChange={(event) => setForm((current) => ({ ...current, label: event.target.value }))}
                className="w-full rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
                placeholder="Primary OpenAI"
              />
            </Field>
            <Field label="Provider" htmlFor="cfg-provider" error={fieldErrors['provider'] ?? null} hint={activePreset.notes}>
              <select
                id="cfg-provider"
                value={form.provider}
                onChange={(event) => setForm((current) => ({ ...current, provider: event.target.value as LlmProviderId }))}
                className="w-full rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
              >
                {LLM_PROVIDER_IDS.map((id) => (
                  <option key={id} value={id}>
                    {preset(id).displayName}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Base URL"
              htmlFor="cfg-baseurl"
              error={fieldErrors['baseUrl'] ?? null}
              hint={activePreset.defaultBaseUrl.length > 0 ? `Preset default: ${activePreset.defaultBaseUrl}` : 'Required for custom gateways'}
            >
              <input
                id="cfg-baseurl"
                value={form.baseUrl}
                onChange={(event) => setForm((current) => ({ ...current, baseUrl: event.target.value }))}
                className="w-full rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
                placeholder={activePreset.defaultBaseUrl.length > 0 ? activePreset.defaultBaseUrl : 'http://host:port/v1'}
              />
            </Field>
            <Field
              label="API key"
              htmlFor="cfg-key"
              error={fieldErrors['apiKey'] ?? null}
              hint={
                isCreate
                  ? activePreset.requiresApiKey
                    ? 'Required for this provider; stored encrypted.'
                    : 'Optional for this provider.'
                  : 'Leave blank to keep the stored key.'
              }
            >
              <input
                id="cfg-key"
                type="password"
                autoComplete="off"
                value={form.apiKey}
                onChange={(event) => setForm((current) => ({ ...current, apiKey: event.target.value }))}
                className="w-full rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
                placeholder={isCreate ? '' : '•••• leave unchanged'}
              />
            </Field>
            <Field label="Model" htmlFor="cfg-model" error={fieldErrors['model'] ?? null} hint={activePreset.suggestedModels.length > 0 ? `Suggestions: ${activePreset.suggestedModels.join(', ')}` : null}>
              <input
                id="cfg-model"
                value={form.model}
                onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))}
                list="model-suggestions"
                className="w-full rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
                placeholder="gpt-4o-mini"
              />
              <datalist id="model-suggestions">
                {activePreset.suggestedModels.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
            </Field>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Temp" htmlFor="cfg-temp" error={fieldErrors['temperature'] ?? null}>
                <input
                  id="cfg-temp"
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={form.temperature}
                  onChange={(event) => setForm((current) => ({ ...current, temperature: event.target.value }))}
                  className="w-full rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
                />
              </Field>
              <Field label="Max out" htmlFor="cfg-maxout" error={fieldErrors['maxOutputTokens'] ?? null}>
                <input
                  id="cfg-maxout"
                  type="number"
                  min={64}
                  value={form.maxOutputTokens}
                  onChange={(event) => setForm((current) => ({ ...current, maxOutputTokens: event.target.value }))}
                  className="w-full rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
                />
              </Field>
              <Field label="Timeout ms" htmlFor="cfg-timeout" error={fieldErrors['requestTimeoutMs'] ?? null}>
                <input
                  id="cfg-timeout"
                  type="number"
                  min={1000}
                  step={500}
                  value={form.requestTimeoutMs}
                  onChange={(event) => setForm((current) => ({ ...current, requestTimeoutMs: event.target.value }))}
                  className="w-full rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
                />
              </Field>
              <Field label="Retries" htmlFor="cfg-retries" error={fieldErrors['maxRetries'] ?? null}>
                <input
                  id="cfg-retries"
                  type="number"
                  min={0}
                  max={10}
                  value={form.maxRetries}
                  onChange={(event) => setForm((current) => ({ ...current, maxRetries: event.target.value }))}
                  className="w-full rounded border border-term-border bg-term-bg px-2 py-1.5 text-xs text-zinc-100"
                />
              </Field>
            </div>
          </div>
          {formError !== null ? <ErrorBanner title="Save failed" detail={formError} /> : null}
          <div className="flex gap-2">
            <Button variant="primary" disabled={saving} onClick={(event) => { event.currentTarget.form?.requestSubmit(); }}>
              {saving ? 'Saving…' : isCreate ? 'Create config' : 'Save changes'}
            </Button>
            <Button onClick={closeForm}>Cancel</Button>
          </div>
        </form>
      ) : null}

      {configs.length === 0 && editingId === null ? (
        <p className="rounded border border-term-border bg-term-panel px-3 py-2 text-xs text-term-muted">
          No providers configured yet. Add a local Ollama endpoint to run fully offline, or a cloud provider (internet + charges apply).
        </p>
      ) : null}

      <ul className="flex flex-col gap-3">
        {configs.map((config) => {
          const probe = probes[config.id];
          return (
            <li key={config.id} className="flex flex-col gap-2 rounded border border-term-border bg-term-panel p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-zinc-50">{config.label}</span>
                <Badge tone="neutral">{config.provider}</Badge>
                {config.isDefault ? <Badge tone="accent">default</Badge> : null}
                <Badge tone={config.hasApiKey ? 'neutral' : 'neutral'}>{config.hasApiKey ? `key ${config.apiKeyHint ?? 'stored'}` : 'no key'}</Badge>
                {config.lastValidationStatus !== null ? (
                  <Badge tone={validationTone(config.lastValidationStatus)}>last probe: {config.lastValidationStatus}</Badge>
                ) : null}
              </div>
              <p className="text-[11.5px] text-term-muted">
                <span className="text-zinc-300">{config.baseUrl}</span> · model <span className="text-zinc-300">{config.model}</span> · temp {config.temperature} · max{' '}
                {config.maxOutputTokens} tokens · timeout {config.requestTimeoutMs}ms · retries {config.maxRetries}
              </p>
              {probe !== undefined ? (
                <p className={`text-[11px] ${validationTone(probe.status) === 'danger' ? 'text-term-danger' : 'text-term-accent'}`} role="status">
                  probe: {probe.status}
                  {probe.httpStatus !== null ? ` (HTTP ${probe.httpStatus})` : ''} · {probe.latencyMs}ms · {probe.attempts} attempt(s)
                  {probe.modelsSample.length > 0 ? ` · models: ${probe.modelsSample.join(', ')}` : ''}
                  {probe.detail !== null ? ` · ${probe.detail}` : ''}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-1.5">
                <Button onClick={() => void validate(config.id)} disabled={probingId !== null}>
                  {probingId === config.id ? 'Probing…' : 'Validate endpoint'}
                </Button>
                {!config.isDefault ? <Button onClick={() => void makeDefault(config.id)}>Set as default</Button> : null}
                <Button onClick={() => openEdit(config)}>Edit</Button>
                <Button variant="danger" onClick={() => void remove(config)}>
                  Delete
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

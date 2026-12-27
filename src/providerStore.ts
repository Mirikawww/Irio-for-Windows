import { invoke, isTauri } from "@tauri-apps/api/core";

export const protocols = {
  CHAT_COMPLETIONS: ["OpenAI Chat Completions", "https://api.openai.com/v1"],
  RESPONSES: ["OpenAI Responses", "https://api.openai.com/v1"],
  ANTHROPIC: ["Anthropic Messages", "https://api.anthropic.com"],
  GEMINI: ["Google Gemini generateContent API", "https://generativelanguage.googleapis.com/v1beta"],
  GEMINI_INTERACTIONS: ["Google Gemini Interactions API", "https://generativelanguage.googleapis.com/v1beta"],
} as const;

export type Protocol = keyof typeof protocols;
export const protocolOptions = Object.keys(protocols) as Protocol[];
export const protocolLabel = (protocol: Protocol) => protocols[protocol][0];
export type ProviderError = "saveError" | "invalidName" | "invalidUrl";
export type Header = { name: string; value: string };
export type HeadersDraft = { mode: "list"; rows: Header[] } | { mode: "json"; text: string };
export type ModelMetadata = {
  contextLength?: number;
  name?: string;
};
export type ModelListCache = { models: string[]; metadata?: Record<string, ModelMetadata>; disabledModels?: string[] };
export type Provider = {
  id: string;
  name: string;
  protocol: Protocol;
  endpoint: string;
  apiKey: string;
  modelCache?: ModelListCache;
  headers: Header[];
  enabled: boolean;
  avatarHue?: number;
};
export type ProviderDraft = Omit<Provider, "headers"> & { headers: HeadersDraft };
export type ComposerModel = {
  contextLength?: number;
  providerId: string; provider: string; modelId: string; name: string;
};

// Browser previews keep credentials in memory for the current session.
export const providerStore: { previewProviders: Provider[]; pendingWrite: Promise<unknown> } = {
  previewProviders: [],
  pendingWrite: Promise.resolve(),
};

export function loadProviders() {
  return providerStore.pendingWrite.catch(() => {}).then(() =>
    isTauri() ? invoke<Provider[]>("load_provider_settings") : providerStore.previewProviders);
}

export function modelDisplayName(name: string) {
  const separator = name.indexOf(": ");
  return separator >= 0 ? name.slice(separator + 2) : name;
}

export async function loadComposerModels(): Promise<ComposerModel[]> {
  const providers = await loadProviders();
  return providers.flatMap((provider) => {
    if (!provider.enabled || !provider.apiKey || !provider.modelCache) return [];
    const { models, metadata, disabledModels } = provider.modelCache;
    const disabled = new Set(disabledModels);
    return [...new Set(models)].filter(id => !disabled.has(id)).map(modelId => ({
      providerId: provider.id, provider: provider.name, modelId,
      name: modelDisplayName(metadata?.[modelId]?.name || modelId),
      contextLength: metadata?.[modelId]?.contextLength,
    }));
  });
}

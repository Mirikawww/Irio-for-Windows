import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, Ref } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { DeleteDialog, closeProviderDialog, startWindowDragFromDialogBackdrop } from "./DeleteDialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ModelIcon, modelMappings } from "@lobehub/icons";
import { Braces, Check, Copy, EllipsisVertical, Eye, EyeOff, List, Plus, RefreshCw, X } from "lucide-react";
import { Alert, Button, LoadingBar, SettingsCard, SettingsDropdown, SettingsEntry, SettingsRow, Switch } from "./components";
import type { Language } from "./appearance";
import { loadProviders, modelDisplayName, protocolLabel, protocolOptions, protocols, providerStore } from "./providerStore";
import type { Header, HeadersDraft, ModelMetadata, Provider, ProviderDraft, ProviderError, Protocol } from "./providerStore";
import { providerSettingsTitle } from "./settingsTitles";
import "./ProviderSettings.css";

type Editor = "edit";



const copyByLanguage = {
  zh: {
    moreActions: "更多操作", providerActions: (name: string) => `${name}：更多操作`,
    add: "添加提供商", name: "名称", protocol: "协议", endpoint: "端点 URL", apiKey: "API 密钥",
    copyKey: "复制密钥", copiedKey: "已复制", copyFailed: "复制失败",
    headers: "自定义请求头", headerName: "请求头名称", headerValue: "请求头值", addHeader: "添加请求头",
    editHeadersJson: "JSON 编辑", editHeadersList: "键值列表", headersJson: "自定义请求头 JSON",
    invalidHeadersJson: "请输入有效的 JSON 对象，每个请求头名称必须唯一，值必须是字符串。",
    removeHeader: "移除请求头", showKey: "显示密钥", hideKey: "隐藏密钥", enabled: "启用",
    save: "保存", close: "关闭", cancel: "取消", remove: "删除提供商", confirm: "删除", deleteMessage: (name: string) => `确定删除「${name}」？它的配置也会被删除。`,
    select: "请先添加或选择一个提供商", loading: "正在读取提供商…", loadError: "无法读取提供商配置。", saveError: "无法保存提供商配置。", retry: "重试",
    invalidUrl: "请输入有效的 HTTP 或 HTTPS 端点。", invalidName: "请输入提供商名称。",
    invalidHeaders: "请求头名称必须有效且不能重复，值不能包含换行符。",
    models: "模型", noKey: "请先输入 API 密钥。", refreshModels: "刷新模型",
    enableModel: (name: string) => `启用 ${name}`, disableModel: (name: string) => `停用 ${name}`,
    notFetched: "尚未获取模型列表。", noModels: "此密钥没有可用模型。", modelRequestFailed: "刷新模型列表失败。",
    providerDisabled: "此提供商已停用。", desktopModels: "请在桌面客户端查询模型。",
  },
  en: {
    moreActions: "More actions", providerActions: (name: string) => `${name}: More actions`,
    add: "Add provider", name: "Name", protocol: "Protocol", endpoint: "Endpoint URL", apiKey: "API key",
    copyKey: "Copy API key", copiedKey: "Copied", copyFailed: "Copy failed",
    headers: "Custom headers", headerName: "Header name", headerValue: "Header value", addHeader: "Add header",
    editHeadersJson: "Edit JSON", editHeadersList: "Key-value list", headersJson: "Custom headers JSON",
    invalidHeadersJson: "Enter a valid JSON object with unique header names and string values.",
    removeHeader: "Remove header", showKey: "Show key", hideKey: "Hide key", enabled: "Enable",
    save: "Save", close: "Close", cancel: "Cancel", remove: "Delete provider", confirm: "Delete", deleteMessage: (name: string) => `Delete “${name}”? Its configuration will also be removed.`,
    select: "Add or select a provider first", loading: "Loading providers…", loadError: "Couldn’t load provider settings.", saveError: "Couldn’t save provider settings.", retry: "Retry",
    invalidUrl: "Enter a valid HTTP or HTTPS endpoint.", invalidName: "Enter a provider name.",
    invalidHeaders: "Use valid, unique header names and values without line breaks.",
    models: "Models", noKey: "Add an API key to view its models.", refreshModels: "Refresh models",
    enableModel: (name: string) => `Enable ${name}`, disableModel: (name: string) => `Disable ${name}`,
    notFetched: "The model list hasn't been fetched yet.", noModels: "No models are available for this key.", modelRequestFailed: "Couldn't refresh the model list.",
    providerDisabled: "This provider is disabled.", desktopModels: "Open the desktop app to load models.",
  },
};

function modelQueryIdentity(provider: Provider) {
  return JSON.stringify([provider.endpoint, provider.protocol, provider.headers, provider.enabled, provider.apiKey]);
}

const avatarHueSteps = 360_000;
const avatarPalette = Array.from({ length: 24 }, (_, index) => index * 15_000);

function pickAvatarHue(used: Set<number>, seed: number) {
  const available = avatarPalette.filter((hue) => !used.has(hue));
  if (available.length) return available[seed % available.length];

  let hue = seed % avatarHueSteps;
  while (used.has(hue)) hue = (hue + 1) % avatarHueSteps;
  return hue;
}

function fillProviderAvatarHues(providers: Provider[]) {
  const used = new Set<number>(providers.flatMap(({ avatarHue }) => avatarHue === undefined ? [] : [avatarHue]));
  return providers.map((provider) => {
    if (provider.avatarHue !== undefined) return provider;
    // Legacy records get a stable starting point until their color is saved with the next edit.
    let seed = 0;
    for (const character of provider.id) seed = (Math.imul(seed, 31) + character.charCodeAt(0)) >>> 0;
    const avatarHue = pickAvatarHue(used, seed);
    used.add(avatarHue);
    return { ...provider, avatarHue };
  });
}

function validProviderEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return /^https?:\/\//i.test(endpoint) && (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function ProviderSettings({ language, editor, onEditorChange, headingRef }: {
  language: Language;
  headingRef: Ref<HTMLHeadingElement>;
  editor: Editor | null;
  onEditorChange: (editor: Editor | null) => void;
}) {
  const copy = copyByLanguage[language];
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ProviderError | null>(null);
  const [draft, setDraft] = useState<ProviderDraft | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Provider | null>(null);
  const [adding, setAdding] = useState(false);
  const refreshing = useRef(new Set<string>());
  const [fetchingIds, setFetchingIds] = useState<Set<string>>(() => new Set());
  const [modelError, setModelError] = useState<{ id: string; name: string } | null>(null);
  const editing = editor === "edit";
  const mounted = useRef(false);
  const latestProviders = useRef<Provider[]>([]);
  const savedProviders = useRef<Provider[]>([]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (editor === null) setDraft(null);
  }, [editor]);

  useEffect(() => {
    let active = true;
    void loadProviders().then((items) => {
      if (!active) return;
      const loaded = fillProviderAvatarHues(items);
      latestProviders.current = savedProviders.current = loaded;
      setProviders(loaded);
    }, () => {
      if (active) setLoadFailed(true);
    });
    return () => { active = false; };
  }, [attempt]);

  async function persist(next: Provider[], blocking = true) {
    if (blocking) {
      setError(null);
      setSaving(true);
    }
    latestProviders.current = next;
    let savedSnapshot = next;
    // Serialize full-list snapshots so edits cannot race with each other, addition or deletion.
    const write = providerStore.pendingWrite.catch(() => {}).then(async () => {
      savedSnapshot = next.map(provider => {
        const saved = savedProviders.current.find(item => item.id === provider.id);
        return { ...provider, modelCache: saved?.apiKey === provider.apiKey ? saved.modelCache : undefined };
      });
      if (isTauri()) await invoke("save_provider_settings", { providers: savedSnapshot });
      else providerStore.previewProviders = savedSnapshot;
      savedProviders.current = savedSnapshot;
      if (latestProviders.current === next) latestProviders.current = savedSnapshot;
    });
    providerStore.pendingWrite = write;
    try {
      await write;
      if (mounted.current) {
        setProviders(savedSnapshot);
        setDraft((current) => {
          const saved = savedSnapshot.find(({ id }) => id === current?.id);
          return current && saved && current.apiKey.trim() === saved.apiKey ? { ...current, modelCache: saved.modelCache } : current;
        });
      }
      return true;
    } catch {
      if (latestProviders.current === next) {
        latestProviders.current = savedProviders.current;
        if (mounted.current) setError("saveError");
      }
      return false;
    } finally {
      if (blocking && mounted.current) setSaving(false);
    }
  }

  function openEditor(provider: Provider) {
    setError(null);
    const current = latestProviders.current.find(({ id }) => id === provider.id) ?? provider;
    setDraft({ ...current, headers: { mode: "list", rows: current.headers } });
    onEditorChange("edit");
  }

  function closeEditor() {
    if (!mounted.current) return;
    setDraft(null);
    setError(null);
    onEditorChange(null);
  }

  function editProvider(nextDraft: ProviderDraft) {
    setDraft(nextDraft);
    const name = nextDraft.name.trim();
    if (!name) return setError("invalidName");
    const endpoint = nextDraft.endpoint.trim() || protocols[nextDraft.protocol][1];
    if (!validProviderEndpoint(endpoint)) return setError("invalidUrl");
    setError(null);
    const headers = readHeadersDraft(nextDraft.headers);
    if (!headers) return;

    const provider = { ...nextDraft, name, endpoint, headers, apiKey: nextDraft.apiKey.trim() };
    const current = latestProviders.current.find(({ id }) => id === provider.id);
    if (!current || JSON.stringify(current) === JSON.stringify(provider)) return;
    void persist(latestProviders.current.map((item) => item.id === provider.id ? provider : item), false);
  }

  async function addProvider(provider: Provider) {
    const current = latestProviders.current;
    const used = new Set(current.flatMap(({ avatarHue }) => avatarHue === undefined ? [] : [avatarHue]));
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const added = { ...provider, avatarHue: pickAvatarHue(used, seed) };
    const saved = await persist([...current, added]);
    if (saved) refreshModels(added);
    return saved;
  }

  function refreshModels(provider: Provider) {
    const { id: providerId, endpoint, protocol } = provider;
    if (!isTauri() || !provider.enabled || !provider.apiKey || refreshing.current.has(providerId)) return;
    refreshing.current.add(providerId);
    if (mounted.current) setFetchingIds(new Set(refreshing.current));
    const isCurrent = () => latestProviders.current.some(item =>
      item.id === providerId && modelQueryIdentity(item) === modelQueryIdentity(provider));
    const reportFailure = () => {
      if (mounted.current && isCurrent()) setModelError({ id: crypto.randomUUID(), name: provider.name });
    };
    providerStore.pendingWrite = providerStore.pendingWrite.catch(() => {}).then(async () => {
      try {
        if (!isCurrent()) return;
        const result = await invoke<ProviderModels>("fetch_provider_models", { providerId, endpoint, protocol });
        if (result.status === "error") reportFailure();
        else saveModelCache(provider, result);
      } catch {
        reportFailure();
      } finally {
        refreshing.current.delete(providerId);
        if (mounted.current) setFetchingIds(new Set(refreshing.current));
      }
    });
  }

  function saveModelCache(queried: Provider, result: ProviderModels) {
    if (result.status !== "loaded") return;
    function updateProvider(provider: Provider) {
      if (provider.id !== queried.id || modelQueryIdentity(provider) !== modelQueryIdentity(queried)) return provider;
      const disabledModels = provider.modelCache?.disabledModels?.filter(id => result.models.includes(id));
      return { ...provider, modelCache: { models: result.models, metadata: result.metadata, disabledModels } };
    }
    latestProviders.current = latestProviders.current.map(updateProvider);
    savedProviders.current = savedProviders.current.map(updateProvider);
    if (!mounted.current) return;
    setProviders(savedProviders.current);
    const saved = savedProviders.current.find(item => item.id === queried.id);
    setDraft(current => current && saved && current.id === saved.id && current.apiKey.trim() === saved.apiKey
      ? { ...current, modelCache: saved.modelCache } : current);
  }

  async function setModelEnabled(queried: Provider, modelId: string, enabled: boolean) {
    const write = providerStore.pendingWrite.catch(() => {}).then(async () => {
      const current = latestProviders.current.find(({ id }) => id === queried.id);
      if (!current || modelQueryIdentity(current) !== modelQueryIdentity(queried)) return false;
      const cache = current.modelCache;
      if (!cache?.models.includes(modelId)) return false;
      const disabledModels = new Set(cache.disabledModels ?? []);
      if (enabled) disabledModels.delete(modelId);
      else disabledModels.add(modelId);
      const modelCache = { ...cache, disabledModels: [...disabledModels] };
      const next = latestProviders.current.map(item => item.id === current.id ? { ...item, modelCache } : item);
      if (isTauri()) await invoke("save_provider_settings", { providers: next });
      else providerStore.previewProviders = next;
      latestProviders.current = savedProviders.current = next;
      if (mounted.current) {
        setProviders(next);
        setDraft((draft) => draft?.id === current.id ? { ...draft, modelCache } : draft);
      }
      return true;
    });
    providerStore.pendingWrite = write;
    try {
      return await write;
    } catch {
      return false;
    }
  }

  async function remove() {
    if (!deleteTarget || !providers || saving) return false;
    const removed = await persist(latestProviders.current.filter(({ id }) => id !== deleteTarget.id));
    if (removed && draft?.id === deleteTarget.id) closeEditor();
    return removed;
  }

  const errorText = error ? copy[error] : "";
  const selectedProvider = providers?.find(({ id }) => id === draft?.id);
  const titleName = draft?.name.trim() || selectedProvider?.name;

  return (
    <div className="provider-layout">
      <nav className="provider-sidebar" aria-label={providerSettingsTitle[language]}>
        <div className="provider-sidebar-top">
          <SettingsEntry className="provider-sidebar-entry" aria-haspopup="dialog" leading={<Plus size={16} aria-hidden="true" />}
            disabled={!providers || saving} onClick={() => setAdding(true)}>
            {copy.add}
          </SettingsEntry>
        </div>
        <div className="provider-sidebar-list">
          {providers?.map((provider) => {
            const selected = editing && draft?.id === provider.id;
            return (
              <div className="provider-sidebar-item" key={provider.id}>
                <SettingsEntry className="provider-sidebar-entry" leading={<ProviderAvatar provider={provider} />}
                  aria-current={selected ? "page" : undefined} disabled={saving} onClick={() => { if (!selected) openEditor(provider); }}>
                  {provider.name}
                </SettingsEntry>
                <ProviderMoreMenu label={copy.providerActions(provider.name)} tooltip={copy.moreActions}
                  removeLabel={copy.remove} disabled={saving}
                  onDelete={() => { setError(null); setDeleteTarget(provider); }} />
              </div>
            );
          })}
        </div>
      </nav>
      {adding && providers && (
        <AddProviderDialog language={language} saving={saving} onDismiss={() => { setAdding(false); setError(null); }}
          onSave={addProvider} />
      )}
      <Alert closeLabel={copy.close} notices={modelError ? [{
        kind: "modelRequestFailed", id: modelError.id,
        message: modelError.name + " " + copy.modelRequestFailed,
      }] : []} onDismiss={id => setModelError(current => current?.id === id ? null : current)} />
      {deleteTarget && (
        <DeleteDialog copy={copy} name={deleteTarget.name} saving={saving} error={errorText}
          onDismiss={() => { setDeleteTarget(null); setError(null); }} onConfirm={remove} />
      )}
      <div className="provider-detail-scroll">
        <div className="provider-detail">
          {editing && draft ? (
            <form className="personal-settings provider-edit-form" autoComplete="off" onSubmit={(event) => event.preventDefault()}>
              <header className="provider-edit-heading">
                <h1 ref={headingRef} id="settings-title" tabIndex={-1}>
                  <ProviderAvatar provider={draft} name={titleName} />
                  <span>{titleName}</span>
                </h1>
                <Switch key={draft.id} className="provider-edit-action" label={copy.enabled} checked={draft.enabled} disabled={saving}
                  onToggle={() => editProvider({ ...draft, enabled: !draft.enabled })} />
              </header>
              <SettingsCard as="fieldset" disabled={saving} className="provider-fields">
                <SettingsRow label={<label htmlFor="provider-name">{copy.name}</label>}>
                  <input className="provider-input" id="provider-name" value={draft.name}
                    onChange={(event) => editProvider({ ...draft, name: event.target.value })} />
                </SettingsRow>
                <SettingsRow label={<span id="provider-protocol-label">{copy.protocol}</span>}>
                  <SettingsDropdown id="provider-protocol" labelId="provider-protocol-label" className="provider-protocol-trigger"
                    value={draft.protocol} options={protocolOptions} labelFor={protocolLabel} disabled={saving}
                    onChange={(protocol) => editProvider({ ...draft, protocol })} />
                </SettingsRow>
                <SettingsRow label={<label htmlFor="provider-endpoint">{copy.endpoint}</label>}>
                  <input className="provider-input" id="provider-endpoint" dir="ltr" placeholder={protocols[draft.protocol][1]}
                    value={draft.endpoint} onChange={(event) => editProvider({ ...draft, endpoint: event.target.value })} />
                </SettingsRow>
                <SettingsRow label={<label htmlFor="provider-key">{copy.apiKey}</label>}>
                  <ProviderKeyInput key={draft.id} id="provider-key" copy={copy} value={draft.apiKey}
                    onChange={apiKey => editProvider({ ...draft, apiKey })} />
                </SettingsRow>
                <div className="personal-row provider-headers-section">
                  <ProviderHeadersEditor copy={copy} draft={draft.headers}
                    onChange={(headers) => editProvider({ ...draft, headers })} />
                </div>
              </SettingsCard>
              {errorText && !deleteTarget && <p className="personal-hint" role="alert">{errorText}</p>}
              {selectedProvider && <ProviderModelList key={selectedProvider.id} provider={selectedProvider} copy={copy}
                fetching={fetchingIds.has(selectedProvider.id)} onRefresh={refreshModels} onModelEnabledChange={setModelEnabled} />}
            </form>
          ) : (
            <>
              <h1 ref={headingRef} id="settings-title" tabIndex={-1}>{copy.select}</h1>
              <div className="personal-settings">
                {!providers && !loadFailed && <p className="personal-hint" role="status">{copy.loading}</p>}
                {loadFailed && (
                  <SettingsCard>
                    <SettingsRow label={<span role="alert">{copy.loadError}</span>}>
                      <Button onClick={() => { setLoadFailed(false); setAttempt((previous) => previous + 1); }}>{copy.retry}</Button>
                    </SettingsRow>
                  </SettingsCard>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

type ProviderModels = {
  status: "loaded" | "error" | "disabled";
  models: string[];
  metadata: Record<string, ModelMetadata>;
};

function ModelRow({ modelId, metadata, copy, disabled, onToggle }: {
  modelId: string;
  metadata?: ModelMetadata;
  copy: (typeof copyByLanguage)[Language];
  disabled: boolean;
  onToggle: (enabled: boolean) => Promise<boolean>;
}) {
  const [saving, setSaving] = useState(false);
  const hasModelIcon = modelMappings.some(({ keywords }) =>
    keywords.some((keyword) => new RegExp(keyword, "i").test(modelId)));
  const enabled = !disabled;
  const displayName = modelDisplayName(metadata?.name ?? modelId);
  return (
    <li className="provider-model-item" data-has-logo={hasModelIcon ? "true" : "false"}>
      {hasModelIcon && <span className="provider-model-logo" aria-hidden="true">
        <ModelIcon model={modelId} type="color" size={16} />
      </span>}
      <div className="provider-model-copy">
        <div className="provider-model-name">
          {metadata?.name && <strong>{modelDisplayName(metadata.name)}</strong>}
          <code>{modelId}</code>
        </div>
      </div>
      <Switch className="provider-model-toggle" label={enabled ? copy.disableModel(displayName) : copy.enableModel(displayName)}
        checked={enabled} disabled={saving} onToggle={async () => {
          setSaving(true);
          await onToggle(!enabled);
          setSaving(false);
        }} />
    </li>
  );
}

function ProviderModelList({ provider, copy, fetching, onRefresh, onModelEnabledChange }: {
  provider: Provider;
  copy: (typeof copyByLanguage)[Language];
  fetching: boolean;
  onRefresh: (provider: Provider) => void;
  onModelEnabledChange: (provider: Provider, modelId: string, enabled: boolean) => Promise<boolean>;
}) {
  const { enabled, apiKey } = provider;
  const desktop = isTauri();
  const canQuery = desktop && enabled && !!apiKey;

  function renderModels() {
    const cache = provider.modelCache;
    const models = cache?.models;
    const metadata = cache?.metadata ?? {};
    const disabledModels = new Set(cache?.disabledModels ?? []);
    let status: string | null = null;
    if (!enabled) status = copy.providerDisabled;
    else if (!cache && !fetching) status = desktop ? copy.notFetched : copy.desktopModels;
    return (
      <>
        {status && <p role="status">{status}</p>}
        {models && (models.length ? <ul>{models.map((model) => <ModelRow key={model} modelId={model}
          metadata={metadata[model]} copy={copy} disabled={disabledModels.has(model)}
          onToggle={(enabled) => onModelEnabledChange(provider, model, enabled)} />)}</ul> : <p>{copy.noModels}</p>)}
      </>
    );
  }

  return (
    <section className="provider-model-groups" aria-labelledby="provider-models-title">
      <header className="provider-model-heading">
        <div className="provider-model-heading-title">
          <h2 id="provider-models-title">{copy.models}</h2>
          {canQuery && <Button variant="icon" className="provider-model-refresh" aria-label={copy.refreshModels}
            data-tooltip={fetching ? undefined : copy.refreshModels} aria-busy={fetching}
            disabled={fetching} onClick={() => onRefresh(provider)}>
            <RefreshCw size={14} aria-hidden="true" />
            <LoadingBar active={fetching} />
          </Button>}
        </div>
      </header>
      {apiKey ? (provider.modelCache || !fetching) && <div className="provider-model-list">{renderModels()}</div>
        : <p className="personal-hint">{copy.noKey}</p>}
    </section>
  );
}

function ProviderMoreMenu({ label, tooltip, removeLabel, disabled, onDelete }: {
  label: string;
  tooltip: string;
  removeLabel: string;
  disabled: boolean;
  onDelete: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  return (
    <>
      <Button ref={trigger} variant="icon" className="provider-more-button" popoverTarget={id}
        aria-label={label} data-tooltip={tooltip} disabled={disabled}>
        <EllipsisVertical size={16} aria-hidden="true" />
      </Button>
      <div ref={menu} className="provider-more-menu" id={id} popover="auto" aria-label={label}>
        <button type="button" className="provider-delete-item" autoFocus disabled={disabled}
          onClick={() => { menu.current?.hidePopover(); trigger.current?.focus(); onDelete(); }}>
          {removeLabel}
        </button>
      </div>
    </>
  );
}

function ProviderAvatar({ provider, name = provider.name }: { provider: Pick<Provider, "name" | "avatarHue">; name?: string }) {
  return (
    <span className="provider-avatar" aria-hidden="true"
      style={{ backgroundColor: `hsl(${(provider.avatarHue ?? 0) / 1000} 68% 78%)` }}>
      {Array.from((Array.from(name.trim())[0] ?? "").toUpperCase())[0] || "?"}
    </span>
  );
}

function ProviderKeyInput({ id, value, copy, onChange }: {
  id: string;
  value: string;
  copy: (typeof copyByLanguage)[Language];
  onChange: (value: string) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const [copyState, setCopyState] = useState<"copyKey" | "copiedKey" | "copyFailed">("copyKey");
  useEffect(() => {
    if (copyState === "copyKey") return;
    const timer = window.setTimeout(() => setCopyState("copyKey"), 1600);
    return () => window.clearTimeout(timer);
  }, [copyState]);
  async function copyValue() {
    try {
      if (isTauri()) await writeText(value);
      else await navigator.clipboard.writeText(value);
      setCopyState("copiedKey");
    } catch { setCopyState("copyFailed"); }
  }
  const label = revealed ? copy.hideKey : copy.showKey;
  const toggleReveal = () => setRevealed((current) => !current);
  return (
    <div className="provider-key-field" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setRevealed(false);
    }} onKeyDown={(event) => {
      if (!event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || event.key !== "F8") return;
      event.preventDefault();
      if (value.length > 0 && !event.repeat) toggleReveal();
    }}>
      <input className="provider-input" id={id} type={revealed ? "text" : "password"} autoComplete="new-password"
        dir="ltr" aria-label={copy.apiKey} spellCheck={false}
        value={value} onChange={(event) => {
          const next = event.target.value;
          setCopyState("copyKey");
          if (!next) setRevealed(false);
          onChange(next);
        }} />
      {value.length > 0 && (
        <button type="button" className="provider-key-reveal provider-key-copy" aria-label={copy[copyState]}
          data-tooltip={copy[copyState]} onClick={copyValue}>
          {copyState === "copiedKey" ? <Check size={16} /> : copyState === "copyFailed" ? <X size={16} /> : <Copy size={16} />}
        </button>
      )}
      {value.length > 0 && (
        <button type="button" className="provider-key-reveal" aria-label={label} data-tooltip={label} aria-controls={id} aria-keyshortcuts="Alt+F8"
          onMouseDown={(event) => event.preventDefault()} onClick={toggleReveal}>
          {revealed ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}

function normalizeHeaders(headers: Header[]) {
  if (headers.some(({ value }) => /[\r\n]/.test(value))) return null;
  const normalized = headers.map(({ name, value }) => ({ name: name.trim(), value: value.trim() }))
    .filter(({ name, value }) => name || value);
  const names = new Set<string>();
  for (const { name } of normalized) {
    const key = name.toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || names.has(key)) return null;
    names.add(key);
  }
  return normalized;
}

function parseHeadersJson(text: string): Header[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  const values = new Map<string, unknown>(Object.entries(parsed));
  const headers: Header[] = [];
  // Read the original key order and reject duplicates that JSON.parse would collapse.
  for (const [, property, colon] of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?/gs)) {
    if (!colon) continue;
    const name: string = JSON.parse(property);
    const value = values.get(name);
    if (typeof value !== "string" || !name.trim()) return null;
    headers.push({ name, value });
    values.delete(name);
  }
  return values.size === 0 ? headers : null;
}

function readHeadersDraft(draft: HeadersDraft) {
  const rows = draft.mode === "list" ? draft.rows : parseHeadersJson(draft.text);
  return rows && normalizeHeaders(rows);
}

function ProviderHeadersEditor({ copy, draft, onChange }: {
  copy: (typeof copyByLanguage)[Language];
  draft: HeadersDraft;
  onChange: (draft: HeadersDraft) => void;
}) {
  const id = useId();
  const rows = draft.mode === "list" ? draft.rows : parseHeadersJson(draft.text);
  const normalized = rows && normalizeHeaders(rows);
  const error = rows ? copy.invalidHeaders : copy.invalidHeadersJson;
  const modeLabel = draft.mode === "json" ? copy.editHeadersList : copy.editHeadersJson;
  const ModeIcon = draft.mode === "json" ? List : Braces;

  function switchMode() {
    if (!normalized) return;
    if (draft.mode === "json") {
      onChange({ mode: "list", rows: normalized });
    } else {
      const properties = normalized.map(({ name, value }) => [name, value] as const);
      const text = JSON.stringify(Object.fromEntries(properties), normalized.map(({ name }) => name), 2);
      onChange({ mode: "json", text });
    }
  }

  function updateRow(index: number, field: keyof Header, value: string, rows: Header[]) {
    onChange({ mode: "list", rows: rows.map((row, position) => position === index ? { ...row, [field]: value } : row) });
  }

  return (
    <div className="provider-headers" role="group" aria-labelledby={`${id}-label`}>
      <div className="provider-headers-heading">
        <span id={`${id}-label`}>{copy.headers}</span>
        <Button variant="icon" className="provider-headers-mode" aria-label={modeLabel} data-tooltip={modeLabel}
          disabled={!normalized} onClick={switchMode}>
          <ModeIcon size={16} aria-hidden="true" />
        </Button>
      </div>
      {draft.mode === "json" ? (
        <textarea className="provider-input provider-headers-json" dir="ltr" rows={5}
          aria-label={copy.headersJson} aria-invalid={!normalized}
          aria-describedby={normalized ? undefined : `${id}-error`}
          spellCheck={false} autoComplete="off" value={draft.text}
          onChange={(event) => onChange({ mode: "json", text: event.target.value })} />
      ) : (
        <>
          {draft.rows.map(({ name, value }, index) => (
            <div className="provider-header" key={index}>
              <input className="provider-input" aria-label={`${copy.headerName} ${index + 1}`} placeholder={copy.headerName} value={name}
                onChange={(event) => updateRow(index, "name", event.target.value, draft.rows)} />
              <input className="provider-input" type="password" autoComplete="new-password" aria-label={`${copy.headerValue} ${index + 1}`}
                placeholder={copy.headerValue} value={value} onChange={(event) => updateRow(index, "value", event.target.value, draft.rows)} />
              <Button className="provider-icon-button" aria-label={`${copy.removeHeader} ${index + 1}`}
                data-tooltip={`${copy.removeHeader} ${index + 1}`}
                onClick={() => onChange({ mode: "list", rows: draft.rows.filter((_, position) => position !== index) })}>
                <X size={16} aria-hidden="true" />
              </Button>
            </div>
          ))}
          <Button className="provider-action provider-add-header"
            onClick={() => onChange({ mode: "list", rows: [...draft.rows, { name: "", value: "" }] })}>
            <Plus size={14} aria-hidden="true" />{copy.addHeader}
          </Button>
        </>
      )}
      {!normalized && <p className="personal-hint" id={`${id}-error`} role="status">{error}</p>}
    </div>
  );
}

function AddProviderDialog({ language, saving, onDismiss, onSave }: {
  language: Language;
  saving: boolean;
  onDismiss: () => void;
  onSave: (provider: Provider) => Promise<boolean>;
}) {
  const copy = copyByLanguage[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [protocol, setProtocol] = useState<Protocol>("CHAT_COMPLETIONS");
  const [endpoint, setEndpoint] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [headers, setHeaders] = useState<HeadersDraft>({ mode: "list", rows: [] });
  const [error, setError] = useState<{ id: string; kind: "invalidUrl" | "saveError" } | null>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  const normalizedHeaders = readHeadersDraft(headers);
  const complete = !!name.trim() && normalizedHeaders !== null
    && (headers.mode === "json" || headers.rows.every(({ name }) => !!name.trim()));

  const dismiss = () => closeProviderDialog(dialog.current);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!complete || !normalizedHeaders || saving || dialog.current?.dataset.closing) return;
    const resolvedEndpoint = endpoint.trim() || protocols[protocol][1];
    if (!validProviderEndpoint(resolvedEndpoint)) {
      setError({ id: crypto.randomUUID(), kind: "invalidUrl" });
      return;
    }
    const saved = await onSave({
      id: crypto.randomUUID(), name: name.trim(), protocol, endpoint: resolvedEndpoint,
      apiKey: apiKey.trim(), headers: normalizedHeaders, enabled: true,
    });
    if (saved) void dismiss();
    else setError({ id: crypto.randomUUID(), kind: "saveError" });
  }

  return (
    <dialog ref={dialog} className="provider-add-dialog personal-settings" aria-labelledby="provider-add-title"
      onMouseDown={startWindowDragFromDialogBackdrop}
      onCancel={(event) => { event.preventDefault(); if (!saving) void dismiss(); }}
      onClose={(event) => { if (!event.currentTarget.open) onDismiss(); }}>
      <header className="provider-add-heading">
        <h2 id="provider-add-title">{copy.add}</h2>
        <Button variant="icon" className="provider-add-close" aria-label={copy.close} data-tooltip={copy.close}
          disabled={saving} onClick={() => void dismiss()}>
          <X size={18} aria-hidden="true" />
        </Button>
      </header>
      <form autoComplete="off" onSubmit={(event) => void submit(event)}>
        <div className="provider-add-blocks">
          <fieldset disabled={saving}>
            <legend><label htmlFor="new-provider-name">{copy.name}</label></legend>
            <input autoFocus className="provider-input" id="new-provider-name" value={name} onChange={(event) => setName(event.target.value)} />
          </fieldset>
          <fieldset disabled={saving}>
            <legend><span id="new-provider-protocol-label">{copy.protocol}</span></legend>
            <SettingsDropdown id="new-provider-protocol" labelId="new-provider-protocol-label" className="provider-protocol-trigger"
              value={protocol} options={protocolOptions} labelFor={protocolLabel} disabled={saving} onChange={setProtocol} />
          </fieldset>
          <fieldset disabled={saving}>
            <legend><label htmlFor="new-provider-endpoint">{copy.endpoint}</label></legend>
            <input className="provider-input" id="new-provider-endpoint" dir="ltr" value={endpoint}
              placeholder={protocols[protocol][1]} onChange={(event) => {
                setEndpoint(event.target.value);
                if (error?.kind === "invalidUrl") setError(null);
              }} />
          </fieldset>
          <fieldset disabled={saving}>
            <legend><label htmlFor="new-provider-key">{copy.apiKey}</label></legend>
            <ProviderKeyInput id="new-provider-key" value={apiKey} copy={copy} onChange={setApiKey} />
          </fieldset>
          <fieldset disabled={saving}>
            <ProviderHeadersEditor copy={copy} draft={headers} onChange={setHeaders} />
          </fieldset>
        </div>
        <div className="personal-actions provider-form-actions">
          <Button disabled={saving} onClick={() => void dismiss()}>{copy.cancel}</Button>
          <Button type="submit" className="provider-add-save" disabled={!complete || saving}>{copy.save}</Button>
        </div>
      </form>
      <Alert topLayer closeLabel={copy.close} notices={error ? [{ ...error, message: copy[error.kind] }] : []}
        onDismiss={(id) => setError((current) => current?.id === id ? null : current)} />
    </dialog>
  );
}

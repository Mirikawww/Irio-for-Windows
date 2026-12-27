use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

pub(crate) mod generation;

static PROVIDER_SETTINGS_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub(crate) enum Protocol {
    ChatCompletions,
    Responses,
    Anthropic,
    Gemini,
    GeminiInteractions,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Header {
    name: String,
    value: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyKey {
    #[serde(default)]
    name: String,
    value: String,
    #[serde(default = "default_enabled")]
    enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model_cache: Option<ModelCache>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelCache {
    models: Vec<String>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    metadata: HashMap<String, ModelMetadata>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    disabled_models: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelMetadata {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    context_length: Option<u64>,
    #[serde(default)]
    input_modalities: Vec<String>,
    #[serde(default)]
    output_modalities: Vec<String>,
    #[serde(default)]
    capabilities: Vec<String>,
}

fn default_enabled() -> bool {
    true
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Provider {
    id: String,
    name: String,
    protocol: Protocol,
    endpoint: String,
    #[serde(default)]
    api_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model_cache: Option<ModelCache>,
    headers: Vec<Header>,
    enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    avatar_hue: Option<u32>,
}

fn normalize_providers(providers: &mut [Provider]) -> Result<(), &'static str> {
    let mut ids = HashSet::new();
    for provider in providers {
        if !ids.insert(&provider.id) {
            return Err("Duplicate provider ID");
        }
        provider.api_key = provider.api_key.trim().to_owned();
        if provider.api_key.is_empty() {
            provider.model_cache = None;
        }
    }
    Ok(())
}

// Read the old array only at the storage boundary. Stable IDs also migrate saved model choices.
fn expand_provider(mut entry: Value, providers: &mut Vec<Provider>) -> Result<(), String> {
    let keys: Vec<LegacyKey> = match entry.get_mut("apiKeys") {
        Some(value) => serde_json::from_value(value.take()).map_err(|_| "Invalid saved keys")?,
        None => Vec::new(),
    };
    let base: Provider = serde_json::from_value(entry).map_err(|_| "Invalid provider settings")?;
    if keys.is_empty() {
        providers.push(base);
        return Ok(());
    }
    let split = keys.len() > 1;
    for (index, key) in keys.into_iter().enumerate() {
        let mut provider = base.clone();
        if index > 0 {
            provider.id = format!("{}:key:{index}", base.id);
        }
        if split {
            let name = key.name.trim();
            provider.name = if name.is_empty() {
                format!("{} {}", base.name, index + 1)
            } else {
                format!("{} {name}", base.name)
            };
        }
        provider.enabled &= key.enabled;
        provider.api_key = key.value;
        provider.model_cache = key.model_cache;
        providers.push(provider);
    }
    Ok(())
}

#[derive(Default)]
struct StoredProviders {
    providers: Vec<Provider>,
    retired: Vec<Value>,
}

fn decode_provider_settings(bytes: &[u8]) -> Result<StoredProviders, String> {
    // Keep retired entries in encrypted storage without exposing them to the client.
    let entries: Vec<Value> = serde_json::from_slice(bytes).map_err(|_| "Invalid provider settings")?;
    let mut providers = Vec::<Provider>::new();
    let mut retired = Vec::new();
    for entry in entries {
        if entry["protocol"] == "MINIMAX_VIDEO" {
            retired.push(entry);
        } else {
            expand_provider(entry, &mut providers)?;
        }
    }
    normalize_providers(&mut providers)?;
    Ok(StoredProviders { providers, retired })
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("providers.dpapi"))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn load_provider_settings(app: AppHandle) -> Result<Vec<Provider>, String> {
    let _guard = PROVIDER_SETTINGS_LOCK
        .lock()
        .map_err(|_| "Provider settings unavailable")?;
    Ok(read_provider_settings(&app)?.providers)
}

fn read_provider_settings(app: &AppHandle) -> Result<StoredProviders, String> {
    match std::fs::read(settings_path(&app)?) {
        Ok(bytes) => decode_provider_settings(&protect(&bytes, false)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(StoredProviders::default()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub(crate) fn save_provider_settings(
    app: AppHandle,
    mut providers: Vec<Provider>,
) -> Result<(), String> {
    let _guard = PROVIDER_SETTINGS_LOCK
        .lock()
        .map_err(|_| "Provider settings unavailable")?;
    normalize_providers(&mut providers)?;
    let previous = read_provider_settings(&app)?;
    preserve_model_caches(&mut providers, &previous.providers);
    write_provider_settings(&app, &providers, &previous.retired)
}

fn preserve_model_caches(providers: &mut [Provider], previous: &[Provider]) {
    for provider in providers {
        let requested = provider.model_cache.take().map(|cache| cache.disabled_models);
        provider.model_cache = previous.iter()
            .find(|old| old.id == provider.id && old.api_key == provider.api_key)
            .and_then(|old| old.model_cache.clone())
            .map(|mut cache| {
                if let Some(disabled) = requested {
                    cache.disabled_models = disabled.into_iter()
                        .filter(|model| cache.models.contains(model))
                        .collect();
                }
                cache
            });
    }
}

fn encode_provider_settings(providers: &[Provider], retired: &[Value]) -> Result<Vec<u8>, String> {
    if retired.is_empty() {
        return serde_json::to_vec(providers).map_err(|_| "Invalid provider settings".into());
    }
    let mut entries = providers.iter().map(serde_json::to_value)
        .collect::<Result<Vec<_>, _>>().map_err(|_| "Invalid provider settings")?;
    entries.extend_from_slice(retired);
    serde_json::to_vec(&entries).map_err(|_| "Invalid provider settings".into())
}

fn write_provider_settings(app: &AppHandle, providers: &[Provider], retired: &[Value]) -> Result<(), String> {
    let bytes = encode_provider_settings(providers, retired)?;
    let encrypted = protect(&bytes, true)?;
    let path = settings_path(&app)?;
    std::fs::create_dir_all(path.parent().ok_or("Settings directory unavailable")?)
        .map_err(|error| error.to_string())?;
    super::write_profile_file(&path, &encrypted)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderModels {
    status: ModelListStatus,
    models: Vec<String>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    metadata: HashMap<String, ModelMetadata>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum ModelListStatus {
    Loaded,
    Error,
    Disabled,
}

fn model_list_url(provider: &Provider) -> Option<reqwest::Url> {
    let mut url = reqwest::Url::parse(provider.endpoint.trim()).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    let path = url.path().trim_end_matches('/');
    let base = [
        "/chat/completions",
        "/responses",
        "/messages",
        "/interactions",
    ]
    .into_iter()
    .find_map(|suffix| path.strip_suffix(suffix))
    .unwrap_or(path);
    let gemini = matches!(
        provider.protocol,
        Protocol::Gemini | Protocol::GeminiInteractions
    );
    let base = if gemini {
        base.rsplit_once("/models/")
            .filter(|(_, model)| {
                model.ends_with(":generateContent") || model.ends_with(":streamGenerateContent")
            })
            .map_or(base, |(base, _)| base)
    } else {
        base
    };
    let path = if base.ends_with("/models") {
        base.to_owned()
    } else if provider.protocol == Protocol::Anthropic && !base.ends_with("/v1") {
        format!("{base}/v1/models")
    } else if gemini && !base.ends_with("/v1") && !base.ends_with("/v1beta") {
        format!("{base}/v1beta/models")
    } else {
        format!("{base}/models")
    };
    url.set_path(&path);
    url.set_fragment(None);
    Some(url)
}

fn model_ids(protocol: Protocol, body: &Value) -> Result<Vec<String>, ()> {
    let gemini = matches!(protocol, Protocol::Gemini | Protocol::GeminiInteractions);
    let field = if gemini { "models" } else { "data" };
    let rows = body.get(field).or_else(|| body.get("models"));
    if gemini
        && rows.is_none()
        && body
            .as_object()
            .is_some_and(|object| object.is_empty() || object.contains_key("nextPageToken"))
    {
        return Ok(vec![]);
    }
    let rows = rows.and_then(Value::as_array).ok_or(())?;
    Ok(rows
        .iter()
        .filter_map(|row| {
            let id = if gemini {
                let name = row.get("name")?.as_str()?;
                name.strip_prefix("models/").unwrap_or(name)
            } else {
                row.get("id")
                    .and_then(Value::as_str)
                    .or_else(|| row.as_str())?
            }
            .trim();
            (!id.is_empty()).then(|| id.to_owned())
        })
        .collect())
}

fn next_model_page(protocol: Protocol, body: &Value) -> Option<(&'static str, &str)> {
    match protocol {
        Protocol::Gemini | Protocol::GeminiInteractions => {
            Some(("pageToken", body.get("nextPageToken")?.as_str()?))
        }
        Protocol::Anthropic if body.get("has_more").and_then(Value::as_bool) == Some(true) => {
            Some(("after_id", body.get("last_id")?.as_str()?))
        }
        _ => None,
    }
    .filter(|(_, cursor)| !cursor.is_empty())
}

async fn fetch_models(
    client: &reqwest::Client,
    provider: &Provider,
) -> ProviderModels {
    let cached_models = provider
        .model_cache
        .as_ref()
        .map(|cache| cache.models.clone())
        .unwrap_or_default();
    let cached_metadata = provider
        .model_cache
        .as_ref()
        .map(|cache| cache.metadata.clone())
        .unwrap_or_default();
    let (status, models) = if !provider.enabled || provider.api_key.is_empty() {
        (ModelListStatus::Disabled, cached_models)
    } else {
        match request_models(client, provider).await {
            Ok(models) => (ModelListStatus::Loaded, models),
            Err(()) => (ModelListStatus::Error, cached_models),
        }
    };
    ProviderModels {
        status,
        models,
        metadata: cached_metadata,
    }
}

fn model_catalog_metadata(
    body: &Value,
    requested: &HashSet<String>,
) -> HashMap<String, ModelMetadata> {
    let rows = body
        .get("data")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let metadata: HashMap<String, ModelMetadata> = requested
        .iter()
        .filter_map(|requested_id| {
            let exact = rows
                .iter()
                .find(|model| model.get("id").and_then(Value::as_str) == Some(requested_id));
            let model = if exact.is_some() || requested_id.contains('/') {
                exact
            } else {
                let mut matches = rows.iter().filter(|model| {
                    model
                        .get("id")
                        .and_then(Value::as_str)
                        .and_then(|id| id.split_once('/').map(|(_, slug)| slug))
                        == Some(requested_id)
                });
                let first = matches.next();
                if matches.next().is_none() {
                    first
                } else {
                    None
                }
            }?;
            Some((requested_id.clone(), model))
        })
        .map(|(id, model)| {
            let architecture = model.get("architecture");
            let input_modalities = architecture
                .and_then(|value| value.get("input_modalities"))
                .and_then(Value::as_array)
                .map(|values| {
                    values
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            let output_modalities = architecture
                .and_then(|value| value.get("output_modalities"))
                .and_then(Value::as_array)
                .map(|values| {
                    values
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default();
            let parameters = model
                .get("supported_parameters")
                .and_then(Value::as_array)
                .map(|values| {
                    values
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<HashSet<_>>()
                })
                .unwrap_or_default();
            let mut capabilities = Vec::new();
            if parameters.contains("tools") || parameters.contains("tool_choice") {
                capabilities.push("tools".into());
            }
            if parameters.contains("reasoning") || parameters.contains("include_reasoning") {
                capabilities.push("reasoning".into());
            }
            if parameters.contains("structured_outputs") || parameters.contains("response_format") {
                capabilities.push("structuredOutputs".into());
            }
            let context_length = model
                .get("context_length")
                .and_then(Value::as_u64)
                .or_else(|| model.get("top_provider")?.get("context_length")?.as_u64());
            let name = model.get("name").and_then(Value::as_str).map(str::to_owned);
            (
                id,
                ModelMetadata {
                    name,
                    context_length,
                    input_modalities,
                    output_modalities,
                    capabilities,
                },
            )
        })
        .collect();

    metadata
}

async fn request_model_catalog_metadata(
    client: &reqwest::Client,
    model_ids: &[String],
) -> HashMap<String, ModelMetadata> {
    let requested: HashSet<String> = model_ids.iter().cloned().collect();
    if requested.is_empty() {
        return HashMap::new();
    }
    let url = reqwest::Url::parse("https://api.relithy.space/models").unwrap();
    let response = client
        .get(url)
        .timeout(Duration::from_secs(20))
        .send()
        .await;
    let Ok(response) = response else {
        return HashMap::new();
    };
    if !response.status().is_success() {
        return HashMap::new();
    }
    let Ok(body) = response.json::<Value>().await else {
        return HashMap::new();
    };
    model_catalog_metadata(&body, &requested)
}

fn generation_headers(protocol: Protocol, provider: &Provider, accept: &str) -> Result<reqwest::header::HeaderMap, String> {
    use reqwest::header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, AUTHORIZATION};
    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT, HeaderValue::from_str(accept).map_err(|_| "Invalid response type")?);
    if protocol == Protocol::Anthropic { headers.insert("anthropic-version", HeaderValue::from_static("2023-06-01")); }
    for header in &provider.headers {
        let name = HeaderName::try_from(&header.name).map_err(|_| "Invalid provider header")?;
        let mut value = HeaderValue::from_str(&header.value).map_err(|_| "Invalid provider header value")?;
        value.set_sensitive(true);
        headers.insert(name, value);
    }
    if matches!(protocol, Protocol::Gemini | Protocol::GeminiInteractions) {
        let mut value = HeaderValue::from_str(&provider.api_key).map_err(|_| "Invalid API key")?;
        value.set_sensitive(true);
        headers.insert("x-goog-api-key", value);
    } else if protocol == Protocol::Anthropic {
        let mut value = HeaderValue::from_str(&provider.api_key).map_err(|_| "Invalid API key")?;
        value.set_sensitive(true);
        headers.insert("x-api-key", value);
    } else {
        let mut value = HeaderValue::from_str(&format!("Bearer {}", provider.api_key)).map_err(|_| "Invalid API key")?;
        value.set_sensitive(true);
        headers.insert(AUTHORIZATION, value);
    }
    Ok(headers)
}

async fn request_models(
    client: &reqwest::Client,
    provider: &Provider,
) -> Result<Vec<String>, ()> {
    let url = model_list_url(provider).ok_or(())?;
    let protocol = provider.protocol;
    let headers = generation_headers(protocol, provider, "application/json").map_err(|_| ())?;

    let deadline = Instant::now() + Duration::from_secs(20);
    let mut models = Vec::new();
    let mut seen = HashSet::new();
    let mut page = url.clone();
    loop {
        let remaining = deadline.checked_duration_since(Instant::now()).ok_or(())?;
        let response = client
            .get(page)
            .headers(headers.clone())
            .timeout(remaining)
            .send()
            .await
            .map_err(|_| ())?;
        if !response.status().is_success() {
            return Err(());
        }
        let body = response.json::<Value>().await.map_err(|_| ())?;
        models.extend(model_ids(protocol, &body)?);
        let Some((parameter, cursor)) = next_model_page(protocol, &body) else {
            break;
        };
        if !seen.insert(cursor.to_owned()) {
            return Err(());
        }
        page = url.clone();
        page.query_pairs_mut().append_pair(parameter, cursor);
    }
    models.sort_unstable();
    models.dedup();
    Ok(models)
}

#[tauri::command]
pub(crate) async fn fetch_provider_models(
    app: AppHandle,
    provider_id: String,
    endpoint: String,
    protocol: Protocol,
) -> Result<ProviderModels, String> {
    let providers = load_provider_settings(app.clone())?;
    let provider = providers
        .into_iter()
        .find(|provider| provider.id == provider_id)
        .ok_or("Provider not found")?;
    if provider.endpoint != endpoint || provider.protocol != protocol {
        return Err("Provider connection changed".into());
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Unable to initialize model service")?;
    let mut group = fetch_models(&client, &provider).await;
    if matches!(group.status, ModelListStatus::Loaded) {
        let catalog = request_model_catalog_metadata(&client, &group.models).await;
        group.metadata.retain(|model, _| group.models.contains(model));
        group.metadata.extend(catalog);
    }
    let _guard = PROVIDER_SETTINGS_LOCK
        .lock()
        .map_err(|_| "Provider settings unavailable")?;
    let StoredProviders { providers: mut latest_providers, retired } = read_provider_settings(&app)?;
    let latest_provider = latest_providers
        .iter_mut()
        .find(|item| item.id == provider_id)
        .ok_or("Provider not found")?;
    if latest_provider.endpoint != provider.endpoint
        || latest_provider.protocol != provider.protocol
        || latest_provider.headers != provider.headers
        || latest_provider.enabled != provider.enabled
        || latest_provider.api_key != provider.api_key
    {
        return Err("Provider settings changed while fetching models".into());
    }
    if matches!(group.status, ModelListStatus::Loaded) {
        let mut disabled_models = latest_provider.model_cache.take()
            .map(|cache| cache.disabled_models).unwrap_or_default();
        disabled_models.retain(|model| group.models.contains(model));
        latest_provider.model_cache = Some(ModelCache {
            models: group.models.clone(),
            metadata: group.metadata.clone(),
            disabled_models,
        });
        write_provider_settings(&app, &latest_providers, &retired)?;
    }
    Ok(group)
}

#[cfg(windows)]
fn protect(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use windows::Win32::{
        Foundation::{HLOCAL, LocalFree},
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
    };
    use windows::core::PCWSTR;

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(bytes.len()).map_err(|_| "Provider settings are too large")?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: DPAPI reads input for this call and allocates the returned buffer with LocalAlloc.
    unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
        .map_err(|error| error.to_string())?;
        if output.pbData.is_null() {
            return Err("Windows returned an empty provider settings buffer".into());
        }
        let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Ok(result)
    }
}

#[cfg(not(windows))]
fn protect(_bytes: &[u8], _encrypt: bool) -> Result<Vec<u8>, String> {
    Err("Provider settings require Windows credential protection".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn provider_json() -> serde_json::Value {
        json!({
            "id": "example", "name": "Example", "protocol": "CHAT_COMPLETIONS",
            "endpoint": "https://example.com", "headers": [], "enabled": true
        })
    }

    #[test]
    fn retired_video_protocol_is_rejected_for_new_providers() {
        let mut retired = provider_json();
        retired["protocol"] = json!("MINIMAX_VIDEO");
        assert!(serde_json::from_value::<Provider>(retired).is_err());
    }

    #[test]
    fn retired_video_settings_survive_edits_without_entering_the_active_list() {
        let retired = json!({"id":"old", "protocol":"MINIMAX_VIDEO", "apiKey":"legacy"});
        let bytes = serde_json::to_vec(&[retired.clone(), provider_json()]).unwrap();
        let mut stored = decode_provider_settings(&bytes).unwrap();
        assert_eq!(stored.providers.len(), 1);
        assert_eq!(stored.providers[0].id, "example");
        stored.providers[0].name = "Edited".into();
        let saved = encode_provider_settings(&stored.providers, &stored.retired).unwrap();
        let loaded = decode_provider_settings(&saved).unwrap();
        assert_eq!(loaded.providers[0].name, "Edited");
        assert_eq!(loaded.retired, vec![retired]);
    }

    #[test]
    fn model_list_urls_preserve_gateway_paths_and_query_parameters() {
        let mut provider: Provider = serde_json::from_value(provider_json()).unwrap();
        provider.endpoint =
            "https://example.com/gateway/v1/chat/completions?project=one#fragment".into();
        assert_eq!(
            model_list_url(&provider).unwrap().as_str(),
            "https://example.com/gateway/v1/models?project=one"
        );
        provider.protocol = Protocol::Anthropic;
        provider.endpoint = "https://example.com/gateway/".into();
        assert_eq!(
            model_list_url(&provider).unwrap().path(),
            "/gateway/v1/models"
        );
        provider.protocol = Protocol::GeminiInteractions;
        provider.endpoint = "https://example.com/v1beta/models/gemini:generateContent".into();
        assert_eq!(model_list_url(&provider).unwrap().path(), "/v1beta/models");
    }

    #[test]
    fn model_catalog_metadata_matches_fetched_ids_and_extracts_capabilities() {
        let requested = HashSet::from(["openai/gpt-4".to_owned()]);
        let catalog = json!({"data": [
            {
                "id": "openai/gpt-4", "name": "GPT-4", "context_length": 8192,
                "architecture": {"input_modalities": ["text", "image"], "output_modalities": ["text"]},
                "supported_parameters": ["tools", "reasoning", "structured_outputs"]
            },
            {"id": "anthropic/claude", "name": "Claude", "context_length": 200000}
        ]});
        let metadata = model_catalog_metadata(&catalog, &requested);
        let model = metadata.get("openai/gpt-4").unwrap();
        assert_eq!(model.name.as_deref(), Some("GPT-4"));
        assert_eq!(model.context_length, Some(8192));
        assert_eq!(model.input_modalities, ["text", "image"]);
        assert_eq!(model.output_modalities, ["text"]);
        assert_eq!(
            model.capabilities,
            ["tools", "reasoning", "structuredOutputs"]
        );
        assert_eq!(metadata.len(), 1);
    }

    #[test]
    fn codex_auto_review_metadata_is_read_from_the_shared_catalog() {
        let requested = HashSet::from(["codex-auto-review".to_owned()]);
        let catalog = json!({"data": [{
            "id": "codex-auto-review",
            "name": "Codex Auto Review",
            "context_length": 272000
        }]});
        let metadata = model_catalog_metadata(&catalog, &requested);
        let model = metadata.get("codex-auto-review").unwrap();
        assert_eq!(model.name.as_deref(), Some("Codex Auto Review"));
        assert_eq!(model.context_length, Some(272_000));
        assert!(model.input_modalities.is_empty());
    }

    #[test]
    fn matches_unqualified_ids_only_when_catalog_slug_is_unique() {
        let catalog = json!({"data": [
            {"id": "openai/gpt-6.2-sol", "name": "OpenAI: GPT-6.2 Sol"},
            {"id": "first/shared", "name": "First: Shared"},
            {"id": "second/shared", "name": "Second: Shared"}
        ]});
        let requested = HashSet::from([
            "gpt-6.2-sol".to_owned(),
            "shared".to_owned(),
            "first/shared".to_owned(),
            "other/gpt-6.2-sol".to_owned(),
        ]);
        let metadata = model_catalog_metadata(&catalog, &requested);
        assert_eq!(
            metadata["gpt-6.2-sol"].name.as_deref(),
            Some("OpenAI: GPT-6.2 Sol")
        );
        assert_eq!(
            metadata["first/shared"].name.as_deref(),
            Some("First: Shared")
        );
        assert!(!metadata.contains_key("shared"));
        assert!(!metadata.contains_key("other/gpt-6.2-sol"));
    }

    #[test]
    fn legacy_keys_split_into_stable_independent_providers() {
        let mut multi = provider_json();
        multi["headers"] = json!([{"name":"X-Project", "value":"project"}]);
        multi["apiKeys"] = json!([
            {"name":"Primary", "value":"first", "modelCache":{"models":["a"]}},
            {"name":"Backup", "value":"second", "enabled":false, "modelCache":{"models":["b"], "disabledModels":["b"]}}
        ]);
        let bytes = serde_json::to_vec(&[multi]).unwrap();
        let first = decode_provider_settings(&bytes).unwrap();
        let rows = serde_json::to_value(&first.providers).unwrap();
        assert_eq!(rows.as_array().unwrap().len(), 2);
        assert_eq!(rows[0]["id"], "example");
        assert_eq!(rows[1]["id"], "example:key:1");
        assert_eq!(rows[0]["name"], "Example Primary");
        assert_eq!(rows[1]["name"], "Example Backup");
        assert_eq!(rows[0]["apiKey"], "first");
        assert_eq!(rows[1]["apiKey"], "second");
        assert_eq!(rows[0]["enabled"], true);
        assert_eq!(rows[1]["enabled"], false);
        assert_eq!(rows[1]["modelCache"]["disabledModels"], json!(["b"]));
        assert_eq!(rows[0]["headers"], rows[1]["headers"]);
        assert!(rows[0].get("apiKeys").is_none());
        let saved = encode_provider_settings(&first.providers, &first.retired).unwrap();
        let reloaded = decode_provider_settings(&saved).unwrap();
        assert_eq!(serde_json::to_value(reloaded.providers).unwrap(), rows);
    }

    #[test]
    fn model_caches_survive_settings_edits_but_clear_for_replaced_keys() {
        let mut value = provider_json();
        value["apiKeys"] = json!([
            {"name": "Primary", "value": "original", "modelCache": {"fetchedAt": 100, "models": ["cached-model"]}},
            {"name": "Backup", "value": "backup"}
        ]);
        let previous = decode_provider_settings(&serde_json::to_vec(&[value]).unwrap()).unwrap().providers;
        let mut edited = previous.clone();
        edited[0].name = "Renamed".into();
        edited[0].enabled = false;
        edited[0].model_cache = None;
        preserve_model_caches(&mut edited, &previous);
        let serialized = serde_json::to_value(&edited).unwrap();
        assert_eq!(
            serialized[0]["modelCache"]["models"],
            json!(["cached-model"])
        );
        edited[0].model_cache.as_mut().unwrap().disabled_models = vec!["cached-model".into()];
        preserve_model_caches(&mut edited, &previous);
        assert_eq!(
            edited[0].model_cache.as_ref().unwrap().disabled_models,
            ["cached-model"]
        );
        assert!(serialized[1].get("modelCache").is_none());
        edited.swap(0, 1);
        preserve_model_caches(&mut edited, &previous);
        assert!(edited[1].model_cache.is_some());
        edited[1].api_key = "replacement".into();
        preserve_model_caches(&mut edited, &previous);
        assert!(edited[1].model_cache.is_none());
    }

    #[test]
    fn each_provider_gets_its_own_models_or_error() {
        use std::io::{BufRead, BufReader, Write};

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let mut provider: Provider = serde_json::from_value(provider_json()).unwrap();
        provider.endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
        let mut providers = Vec::new();
        for (value, enabled) in [
            ("primary", true),
            ("backup", true),
            ("expired", true),
            ("disabled", false),
        ] {
            providers.push(Provider {
                api_key: value.into(),
                enabled,
                ..provider.clone()
            });
        }

        for item in &mut providers[2..] {
            item.model_cache = Some(ModelCache {
                models: vec!["cached-model".into()],
                metadata: HashMap::new(),
                disabled_models: Vec::new(),
            });
        }

        let server = std::thread::spawn(move || {
            listener.set_nonblocking(true).unwrap();
            let deadline = Instant::now() + Duration::from_secs(5);
            let mut keys = HashSet::new();
            while keys.len() < 3 {
                assert!(Instant::now() < deadline, "missing model requests");
                let (mut stream, _) = match listener.accept() {
                    Ok(connection) => connection,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(5));
                        continue;
                    }
                    Err(error) => panic!("{error}"),
                };
                stream.set_nonblocking(false).unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut lines = BufReader::new(&stream).lines();
                assert_eq!(lines.next().unwrap().unwrap(), "GET /v1/models HTTP/1.1");
                let headers: Vec<_> = lines
                    .map(Result::unwrap)
                    .take_while(|line| !line.is_empty())
                    .collect();
                let key = headers
                    .iter()
                    .find_map(|line| line.strip_prefix("authorization: Bearer "))
                    .unwrap();
                assert!(keys.insert(key.to_owned()));
                let (status, body) = match key {
                    "primary" => ("200 OK", r#"{"data":[{"id":"provider/primary"}]}"#),
                    "backup" => ("200 OK", r#"{"data":[{"id":"provider/backup"}]}"#),
                    "expired" => ("401 Unauthorized", "{}"),
                    _ => panic!("unexpected key"),
                };
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });

        let groups = tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder().no_proxy().build().unwrap();
            futures_util::future::join_all(
                providers.iter().map(|item| fetch_models(&client, item)),
            )
            .await
        });
        server.join().unwrap();
        let serialized = serde_json::to_value(groups).unwrap();
        assert_eq!(
            serialized,
            json!([
                {"status": "loaded", "models": ["provider/primary"]},
                {"status": "loaded", "models": ["provider/backup"]},
                {"status": "error", "models": ["cached-model"]},
                {"status": "disabled", "models": ["cached-model"]},
            ])
        );
    }

    #[test]
    fn split_does_not_reenable_a_disabled_provider() {
        let mut multi = provider_json();
        multi["enabled"] = json!(false);
        multi["apiKeys"] = json!([{"value":"first"}, {"name":"B", "value":"second", "enabled":true}]);
        let bytes = serde_json::to_vec(&[multi]).unwrap();
        let rows = decode_provider_settings(&bytes).unwrap().providers;
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|provider| !provider.enabled));
        assert_eq!(rows[0].name, "Example 1");
    }

    #[test]
    fn single_and_empty_providers_keep_their_identity() {
        let mut single = provider_json();
        single["apiKey"] = json!(" original ");
        let mut empty = provider_json();
        empty["id"] = json!("empty");
        empty["apiKeys"] = json!([]);
        let mut named = provider_json();
        named["id"] = json!("named");
        named["enabled"] = json!(false);
        named["apiKeys"] = json!([{"name":"Only", "value":"one"}]);
        let bytes = serde_json::to_vec(&[single, empty, named]).unwrap();
        let rows = decode_provider_settings(&bytes).unwrap().providers;
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].api_key, "original");
        assert_eq!(rows[1].api_key, "");
        assert_eq!(rows[2].id, "named");
        assert_eq!(rows[2].name, "Example");
        assert_eq!(rows[2].api_key, "one");
        assert!(!rows[2].enabled);
    }

    #[cfg(windows)]
    #[test]
    fn credential_settings_round_trip_through_windows_protection() {
        let plaintext = br#"[{"apiKeys":[{"name":"","value":"synthetic-credential"}]}]"#;
        let encrypted = protect(plaintext, true).unwrap();
        assert!(
            !encrypted
                .windows(plaintext.len())
                .any(|part| part == plaintext)
        );
        assert_eq!(protect(&encrypted, false).unwrap(), plaintext);
        assert!(protect(plaintext, false).is_err());
    }
}

use std::{collections::HashMap, sync::LazyLock};

use serde::{Deserialize, Serialize};

// The settings UI, legacy databases and providers use different names for the same languages.
static LANGUAGE_CODES: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
    #[derive(Deserialize)]
    struct Language {
        labels: HashMap<String, String>,
        aliases: Vec<String>,
    }
    let languages: HashMap<String, Language> = serde_json::from_str(include_str!(
        "../../../src/platform/contracts/translationLanguageData.json"
    ))
    .expect("invalid bundled translation languages");
    let mut codes = HashMap::new();
    for (code, language) in languages {
        codes.insert(code.to_ascii_lowercase(), code.clone());
        for alias in language.labels.into_values().chain(language.aliases) {
            codes.insert(alias.to_ascii_lowercase(), code.clone());
        }
    }
    codes
});

pub(crate) fn language_code(value: &str) -> Option<&'static str> {
    LANGUAGE_CODES
        .get(&value.trim().replace('_', "-").to_ascii_lowercase())
        .map(String::as_str)
}

pub(crate) fn normalize_language_pair(source: &str, target: &str) -> (String, String) {
    let source = language_code(source).unwrap_or("auto");
    let target = language_code(target)
        .filter(|code| *code != "auto")
        .unwrap_or("zh-CN");
    let source = if source == target { "auto" } else { source };
    (source.into(), target.into())
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TranslationProvider {
    Google,
    Bing,
    #[serde(rename = "deepl")]
    DeepL,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationRequest {
    pub request_id: String,
    pub text: String,
    pub source_lang: String,
    pub target_lang: String,
    pub preferred_provider: TranslationProvider,
    pub timeout_ms: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationResult {
    pub request_id: String,
    pub text: String,
    pub provider: TranslationProvider,
    pub fallback_used: bool,
}

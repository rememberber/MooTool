use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const COMMAND_ACTION_IDS: &[&str] = &[
    "uuid",
    "timestamp",
    "json-format",
    "json-minify",
    "base64-encode",
    "base64-decode",
    "url-encode",
    "url-decode",
    "deduplicate-lines",
    "clipboard-text",
    "clipboard-html",
    "html-markdown",
    "table-json",
];

const RECENT_LIMIT: usize = 5;
const RECIPE_LIMIT: usize = 30;
const STEP_LIMIT: usize = 8;
const RECIPE_ACTIONS: &[&str] = &[
    "json-format",
    "json-minify",
    "json-pointer",
    "json-path",
    "base64-encode",
    "base64-decode",
    "url-encode",
    "url-decode",
    "deduplicate-lines",
    "trim",
    "hex-encode",
    "hex-decode",
];

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ProcessingStep {
    pub operation: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub argument: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ProcessingRecipe {
    pub id: String,
    pub name: String,
    pub steps: Vec<ProcessingStep>,
}

fn recipe_name_key(value: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    value.trim().nfc().collect::<String>().to_lowercase()
}

impl ProcessingRecipe {
    fn parse(value: &Value) -> Result<Self, String> {
        let id = value["id"].as_str().ok_or("Invalid processing recipe")?;
        let name = value["name"]
            .as_str()
            .ok_or("Invalid processing recipe")?
            .trim();
        if id.is_empty()
            || id.len() > 64
            || !id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
            || name.is_empty()
            || name.encode_utf16().count() > 64
            || name.chars().any(char::is_control)
        {
            return Err("Invalid processing recipe name or ID".into());
        }
        let values = value["steps"]
            .as_array()
            .ok_or("Invalid processing recipe steps")?;
        if values.is_empty() || values.len() > STEP_LIMIT {
            return Err("Processing recipes need 1–8 steps".into());
        }
        let mut steps = Vec::new();
        for value in values {
            let operation = value["operation"]
                .as_str()
                .ok_or("Invalid processing recipe operation")?;
            if !RECIPE_ACTIONS.contains(&operation) {
                return Err("Unsupported processing recipe operation".into());
            }
            let argument = if matches!(operation, "json-path" | "json-pointer") {
                let argument = value["argument"]
                    .as_str()
                    .ok_or("Missing processing selector")?;
                if argument.encode_utf16().count() > 512 || argument.chars().any(char::is_control) {
                    return Err("Invalid processing selector".into());
                }
                Some(argument.to_owned())
            } else {
                None
            };
            steps.push(ProcessingStep {
                operation: operation.into(),
                argument,
            });
        }
        Ok(Self {
            id: id.into(),
            name: name.into(),
            steps,
        })
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", from = "Value")]
pub struct CommandPaletteState {
    pub pinned_action_ids: Vec<String>,
    pub recent_action_ids: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub recipes: Vec<ProcessingRecipe>,
}

// Treat past or foreign configuration as untrusted. Only action IDs are persisted,
// and bounded declarative recipes, never execution input, clipboard content, result text or arbitrary extra fields.
impl From<Value> for CommandPaletteState {
    fn from(value: Value) -> Self {
        let read_ids = |key: &str, limit| {
            let mut ids = Vec::new();
            if let Some(items) = value[key].as_array() {
                for id in items.iter().filter_map(Value::as_str) {
                    if COMMAND_ACTION_IDS.contains(&id) && !ids.iter().any(|item| item == id) {
                        ids.push(id.to_owned());
                        if ids.len() == limit {
                            break;
                        }
                    }
                }
            }
            ids
        };
        let mut recipes: Vec<ProcessingRecipe> = Vec::new();
        if let Some(items) = value["recipes"].as_array() {
            for recipe in items
                .iter()
                .take(RECIPE_LIMIT)
                .filter_map(|value| ProcessingRecipe::parse(value).ok())
            {
                if !recipes.iter().any(|item| {
                    item.id == recipe.id
                        || recipe_name_key(&item.name) == recipe_name_key(&recipe.name)
                }) {
                    recipes.push(recipe);
                }
            }
        }
        Self {
            recipes,
            pinned_action_ids: read_ids("pinnedActionIds", COMMAND_ACTION_IDS.len()),
            recent_action_ids: read_ids("recentActionIds", RECENT_LIMIT),
        }
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CommandPaletteOperation {
    Initialize,
    Pin { action_id: String, pinned: bool },
    Record { action_id: String },
    ClearRecent,
    SaveRecipe { recipe: Value },
    DeleteRecipe { recipe_id: String },
}

impl CommandPaletteState {
    pub fn apply(&mut self, operation: CommandPaletteOperation) -> Result<(), String> {
        use CommandPaletteOperation::*;
        match &operation {
            Pin { action_id, .. } | Record { action_id }
                if !COMMAND_ACTION_IDS.contains(&action_id.as_str()) =>
            {
                return Err("Invalid command action".into());
            }
            _ => {}
        }
        match operation {
            Initialize => {}
            Pin {
                action_id,
                pinned: true,
            } => {
                if !self.pinned_action_ids.contains(&action_id) {
                    self.pinned_action_ids.push(action_id);
                }
            }
            Pin {
                action_id,
                pinned: false,
            } => self.pinned_action_ids.retain(|id| id != &action_id),
            Record { action_id } => {
                self.recent_action_ids.retain(|id| id != &action_id);
                self.recent_action_ids.insert(0, action_id);
                self.recent_action_ids.truncate(RECENT_LIMIT);
            }
            ClearRecent => self.recent_action_ids.clear(),
            SaveRecipe { recipe } => {
                let recipe = ProcessingRecipe::parse(&recipe)?;
                if self.recipes.iter().any(|item| {
                    item.id != recipe.id
                        && recipe_name_key(&item.name) == recipe_name_key(&recipe.name)
                }) {
                    return Err("Processing recipe name already exists".into());
                }
                if let Some(index) = self.recipes.iter().position(|item| item.id == recipe.id) {
                    self.recipes[index] = recipe;
                } else if self.recipes.len() < RECIPE_LIMIT {
                    self.recipes.push(recipe);
                } else {
                    return Err("Processing recipe limit reached".into());
                }
            }
            DeleteRecipe { recipe_id } => self.recipes.retain(|item| item.id != recipe_id),
        }
        Ok(())
    }

    pub fn append_missing(&mut self, source: &Self) {
        for recipe in &source.recipes {
            if self.recipes.len() == RECIPE_LIMIT {
                break;
            }
            if !self.recipes.iter().any(|item| {
                item.id == recipe.id || recipe_name_key(&item.name) == recipe_name_key(&recipe.name)
            }) {
                self.recipes.push(recipe.clone());
            }
        }
        for id in &source.pinned_action_ids {
            if !self.pinned_action_ids.contains(id) {
                self.pinned_action_ids.push(id.clone());
            }
        }
        for id in &source.recent_action_ids {
            if self.recent_action_ids.len() == RECENT_LIMIT {
                break;
            }
            if !self.recent_action_ids.contains(id) {
                self.recent_action_ids.push(id.clone());
            }
        }
    }
}

#[cfg(test)]
mod recipe_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn recipe_state_persists_declarations_only() {
        let raw = json!({"id":"test-1","name":"Pipeline","steps":[
          {"operation":"json-pointer","argument":"/a","input":"secret"},
          {"operation":"trim","code":"unsafe"}],"result":"secret"});
        let mut state = CommandPaletteState::default();
        state
            .apply(CommandPaletteOperation::SaveRecipe { recipe: raw })
            .unwrap();
        let encoded = serde_json::to_string(&state).unwrap();
        assert!(!encoded.contains("secret"));
        assert!(!encoded.contains("unsafe"));
        assert_eq!(state.recipes.len(), 1);
        assert!(
            state
                .apply(CommandPaletteOperation::SaveRecipe {
                    recipe: json!({"id":"test-2","name":"pipeline","steps":[{"operation":"trim"}]}),
                })
                .is_err()
        );
        assert!(
            state
                .apply(CommandPaletteOperation::SaveRecipe {
                    recipe: json!({"id":"test-3","name":"exec","steps":[{"operation":"exec"}]}),
                })
                .is_err()
        );
        state
            .apply(CommandPaletteOperation::DeleteRecipe {
                recipe_id: "test-1".into(),
            })
            .unwrap();
        assert!(state.recipes.is_empty());
    }
}

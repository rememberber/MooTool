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

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", from = "Value")]
pub struct CommandPaletteState {
    pub pinned_action_ids: Vec<String>,
    pub recent_action_ids: Vec<String>,
}

// Treat past or foreign configuration as untrusted. Only action IDs are persisted,
// never arguments, clipboard content, result text or arbitrary extra fields.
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
        Self {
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
        }
        Ok(())
    }

    pub fn append_missing(&mut self, source: &Self) {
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

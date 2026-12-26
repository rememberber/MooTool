use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAssetInput {
    pub name: String,
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub create_only: bool,
    pub expected_updated_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAssetSummary {
    pub name: String,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
    pub size_bytes: usize,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAsset {
    #[serde(flatten)]
    pub summary: ImageAssetSummary,
    pub data_url: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageVectorizeOptions {
    pub preset: String,
    pub color_count: u8,
    pub detail: String,
    pub filter_speckle: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageVectorizeRequest {
    pub names: Vec<String>,
    pub options: ImageVectorizeOptions,
    pub job_id: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageVectorizeProgress {
    pub total: usize,
    pub completed: usize,
    pub succeeded: usize,
    pub current: String,
    pub failures: Vec<ImageVectorizeFailure>,
    pub cancelled: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageVectorizeFailure {
    pub name: String,
    pub error: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageVectorizeResult {
    pub output_path: String,
    pub files: Vec<String>,
    pub progress: ImageVectorizeProgress,
}

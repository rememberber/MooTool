use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentVariable {
    pub name: String,
    pub value: String,
    pub sensitive: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSnapshot {
    pub collected_at: String,
    pub platform: String,
    pub distribution: String,
    pub os_name: String,
    pub os_version: String,
    pub kernel_version: String,
    pub host_name: String,
    pub architecture: String,
    pub serial: String,
    pub manufacturer: String,
    pub model: String,
    pub time_zone: String,
    pub cpu_brand: String,
    pub cpu_vendor: String,
    pub physical_cores: usize,
    pub logical_cores: usize,
    pub performance_cores: Option<u32>,
    pub efficiency_cores: Option<u32>,
    pub total_memory_bytes: u64,
    pub used_memory_bytes: u64,
    pub available_memory_bytes: u64,
    pub active_memory_bytes: Option<u64>,
    pub process_memory_bytes: u64,
    pub uptime_seconds: u64,
    pub cpu_usage_percent: f32,
    pub cpu_frequency_mhz: u64,
    pub total_swap_bytes: u64,
    pub used_swap_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hardware: Option<HardwareDetails>,
    pub disks: Vec<SystemDisk>,
    pub network_interfaces: Vec<SystemNetworkInterface>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareDetails {
    pub cpu_family: String,
    pub cpu_model: String,
    pub base_frequency_mhz: Option<u64>,
    pub max_frequency_mhz: Option<u64>,
    pub physical_disks: Vec<PhysicalDisk>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhysicalDisk {
    pub device: String,
    pub kind: String,
    pub interface: String,
    pub vendor: String,
    pub model: String,
    pub serial: String,
    pub capacity_bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemDisk {
    pub name: String,
    pub mount_point: String,
    pub file_system: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_bytes: Option<u64>,
    pub kind: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub removable: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemNetworkInterface {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    pub kind: String,
    pub status: String,
    pub speed_mbps: Option<f64>,
    pub addresses: Vec<String>,
    pub mac_address: String,
    pub mtu: u64,
    pub received_bytes: u64,
    pub transmitted_bytes: u64,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FrontendErrorReport {
    pub code: String,
    pub message: String,
    pub context: String,
    pub retryable: bool,
    pub stack: Option<String>,
}

impl FrontendErrorReport {
    pub fn validate(&self) -> Result<(), String> {
        if self.code.is_empty()
            || self.code.len() > 80
            || !self
                .code
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
        {
            return Err("frontend error code is invalid".into());
        }
        if self.message.trim().is_empty() || self.message.len() > 16_384 {
            return Err("frontend error message is invalid".into());
        }
        if self.context.trim().is_empty() || self.context.len() > 160 {
            return Err("frontend error context is invalid".into());
        }
        if self
            .stack
            .as_ref()
            .is_some_and(|stack| stack.len() > 32_768)
        {
            return Err("frontend error stack is too large".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsExportResult {
    pub bundle_path: String,
    pub log_file_count: usize,
    pub created_at: u64,
}

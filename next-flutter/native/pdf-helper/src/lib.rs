//! Shared local PDF engine adapted from the MooTool CPUI 0.6.0 source-stage
//! commit 8152777fa6008cc8fad26ce0d1f4ee5f54d4b865 (same project, MIT).
pub mod bridge;
pub mod files;
pub mod pdf;
mod pdf_organize;
mod pdf_placement;
pub mod pdf_worker;
pub mod task;

pub mod media;

pub mod signature;

#[cfg(target_os = "macos")]
pub mod update_package;

pub mod update_manifest;

#[cfg(target_os = "macos")]
pub mod update_lock;

#[cfg(target_os = "macos")]
pub mod update_transaction;

#[cfg(target_os = "macos")]
pub mod update_profile;

#[cfg(target_os = "macos")]
pub mod update_coordinator;
#[cfg(target_os = "macos")]
pub mod update_readiness;

#[cfg(target_os = "macos")]
pub mod update_handoff;
#[cfg(target_os = "macos")]
pub mod update_runtime;

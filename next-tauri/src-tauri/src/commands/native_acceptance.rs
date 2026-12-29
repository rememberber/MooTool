use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use sysinfo::{Pid, System};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize};
use tokio::time::sleep;

mod cache;
mod ocr;

use crate::{
    commands::external_files::{CommandResultImport, import_command_result_owned},
    commands::tool_webview::{
        PRODUCT_TOOLS, close_tool_webview_owned, detach_tool_webview_owned,
        dock_tool_webview_owned, dock_tool_webview_with_visibility, open_tool_webview_owned,
        queue_tool_destination_owned, queue_tool_operation_restore_owned,
        renderer_recovery::queue_renderer_exit, set_tool_webview_visible_owned,
        stress_tool_webview_reparent_owned, update_tool_webview_bounds_owned,
    },
    contracts::tool_webview::{
        ManagedToolId, ToolRendererStatus, ToolWebviewBounds, ToolWebviewPlacement,
        ToolWebviewSnapshot,
    },
    contracts::{
        local_data::{OperationHistory, QuickNote},
        product_import::{ProductImportCounts, ProductImportResult, ProductImportSource},
    },
    repositories::settings::vault_active_files::VaultKind,
    repositories::{
        local_data::{LocalDataRepository, ProductImportRecords},
        vault::VaultRepository,
        window_state::{WINDOW_STATE_FILE_NAME, WindowStateRepository},
    },
    state::ToolWebviewManager,
};

const RESULT_ENV: &str = "MOOTOOL_NATIVE_ACCEPTANCE_RESULT";
const DATA_ENV: &str = "MOOTOOL_NATIVE_ACCEPTANCE_DATA";
const CYCLES_ENV: &str = "MOOTOOL_NATIVE_ACCEPTANCE_CYCLES";
const OCR_PHASE_ENV: &str = "MOOTOOL_NATIVE_ACCEPTANCE_OCR_PHASE";
const SPAWN_EPOCH_ENV: &str = "MOOTOOL_NATIVE_ACCEPTANCE_SPAWN_EPOCH_MS";
const SESSION_TIMEOUT: Duration = Duration::from_secs(15);
const SESSION_STABILITY: Duration = Duration::from_millis(750);
const CLOSE_TIMEOUT: Duration = Duration::from_secs(5);
const QUICK_NOTE_BENCHMARK_COUNT: usize = 10_000;
const DIGEST_BENCHMARK_BYTES: u64 = 100 * 1024 * 1024;

#[derive(Clone)]
pub struct NativeAcceptanceConfig {
    pub result_path: PathBuf,
    pub data_root: PathBuf,
    stress_cycles: u32,
    collect_performance: bool,
    spawn_epoch_ms: Option<u128>,
    ocr_phase: Option<ocr::Phase>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeAcceptanceReport {
    schema_version: u32,
    passed: bool,
    platform: &'static str,
    architecture: &'static str,
    duration_ms: u128,
    stress_cycles: u32,
    tools: Vec<ToolAcceptanceResult>,
    isolation: CheckResult,
    renderer_recovery: CheckResult,
    stress: CheckResult,
    idle_cache: cache::CacheAcceptance,
    #[serde(skip_serializing_if = "Option::is_none")]
    performance: Option<PerformanceReport>,
    failures: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolAcceptanceResult {
    tool_id: &'static str,
    passed: bool,
    page_loads: u32,
    session_id: Option<String>,
    reparent_operations: u32,
    open_duration_ms: u128,
    detach_dock_duration_ms: u128,
    failure: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CheckResult {
    passed: bool,
    detail: String,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct PerformanceReport {
    acceptance_start_to_first_tool_ready_ms: u128,
    median_tool_open_ms: u128,
    maximum_tool_open_ms: u128,
    median_detach_dock_ms: u128,
    stress_duration_ms: u128,
    memory: MemoryScalingReport,
    quick_note: QuickNotePerformanceReport,
    digest_100_mib_ms: u128,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct MemoryScalingReport {
    idle_bytes: u64,
    one_tool_bytes: u64,
    ten_tools_bytes: u64,
    all_tools_bytes: u64,
    memory_scope: &'static str,
    external_webkit_candidates_idle: Option<ExternalWebKitSample>,
    external_webkit_candidates_one: Option<ExternalWebKitSample>,
    external_webkit_candidates_ten: Option<ExternalWebKitSample>,
    external_webkit_candidates_all: Option<ExternalWebKitSample>,
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExternalWebKitSample {
    process_count: usize,
    rss_bytes: u64,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickNotePerformanceReport {
    records: usize,
    seed_ms: u128,
    list_ms: u128,
}

pub fn configuration_from_environment() -> Result<Option<NativeAcceptanceConfig>, String> {
    let result_path = std::env::var_os(RESULT_ENV).map(PathBuf::from);
    let data_root = std::env::var_os(DATA_ENV).map(PathBuf::from);
    match (result_path, data_root) {
        (None, None) => Ok(None),
        (Some(result_path), Some(data_root)) => {
            validate_absolute_path(RESULT_ENV, &result_path)?;
            validate_absolute_path(DATA_ENV, &data_root)?;
            let stress_cycles = std::env::var(CYCLES_ENV)
                .ok()
                .map(|value| {
                    value
                        .parse::<u32>()
                        .map_err(|_| format!("{CYCLES_ENV} must be an integer between 1 and 500"))
                })
                .transpose()?
                .unwrap_or(1);
            if !(1..=500).contains(&stress_cycles) {
                return Err(format!("{CYCLES_ENV} must be between 1 and 500"));
            }
            let spawn_epoch_ms = std::env::var(SPAWN_EPOCH_ENV)
                .ok()
                .map(|value| {
                    value.parse::<u128>().map_err(|_| {
                        format!("{SPAWN_EPOCH_ENV} must be a Unix epoch in milliseconds")
                    })
                })
                .transpose()?;
            let ocr_phase = match std::env::var(OCR_PHASE_ENV).as_deref() {
                Err(std::env::VarError::NotPresent) => None,
                Ok("install") => Some(ocr::Phase::Install),
                Ok("recognize") => Some(ocr::Phase::Recognize),
                _ => return Err(format!("{OCR_PHASE_ENV} must be install or recognize")),
            };
            Ok(Some(NativeAcceptanceConfig {
                result_path,
                data_root,
                stress_cycles,
                collect_performance: std::env::var("MOOTOOL_NATIVE_ACCEPTANCE_PERFORMANCE")
                    .as_deref()
                    == Ok("1"),
                spawn_epoch_ms,
                ocr_phase,
            }))
        }
        _ => Err(format!(
            "{RESULT_ENV} and {DATA_ENV} must be provided together for native acceptance"
        )),
    }
}

pub fn start(app: AppHandle, config: NativeAcceptanceConfig) {
    tauri::async_runtime::spawn(async move {
        if let Some(phase) = config.ocr_phase {
            let report = ocr::run(&app, phase).await;
            report_and_exit(&app, &config, &report, report.passed);
            return;
        }
        if std::env::var("MOOTOOL_NATIVE_ACCEPTANCE_CACHE_ONLY").as_deref() == Ok("1") {
            sleep(Duration::from_millis(1_500)).await;
            let report = cache::run(&app).await;
            report_and_exit(&app, &config, &report, report.passed);
            return;
        }
        let started_at = Instant::now();
        let report = run_acceptance(&app, &config, started_at).await;
        report_and_exit(&app, &config, &report, report.passed);
    });
}

fn report_and_exit(
    app: &AppHandle,
    config: &NativeAcceptanceConfig,
    report: &impl Serialize,
    passed: bool,
) {
    if let Err(error) = write_report(&config.result_path, report) {
        eprintln!("native acceptance could not write its report: {error}");
        app.exit(2);
    } else {
        app.exit(if passed { 0 } else { 1 });
    }
}

async fn verify_window_material(app: &AppHandle) -> Result<(), String> {
    let shell = app.get_webview("main").ok_or("main shell is unavailable")?;
    let status = super::window_material::get_window_material_status(app.state());
    eprintln!("[native-acceptance] {status:?}");
    let status = serde_json::to_value(status).map_err(|error| error.to_string())?;
    require(
        status["reason"] != "native-failure",
        "could not attach native window material",
    )?;
    let predicate = format!(
        r#"(() => {{
          const root = document.documentElement
          const sidebar = document.querySelector('.sidebar')
          if (!sidebar || !root.dataset.windowMaterial) return false
          const solid = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)').matches
          if (root.dataset.windowMaterial !== (solid ? 'solid' : {})) return false
          const transparent = el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)'
          if (root.dataset.windowMaterial === 'solid') return !transparent(sidebar)
          return [root, document.body, document.querySelector('#root'), document.querySelector('.app-shell')].every(transparent)
            && (!CSS.supports('color', 'hsl(from white h s l)') || getComputedStyle(sidebar).backgroundImage !== 'none')
        }})()"#,
        status["effective"]
    );
    require(
        wait_for_webview_predicate(&shell, &predicate).await?,
        "main shell did not render the resolved material",
    )
}

async fn run_acceptance(
    app: &AppHandle,
    config: &NativeAcceptanceConfig,
    started_at: Instant,
) -> NativeAcceptanceReport {
    eprintln!(
        "[native-acceptance] starting {} tools with {} stress cycles",
        PRODUCT_TOOLS.len(),
        config.stress_cycles
    );
    sleep(Duration::from_millis(1_500)).await;
    cleanup_all_tool_webviews(app).await;

    let mut tools = Vec::with_capacity(PRODUCT_TOOLS.len());
    let mut failures = Vec::new();
    match verify_window_material(app).await {
        Ok(()) => eprintln!("[native-acceptance] window material: passed"),
        Err(error) => failures.push(format!("window material: {error}")),
    }
    match verify_java_migration_onboarding(app).await {
        Ok(()) => eprintln!("[native-acceptance] Java migration onboarding: passed"),
        Err(error) => failures.push(format!("Java migration onboarding: {error}")),
    }
    let mut start_to_first_tool_ready_ms = 0;
    for (index, tool_id) in PRODUCT_TOOLS.into_iter().enumerate() {
        eprintln!(
            "[native-acceptance] tool {}/{} {}: start",
            index + 1,
            PRODUCT_TOOLS.len(),
            tool_id.as_str()
        );
        match exercise_tool(app, tool_id).await {
            Ok(result) => {
                if start_to_first_tool_ready_ms == 0 {
                    start_to_first_tool_ready_ms = config
                        .spawn_epoch_ms
                        .and_then(elapsed_since_epoch_ms)
                        .unwrap_or_else(|| started_at.elapsed().as_millis());
                }
                eprintln!(
                    "[native-acceptance] tool {}/{} {}: passed",
                    index + 1,
                    PRODUCT_TOOLS.len(),
                    tool_id.as_str()
                );
                tools.push(result);
            }
            Err(error) => {
                let message = format!("{}: {error}", tool_id.as_str());
                eprintln!(
                    "[native-acceptance] tool {}/{} {}: failed: {error}",
                    index + 1,
                    PRODUCT_TOOLS.len(),
                    tool_id.as_str()
                );
                failures.push(message.clone());
                let snapshot = app.state::<ToolWebviewManager>().snapshot(tool_id);
                eprintln!(
                    "[native-acceptance] {}: page loads {}, session {}, revision {}",
                    tool_id.as_str(),
                    snapshot.page_loads,
                    snapshot.session_id.is_some(),
                    snapshot.state_revision,
                );
                tools.push(ToolAcceptanceResult {
                    tool_id: tool_id.as_str(),
                    passed: false,
                    page_loads: snapshot.page_loads,
                    session_id: snapshot.session_id,
                    reparent_operations: snapshot.reparent_operations,
                    open_duration_ms: 0,
                    detach_dock_duration_ms: 0,
                    failure: Some(error),
                });
                close_and_wait(app, tool_id).await;
            }
        }
    }

    eprintln!("[native-acceptance] isolation: start");
    let isolation = match exercise_isolation(app).await {
        Ok(detail) => {
            eprintln!("[native-acceptance] isolation: passed");
            CheckResult {
                passed: true,
                detail,
            }
        }
        Err(error) => {
            eprintln!("[native-acceptance] isolation: failed: {error}");
            failures.push(format!("isolation: {error}"));
            CheckResult {
                passed: false,
                detail: error,
            }
        }
    };
    cleanup_all_tool_webviews(app).await;

    eprintln!("[native-acceptance] renderer recovery: start");
    let renderer_recovery = match exercise_renderer_recovery(app).await {
        Ok(()) => CheckResult {
            passed: true,
            detail: "Automatic reload, detached window preservation and explicit retry passed"
                .into(),
        },
        Err(error) => {
            failures.push(format!("renderer recovery: {error}"));
            CheckResult {
                passed: false,
                detail: error,
            }
        }
    };
    eprintln!(
        "[native-acceptance] renderer recovery: {}",
        renderer_recovery.detail
    );
    close_and_wait(app, ManagedToolId::Calculator).await;

    eprintln!("[native-acceptance] stress: start");
    let stress_started_at = Instant::now();
    let stress = match exercise_stress(app, config.stress_cycles).await {
        Ok(detail) => {
            eprintln!("[native-acceptance] stress: passed");
            CheckResult {
                passed: true,
                detail,
            }
        }
        Err(error) => {
            eprintln!("[native-acceptance] stress: failed: {error}");
            failures.push(format!("stress: {error}"));
            CheckResult {
                passed: false,
                detail: error,
            }
        }
    };
    cleanup_all_tool_webviews(app).await;

    let idle_cache = cache::run(app).await;
    eprintln!(
        "[native-acceptance] idle cache: {}",
        if idle_cache.passed {
            "passed"
        } else {
            "failed"
        }
    );
    if !idle_cache.passed {
        failures.push("idle native cache".into());
    }
    let performance = if config.collect_performance {
        let stress_duration_ms = stress_started_at.elapsed().as_millis();
        eprintln!("[native-acceptance] memory: start");
        let memory = match measure_memory_scaling(app).await {
            Ok(report) => {
                eprintln!("[native-acceptance] memory: passed");
                report
            }
            Err(error) => {
                eprintln!("[native-acceptance] memory: failed: {error}");
                failures.push(format!("performance memory: {error}"));
                MemoryScalingReport::default()
            }
        };
        cleanup_all_tool_webviews(app).await;

        eprintln!("[native-acceptance] data: start");
        let (quick_note, digest_100_mib_ms) = match measure_data_performance(app, config) {
            Ok(report) => {
                eprintln!("[native-acceptance] data: passed");
                report
            }
            Err(error) => {
                eprintln!("[native-acceptance] data: failed: {error}");
                failures.push(format!("performance data: {error}"));
                (QuickNotePerformanceReport::default(), 0)
            }
        };
        let open_durations = tools
            .iter()
            .filter(|tool| tool.passed)
            .map(|tool| tool.open_duration_ms)
            .collect::<Vec<_>>();
        let detach_dock_durations = tools
            .iter()
            .filter(|tool| tool.passed)
            .map(|tool| tool.detach_dock_duration_ms)
            .collect::<Vec<_>>();
        Some(PerformanceReport {
            acceptance_start_to_first_tool_ready_ms: start_to_first_tool_ready_ms,
            median_tool_open_ms: median(&open_durations),
            maximum_tool_open_ms: open_durations.iter().copied().max().unwrap_or_default(),
            median_detach_dock_ms: median(&detach_dock_durations),
            stress_duration_ms,
            memory,
            quick_note,
            digest_100_mib_ms,
        })
    } else {
        None
    };

    eprintln!(
        "[native-acceptance] complete with {} failure(s)",
        failures.len()
    );
    NativeAcceptanceReport {
        schema_version: 2,
        passed: failures.is_empty(),
        platform: std::env::consts::OS,
        architecture: std::env::consts::ARCH,
        duration_ms: started_at.elapsed().as_millis(),
        stress_cycles: config.stress_cycles,
        tools,
        isolation,
        renderer_recovery,
        stress,
        idle_cache,
        performance,
        failures,
    }
}

async fn exercise_renderer_recovery(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<ToolWebviewManager>();
    let tool = ManagedToolId::Calculator;
    app.state::<LocalDataRepository>()
        .save_tool_draft("calculator", r#"{"expression":"74 + 19"}"#)?;
    open_tool_webview_owned(app, state.inner(), tool, acceptance_bounds())
        .map_err(|error| error.to_string())?;
    let original = wait_for_session(state.inner(), tool).await?;
    require(
        original.state_digest.contains("74 + 19"),
        "calculator did not open the saved draft",
    )?;
    detach_tool_webview_owned(app, state.inner(), tool).map_err(|error| error.to_string())?;
    let window = app
        .get_webview(tool.webview_label())
        .map(|webview| webview.window())
        .ok_or("Detached calculator window is missing")?;
    tokio::time::timeout(SESSION_TIMEOUT, async {
        while !matches!(
            window.title().as_deref(),
            Ok("MooTool — Calculator" | "MooTool — 计算器" | "MooTool — 計算機")
        ) {
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .map_err(|_| "the detached calculator did not receive its localized title")?;
    let original_size = window.inner_size().map_err(|error| error.to_string())?;
    let instance = state
        .instance(tool)
        .ok_or("Calculator WebView is missing")?;

    queue_renderer_exit(app.clone(), tool, instance);
    let recovered = wait_for_renderer_reload(state.inner(), &original).await?;
    require(
        recovered.placement == ToolWebviewPlacement::Detached && recovered.visible,
        "automatic recovery did not preserve the visible detached window",
    )?;
    require(
        window.inner_size().map_err(|error| error.to_string())? == original_size,
        "automatic recovery changed the detached window size",
    )?;

    dock_tool_webview_owned(app, state.inner(), tool, acceptance_bounds())
        .map_err(|error| error.to_string())?;
    queue_renderer_exit(app.clone(), tool, instance);
    let failed = tokio::time::timeout(SESSION_TIMEOUT, async {
        loop {
            let snapshot = state.snapshot(tool);
            if snapshot.renderer_status == ToolRendererStatus::Failed {
                break snapshot;
            }
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .map_err(|_| "a repeated renderer exit did not stop automatically reloading")?;
    require(
        !failed.visible && failed.page_loads == recovered.page_loads,
        "the failed renderer remained visible or reloaded without a retry",
    )?;
    let activated = set_tool_webview_visible_owned(app, state.inner(), tool, true)
        .map_err(|error| error.to_string())?;
    require(
        !activated.visible,
        "selecting the failed tool obscured the retry area",
    )?;
    super::desktop::emit_open_tool(app, tool.as_str()).map_err(|error| error.to_string())?;
    let shell = app
        .get_webview("main")
        .ok_or("Main workspace WebView is missing")?;
    let retry_button = ".managed-tool-host [role=alert] button";
    require(
        wait_for_webview_predicate(
            &shell,
            &format!("document.querySelector('{retry_button}')?.disabled === false"),
        )
        .await?,
        "the workspace did not present an enabled reload button",
    )?;
    shell
        .eval(format!("document.querySelector('{retry_button}').click()"))
        .map_err(|error| error.to_string())?;
    let retried = wait_for_renderer_reload(state.inner(), &recovered).await?;
    require(
        retried.placement == ToolWebviewPlacement::Docked && retried.visible,
        "explicit retry did not restore the tool in the workspace",
    )?;
    verify_calculator_layout(app, &shell).await
}

async fn verify_calculator_layout(app: &AppHandle, shell: &tauri::Webview) -> Result<(), String> {
    let state = app.state::<ToolWebviewManager>();
    let tool = ManagedToolId::Calculator;
    let calculator = app
        .get_webview(tool.webview_label())
        .ok_or("Restored calculator is missing")?;
    // The resize observer may deliver the first post-reload layout after the
    // renderer reports ready. Compare both sides again after each layout.
    let started = Instant::now();
    loop {
        let measured = evaluate_webview(
            shell,
            r#"(() => {
            const r = document.querySelector('.workspace').getBoundingClientRect();
            return { x: Math.round(r.x), y: Math.round(r.y),
                     width: Math.round(r.width), height: Math.round(r.height) };
        })()"#,
        )
        .await?;
        let bounds = state
            .stored_bounds(tool)
            .ok_or("Missing calculator bounds")?;
        let viewport =
            evaluate_webview(&calculator, "[window.innerWidth, window.innerHeight]").await?;
        if measured
            .as_deref()
            .and_then(|value| serde_json::from_str::<ToolWebviewBounds>(value).ok())
            == Some(bounds)
            && viewport
                .as_deref()
                .and_then(|value| serde_json::from_str::<[f64; 2]>(value).ok())
                .is_some_and(|[width, height]| {
                    (width - bounds.width).abs() <= 1.0 && (height - bounds.height).abs() <= 1.0
                })
        {
            return Ok(());
        }
        if started.elapsed() >= SESSION_TIMEOUT {
            return Err(format!(
                "restored calculator {bounds:?} with viewport {viewport:?} does not fill workspace {measured:?}"
            ));
        }
        sleep(Duration::from_millis(100)).await;
    }
}

async fn wait_for_renderer_reload(
    state: &ToolWebviewManager,
    previous: &ToolWebviewSnapshot,
) -> Result<ToolWebviewSnapshot, String> {
    tokio::time::timeout(SESSION_TIMEOUT, async {
        loop {
            let snapshot = state.snapshot(previous.tool_id);
            if snapshot.renderer_status == ToolRendererStatus::Ready
                && snapshot.page_loads > previous.page_loads
                && snapshot.session_id.is_some()
                && snapshot.session_id != previous.session_id
                && snapshot.state_digest.contains("74 + 19")
            {
                break snapshot;
            }
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .map_err(|_| "the reloaded renderer did not restore the calculator draft".into())
}

async fn wait_for_crypto_destination(app: &AppHandle, destination: &str) -> Result<(), String> {
    let tool = app
        .get_webview(ManagedToolId::Crypto.webview_label())
        .ok_or("Crypto WebView is unavailable")?;
    let predicate = format!(
        "document.querySelector('.crypto-options select')?.selectedOptions[0]?.textContent === '{destination}'"
    );
    require(
        wait_for_webview_predicate(&tool, &predicate).await?,
        &format!("Crypto did not select {destination}"),
    )
}

async fn exercise_tool(
    app: &AppHandle,
    tool_id: ManagedToolId,
) -> Result<ToolAcceptanceResult, String> {
    let state = app.state::<ToolWebviewManager>();
    let initial_bounds = acceptance_bounds();
    let open_started_at = Instant::now();
    let cold_json = r#"{"fixture":"command result before opening JSON"}"#;
    let warm_json = r#"{"fixture":"second command result with JSON already open"}"#;
    let note_fixture = if tool_id == ManagedToolId::QuickNote {
        let path = super::quick_note_files::open_vault(app)?
            .root()
            .join("acceptance-note.md");
        fs::write(&path, "Original Quick Note").map_err(|error| error.to_string())?;
        Some(path)
    } else {
        None
    };
    if tool_id == ManagedToolId::Json {
        app.state::<VaultRepository>()
            .import_document("acceptance-existing", "{}")?;
        import_command_result_owned(
            app,
            CommandResultImport::Json {
                content: cold_json.into(),
            },
        )
        .map_err(|error| error.to_string())?;
    }
    if tool_id == ManagedToolId::Crypto {
        queue_tool_destination_owned(app, tool_id, "Base32".into())
            .map_err(|error| error.to_string())?;
    }
    if tool_id == ManagedToolId::TextDiff {
        queue_text_diff_fixture(app, "before", "cold restore")?;
    }
    if tool_id == ManagedToolId::Calculator {
        app.state::<LocalDataRepository>()
            .save_tool_draft("calculator", r#"{"expression":"9 + 5"}"#)?;
        queue_tool_operation_restore_owned(
            app,
            OperationHistory {
                id: "native-calculator-restore".into(),
                tool_id: tool_id.as_str().into(),
                action: "IEEE 754 64 (little) HEX → DEC".into(),
                summary: "Native acceptance fixture".into(),
                status: "success".into(),
                input_text: "000000000000F03F".into(),
                output_text: "1.0".into(),
                metadata_json:
                    r#"{"operation":"floatHexToDec","floatBits":"64","floatByteOrder":"little"}"#
                        .into(),
                created_at: 0,
            },
        )
        .map_err(|error| error.to_string())?;
    }
    eprintln!("[native-acceptance] {}: open", tool_id.as_str());
    open_tool_webview_owned(app, state.inner(), tool_id, initial_bounds)
        .map_err(|error| error.to_string())?;
    if tool_id == ManagedToolId::Json {
        wait_for_command_json(state.inner(), cold_json).await?;
        import_command_result_owned(
            app,
            CommandResultImport::Json {
                content: warm_json.into(),
            },
        )
        .map_err(|error| error.to_string())?;
        wait_for_command_json(state.inner(), warm_json).await?;
        app.get_webview(tool_id.webview_label())
            .ok_or("JSON WebView is unavailable")?
            .eval("document.querySelector('[data-json-command=format]').click()")
            .map_err(|error| error.to_string())?;
        wait_for_command_json(
            state.inner(),
            "{\n  \"fixture\": \"second command result with JSON already open\"\n}",
        )
        .await
        .map_err(|error| format!("Background formatting did not finish: {error}"))?;
        verify_electron_json_vault_import(app).await?;
        verify_json_workspace_bootstrap(app).await?;
        verify_java_database_json_import(app).await?;
    }
    if tool_id == ManagedToolId::TextDiff {
        wait_for_text_diff_fixture(state.inner(), "cold restore", true).await?;
        queue_text_diff_fixture(app, "before", "live restore request")?;
        wait_for_text_diff_fixture(state.inner(), "live restore request", true).await?;
        verify_electron_tool_history_import(app, state.inner()).await?;
    }
    if tool_id == ManagedToolId::Calculator {
        wait_for_calculator_fixture(state.inner()).await?;
        verify_live_database_restore(app, state.inner()).await?;
    }
    if tool_id == ManagedToolId::Cron {
        wait_for_session(state.inner(), tool_id).await?;
        verify_electron_cron_favorites_import(app, state.inner()).await?;
        verify_java_http_and_favorites_import(app).await?;
    }
    if let Some(path) = note_fixture {
        wait_for_quick_note_fixture(
            state.inner(),
            "acceptance-note.md",
            "Original Quick Note",
            1,
        )
        .await?;
        fs::write(&path, "Updated from disk").map_err(|error| error.to_string())?;
        wait_for_quick_note_fixture(state.inner(), "acceptance-note.md", "Updated from disk", 1)
            .await?;
        verify_quick_note_select_all(app, state.inner(), &path).await?;
        verify_quick_note_import(app, state.inner()).await?;
        verify_quick_note_workspace_bootstrap(app, state.inner()).await?;
        verify_quick_note_attachment(app, state.inner()).await?;
    }
    if tool_id == ManagedToolId::Pdf {
        wait_for_session(state.inner(), tool_id).await?;
        verify_pdf_exports(app, state.inner()).await?;
    }
    if tool_id == ManagedToolId::Http {
        wait_for_session(state.inner(), tool_id).await?;
        verify_http_response_windows(app).await?;
    }
    if tool_id == ManagedToolId::Color {
        wait_for_session(state.inner(), tool_id).await?;
        verify_color_picker(app).await?;
    }
    if tool_id == ManagedToolId::Image {
        wait_for_session(state.inner(), tool_id).await?;
        verify_image_pins(app).await?;
    }
    if tool_id == ManagedToolId::FilePreview {
        wait_for_session(state.inner(), tool_id).await?;
        prepare_file_preview(app).await?;
    }
    if tool_id == ManagedToolId::Variables {
        wait_for_session(state.inner(), tool_id).await?;
        prepare_variables(app).await?;
    }
    if tool_id == ManagedToolId::Crypto {
        wait_for_crypto_destination(app, "Base32").await?;
    }
    if tool_id == ManagedToolId::Regex {
        wait_for_session(state.inner(), tool_id).await?;
        let fixture = import_fixture_directory(app)?;
        let profile = fixture.path().join("profile");
        fs::create_dir(&profile).map_err(|error| error.to_string())?;
        fs::write(
            profile.join("mootool-next.json"),
            serde_json::json!({
                "settings":{"data":{"directory":fixture.path()}}
            })
            .to_string(),
        )
        .map_err(|error| error.to_string())?;
        rusqlite::Connection::open(fixture.path().join("MooToolNext.db"))
            .and_then(|source| source.execute_batch(r#"
                CREATE TABLE t_tool_draft (kind TEXT PRIMARY KEY, value TEXT NOT NULL);
                INSERT INTO t_tool_draft VALUES ('regex', '{"pattern":"saved[0-9]","source":"saved2 saved5","engine":"javascript"}');
            "#))
            .map_err(|error| error.to_string())?;
        let result = import_electron_fixture(app, &profile, |items| items.tool_drafts == 1)?;
        require(
            result.imported.tool_drafts == 1,
            "Opening Regex before import must not create a conflicting draft",
        )?;
        let tool = app
            .get_webview(tool_id.webview_label())
            .ok_or("Regex WebView is unavailable")?;
        require(
            wait_for_webview_predicate(
                &tool,
                "document.querySelector('#regex-pattern')?.value === 'saved[0-9]'",
            )
            .await?,
            "Open Regex did not pick up the imported draft",
        )?;
    }
    let initial = wait_for_session(state.inner(), tool_id).await?;
    eprintln!("[native-acceptance] {}: ready", tool_id.as_str());
    let open_duration_ms = open_started_at.elapsed().as_millis();

    let rename = if tool_id == ManagedToolId::BatchRename {
        Some(prepare_batch_rename(app).await?)
    } else {
        None
    };
    let resized_bounds = ToolWebviewBounds {
        x: initial_bounds.x + 8.0,
        y: initial_bounds.y + 8.0,
        width: initial_bounds.width - 16.0,
        height: initial_bounds.height - 16.0,
    };
    update_tool_webview_bounds_owned(app, state.inner(), tool_id, resized_bounds)
        .map_err(|error| error.to_string())?;
    let hidden = set_tool_webview_visible_owned(app, state.inner(), tool_id, false)
        .map_err(|error| error.to_string())?;
    require(!hidden.visible, "hide did not update native visibility")?;
    let shown = set_tool_webview_visible_owned(app, state.inner(), tool_id, true)
        .map_err(|error| error.to_string())?;
    require(shown.visible, "show did not update native visibility")?;

    let detach_dock_started_at = Instant::now();
    eprintln!("[native-acceptance] {}: detach", tool_id.as_str());
    let detached = detach_tool_webview_owned(app, state.inner(), tool_id)
        .map_err(|error| error.to_string())?;
    require(
        detached.placement == ToolWebviewPlacement::Detached,
        "detach did not move the WebView to a native window",
    )?;
    if tool_id == ManagedToolId::Regex {
        let tool = app
            .get_webview(tool_id.webview_label())
            .ok_or("Regex WebView is unavailable")?;
        require(
            wait_for_webview_predicate(
                &tool,
                r#"
            document.querySelector('#regex-pattern')?.value === 'saved[0-9]'
            && document.querySelector('.regex-source .cm-content')?.textContent === 'saved2 saved5'
        "#,
            )
            .await?,
            "Detached Regex did not restore the imported expression and source",
        )?;
        require(wait_for_webview_predicate(&tool, r#"
            [...document.querySelectorAll('.regex-match-list button strong')].map(node => node.textContent).join(',') === 'saved2,saved5'
        "#).await?, "Detached Regex did not match the imported Electron draft")?;
        let window = app
            .get_window("tool-detached-regex")
            .ok_or("detached window is unavailable")?;
        let scale = window.scale_factor().map_err(|error| error.to_string())?;
        let expected = super::tool_webview::initial_detached_size(app).to_physical::<u32>(scale);
        let actual = window.inner_size().map_err(|error| error.to_string())?;
        require(
            matches_window_size(actual, expected),
            &format!("first detachment size {actual:?} differed from {expected:?}"),
        )?;
    }
    sleep(Duration::from_millis(250)).await;
    assert_session_preserved(&initial, &state.snapshot(tool_id), "detach")?;
    if tool_id == ManagedToolId::Crypto {
        for destination in ["SHA-512", "Base32"] {
            queue_tool_destination_owned(app, tool_id, destination.into())
                .map_err(|error| error.to_string())?;
            wait_for_crypto_destination(app, destination).await?;
            require(
                state.snapshot(tool_id).placement == ToolWebviewPlacement::Detached,
                "navigation docked a detached tool",
            )?;
        }
    }

    eprintln!("[native-acceptance] {}: dock", tool_id.as_str());
    let docked = dock_tool_webview_owned(app, state.inner(), tool_id, initial_bounds)
        .map_err(|error| error.to_string())?;
    require(
        docked.placement == ToolWebviewPlacement::Docked,
        "dock did not return the WebView to the shell",
    )?;
    sleep(Duration::from_millis(250)).await;
    let final_snapshot = state.snapshot(tool_id);
    assert_session_preserved(&initial, &final_snapshot, "dock")?;
    require(
        final_snapshot.reparent_operations == 2,
        "detach/dock operation count was not 2",
    )?;

    if let Some((directory, token)) = rename {
        verify_batch_rename(app, directory.path(), token).await?;
    }
    if tool_id == ManagedToolId::FilePreview {
        verify_file_preview(app).await?;
    }
    if tool_id == ManagedToolId::TextDiff {
        verify_text_diff_layout(app).await?;
    }

    if tool_id == ManagedToolId::Variables {
        verify_runtime_properties(app).await?;
    }

    #[cfg(target_os = "macos")]
    if tool_id == ManagedToolId::MessageBoard {
        verify_message_board_presentation(app, state.inner()).await?;
    }

    eprintln!("[native-acceptance] {}: close", tool_id.as_str());
    close_and_wait(app, tool_id).await;
    let closed = state.snapshot(tool_id);
    #[cfg(target_os = "macos")]
    if tool_id == ManagedToolId::MessageBoard {
        require(
            !message_board_awake(app)?,
            "closing the message board kept the sleep assertion",
        )?;
    }
    require(
        !closed.exists && closed.placement == ToolWebviewPlacement::Closed,
        "close did not clear the native WebView session",
    )?;

    Ok(ToolAcceptanceResult {
        tool_id: tool_id.as_str(),
        passed: true,
        page_loads: final_snapshot.page_loads,
        session_id: final_snapshot.session_id,
        reparent_operations: final_snapshot.reparent_operations,
        open_duration_ms,
        detach_dock_duration_ms: detach_dock_started_at.elapsed().as_millis(),
        failure: None,
    })
}

// Bypass the OS file picker, then keep the real plan alive across detach/dock.
async fn prepare_batch_rename(app: &AppHandle) -> Result<(tempfile::TempDir, String), String> {
    let tool = app
        .get_webview(ManagedToolId::BatchRename.webview_label())
        .ok_or("Batch Rename WebView is unavailable")?;
    let directory = tempfile::tempdir().map_err(|error| error.to_string())?;
    let source = directory.path().join("sample.txt");
    fs::write(&source, "original").map_err(|error| error.to_string())?;
    let files = super::batch_rename::select_rename_files(
        tool.clone(),
        vec![source.to_string_lossy().into_owned()],
    )
    .await?;
    let preview = super::batch_rename::preview_batch_rename(
        tool,
        serde_json::json!([files[0].id]),
        serde_json::json!({
            "find": "", "replacement": "", "prefix": "new_", "suffix": "", "caseSensitive": true,
            "preserveExtension": true, "numbering": false, "start": 1, "width": 3, "separator": "_"
        }),
    )
    .await?;
    Ok((
        directory,
        preview
            .token
            .ok_or("Batch Rename preview was not executable")?,
    ))
}

async fn verify_batch_rename(
    app: &AppHandle,
    directory: &Path,
    token: String,
) -> Result<(), String> {
    let tool = app
        .get_webview(ManagedToolId::BatchRename.webview_label())
        .ok_or("Batch Rename WebView is unavailable")?;
    let original = directory.join("sample.txt");
    let target = directory.join("new_sample.txt");
    super::batch_rename::execute_batch_rename(tool.clone(), token.into()).await?;
    require(
        !original.exists() && fs::read_to_string(&target).as_deref().ok() == Some("original"),
        "Batch Rename did not execute the preview after docking",
    )?;
    // The status event alone must enable the button, then the UI invokes native undo.
    require(
        wait_for_webview_predicate(
            &tool,
            "!!document.querySelector('header.batch-rename-toolbar button[data-rename-undo]:enabled')",
        )
        .await?,
        "Batch Rename did not receive the undo status",
    )?;
    tool.eval(
        "document.querySelector('header.batch-rename-toolbar button[data-rename-undo]').click()",
    )
    .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&tool, "!!document.querySelector('.batch-rename-notice')")
            .await?
            && !target.exists()
            && fs::read_to_string(original).as_deref().ok() == Some("original"),
        "Batch Rename undo did not restore the original file",
    )
}

async fn prepare_variables(app: &AppHandle) -> Result<(), String> {
    let tool = app
        .get_webview(ManagedToolId::Variables.webview_label())
        .ok_or("Variables WebView is unavailable")?;
    // Exercise the editor with a non-sensitive test value. Never save host environment changes.
    tool.eval(
        r#"(() => {
        const key = [...document.querySelectorAll('.variables-data-table code')]
            .find(item => item.textContent === 'MOOTOOL_NATIVE_ACCEPTANCE_CYCLES');
        const row = key?.closest('tr');
        if (row?.children[1].textContent !== '••••••••') return;
        row.querySelector('.variables-row-actions button').click();
    })()"#,
    )
    .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &tool,
            r#"
        [...document.querySelectorAll('.variables-data-table code')].some(item =>
            item.textContent === 'MOOTOOL_NATIVE_ACCEPTANCE_CYCLES' &&
            item.closest('td').nextElementSibling.textContent !== '••••••••')
    "#,
        )
        .await?,
        "Variables synthetic row was not revealed",
    )?;
    tool.eval(
        r#"(() => {
        const key = [...document.querySelectorAll('.variables-data-table code')]
            .find(item => item.textContent === 'MOOTOOL_NATIVE_ACCEPTANCE_CYCLES');
        key?.closest('tr').querySelector('[data-variable-edit]').click();
    })()"#,
    )
    .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&tool, r#"
        document.querySelector('.variables-edit-form input[readonly]')?.value === 'MOOTOOL_NATIVE_ACCEPTANCE_CYCLES'
        && document.querySelector('.variables-edit-form select')?.value === 'user'
    "#).await?, "Variables could not open a current-process entry for a user override")?;
    tool.eval("document.querySelector('.tool-dialog__close').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&tool, "!document.querySelector('.variables-edit-form')")
            .await?,
        "Variables editor did not close",
    )?;
    tool.eval(r#"document.querySelector('[data-tab="runtime"]').click()"#)
        .map_err(|error| error.to_string())?;
    verify_runtime_properties(app).await
}

async fn verify_runtime_properties(app: &AppHandle) -> Result<(), String> {
    let tool = app
        .get_webview(ManagedToolId::Variables.webview_label())
        .ok_or("Variables WebView is unavailable")?;
    require(wait_for_webview_predicate(&tool, r#"
        !!document.querySelector('[data-tab="runtime"][aria-selected="true"]')
        && !document.querySelector('[data-variable-edit]')
        && [...document.querySelectorAll('.variables-data-table code')].some(item =>
            item.textContent === 'os.platform' && item.closest('td').nextElementSibling.textContent === '••••••••')
    "#).await?, "Variables runtime properties were missing or editable")
}

async fn prepare_file_preview(app: &AppHandle) -> Result<(), String> {
    // Closing a detached window can leave the main window occluded. PDF.js
    // needs a drawing frame from a visible WebView to finish each page.
    super::desktop::show_main_window(app)?;
    let tool = app
        .get_webview(ManagedToolId::FilePreview.webview_label())
        .ok_or("File Preview WebView is unavailable")?;
    tool.set_focus().map_err(|error| error.to_string())?;
    tool.eval(
        "requestAnimationFrame(() => { document.documentElement.dataset.previewFrame = 'ready' })",
    )
    .map_err(|error| error.to_string())?;
    let fixture = app
        .state::<NativeAcceptanceConfig>()
        .data_root
        .join("pdf-fixtures/first/Report.PDF");
    let pdf = fs::read(fixture).map_err(|error| error.to_string())?;
    let bytes = serde_json::to_string(&pdf).map_err(|error| error.to_string())?;
    tool.eval(r#"(() => {
        const root = document.querySelector('.file-preview-workbench');
        const files = new DataTransfer();
        files.items.add(new File(['Native preview needle'], 'preview.txt', { type: 'text/plain' }));
        files.items.add(new File([new Uint8Array(__PDF_BYTES__)], 'Report.PDF', { type: 'application/pdf' }));
        root.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }));
    })()"#.replace("__PDF_BYTES__", &bytes)).map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&tool, r#"
        document.querySelector('.file-preview-content .cm-content')?.textContent === 'Native preview needle'
    "#).await?, "File Preview did not read the dropped file")?;
    tool.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }))")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &tool,
            "document.activeElement === document.querySelector('.file-preview-find input')",
        )
        .await?,
        "the window find shortcut did not focus the input",
    )?;
    tool.eval("document.querySelector('.file-preview-item:last-child').click()")
        .map_err(|error| error.to_string())?;
    wait_for_preview_page(&tool, 1).await?;
    tool.eval("document.querySelector('.file-preview-options .lucide-chevron-right').closest('button').click()")
        .map_err(|error| error.to_string())?;
    wait_for_preview_page(&tool, 2).await
}

async fn wait_for_preview_page(tool: &tauri::Webview, page: usize) -> Result<(), String> {
    let predicate = format!(
        r#"(() => {{ const canvas = document.querySelector('.file-preview-pdf canvas[data-rendered="true"][data-page="{page}"]'); return !!canvas && canvas.width > 0 && canvas.height > 0 && canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 !== 3 && value < 200) }})()"#
    );
    if wait_for_webview_predicate(tool, &predicate).await? {
        return Ok(());
    }
    let status = evaluate_webview(
        tool,
        r#"({
            status: document.querySelector('.file-preview-content [role=status]')?.textContent,
            page: document.querySelector('.file-preview-pdf canvas')?.dataset.page,
            frame: document.documentElement.dataset.previewFrame === 'ready',
            visibility: document.visibilityState
        })"#,
    )
    .await?;
    Err(format!(
        "File Preview did not render PDF page {page}: {status:?}"
    ))
}

async fn verify_file_preview(app: &AppHandle) -> Result<(), String> {
    let tool = app
        .get_webview(ManagedToolId::FilePreview.webview_label())
        .ok_or("File Preview WebView is unavailable")?;
    wait_for_preview_page(&tool, 2).await?;
    tool.eval("document.querySelector('.file-preview-item').click()")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&tool, r#"
        document.querySelector('.file-preview-content .cm-content')?.textContent === 'Native preview needle'
        && !!document.querySelector('.file-preview-find input')
    "#).await?, "File Preview lost the text or find bar after docking")
}

async fn verify_color_picker(app: &AppHandle) -> Result<(), String> {
    let tool = app
        .get_webview(ManagedToolId::Color.webview_label())
        .ok_or("Color WebView is unavailable")?;
    let repository = app.state::<LocalDataRepository>();
    let mut expected_count = repository.list_func_history("colorBoard", "")?.len();
    for (via_tray, selection, expected_color, script) in [
        (
            false,
            true,
            "#445566",
            "document.querySelector('.screen-color-picker').dispatchEvent(new MouseEvent('click', { clientX: innerWidth * .75, clientY: innerHeight / 2, bubbles: true }))",
        ),
        (
            false,
            false,
            "#445566",
            "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))",
        ),
        (
            true,
            true,
            "#112233",
            "document.querySelector('.screen-color-picker').dispatchEvent(new MouseEvent('click', { clientX: innerWidth * .25, clientY: innerHeight / 2, bubbles: true }))",
        ),
    ] {
        let tray_action = if via_tray {
            let app = app.clone();
            Some(tauri::async_runtime::spawn(async move {
                super::native_desktop::screen_picker::pick_screen_color_from_tray(&app).await
            }))
        } else {
            tool.eval("document.querySelector('.color-toolbar > button').click()")
                .map_err(|error| error.to_string())?;
            None
        };
        let label = tokio::time::timeout(SESSION_TIMEOUT, async {
            loop {
                if let Some((label, _)) =
                    app.webview_windows().into_iter().find(|(label, window)| {
                        label.starts_with("color-picker-") && window.is_visible().unwrap_or(false)
                    })
                {
                    break label;
                }
                sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .map_err(|_| "screen picker did not open its overlay")?;
        require(
            app.get_window("main")
                .is_some_and(|window| !window.is_visible().unwrap_or(true)),
            "screen picker left the main window visible",
        )?;
        app.get_webview(&label)
            .ok_or("screen picker WebView is unavailable")?
            .eval(script)
            .map_err(|error| error.to_string())?;
        if let Some(action) = tray_action {
            action.await.map_err(|error| error.to_string())??;
        }
        require(
            wait_for_webview_predicate(
                &tool,
                &format!(
                    r#"
            document.querySelector('.color-preview strong')?.textContent === '{expected_color}' &&
            document.querySelector('.color-toolbar > button')?.disabled === false
        "#
                ),
            )
            .await?,
            "screen picker did not return the selected color to the tool",
        )?;
        if selection {
            expected_count += 1;
            let records = repository.list_func_history("colorBoard", "")?;
            require(
                records.len() == expected_count && records[0].output_text == expected_color,
                "screen picker did not record one successful selection",
            )?;
        } else {
            require(
                repository.list_func_history("colorBoard", "")?.len() == expected_count,
                "cancelling the picker added a history record",
            )?;
        }
        require(
            app.get_window(&label).is_none()
                && app
                    .get_window("main")
                    .is_some_and(|window| window.is_visible().unwrap_or(false)),
            "screen picker did not close its overlay and restore the main window",
        )?;
    }
    Ok(())
}

async fn verify_image_pins(app: &AppHandle) -> Result<(), String> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};

    async fn visible_window(app: &AppHandle, prefix: &str) -> Result<tauri::WebviewWindow, String> {
        tokio::time::timeout(SESSION_TIMEOUT, async {
            loop {
                if let Some((_, window)) =
                    app.webview_windows().into_iter().find(|(label, window)| {
                        label.starts_with(prefix) && window.is_visible().unwrap_or(false)
                    })
                {
                    break window;
                }
                sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .map_err(|_| format!("{prefix} window did not open"))
    }

    async fn wait_until_closed(app: &AppHandle, label: &str) -> Result<(), String> {
        tokio::time::timeout(CLOSE_TIMEOUT, async {
            while app.get_window(label).is_some() {
                sleep(Duration::from_millis(25)).await;
            }
        })
        .await
        .map_err(|_| format!("{label} window did not close"))
    }

    let tool = app
        .get_webview(ManagedToolId::Image.webview_label())
        .ok_or("Image WebView is unavailable")?;
    let repository = app.state::<LocalDataRepository>();
    let before = repository.list_image_assets()?;
    if !wait_for_webview_predicate(
        &tool,
        "!!document.querySelector('button[data-image-action=screenshot]:enabled')",
    )
    .await?
    {
        let toolbar = evaluate_webview(
            &tool,
            "document.querySelector('[data-image-action=screenshot]')?.disabled ?? document.body.innerText.slice(0, 200)",
        )
        .await?;
        return Err(format!("screenshot action unavailable: {toolbar:?}"));
    }
    let capture_button = "document.querySelector('[data-image-action=screenshot]').click()";
    tool.eval(capture_button)
        .map_err(|error| error.to_string())?;
    let overlay = match visible_window(app, "screen-capture-").await {
        Ok(overlay) => overlay,
        Err(error) => {
            let message = evaluate_webview(&tool, "document.body.innerText.slice(-300)").await?;
            return Err(format!("first capture: {error}, {message:?}"));
        }
    };
    require(
        app.get_window("main")
            .is_some_and(|window| !window.is_visible().unwrap_or(true)),
        "screenshot overlay did not hide the workspace",
    )?;
    overlay.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))")
        .map_err(|error| error.to_string())?;
    wait_until_closed(app, overlay.label()).await?;
    require(
        wait_for_webview_predicate(
            &tool,
            "!document.querySelector('[data-image-action=screenshot]').disabled",
        )
        .await?,
        "cancelling a screenshot did not re-enable the image toolbar",
    )?;
    require(
        repository.list_image_assets()? == before,
        "cancelling a screenshot wrote to the gallery",
    )?;

    tool.eval(capture_button)
        .map_err(|error| error.to_string())?;
    let overlay = visible_window(app, "screen-capture-")
        .await
        .map_err(|error| format!("second capture: {error}"))?;
    overlay.eval("void window.__TAURI_INTERNALS__.invoke('confirm_screen_region', { rect: { x: 1, y: 0, width: 1, height: 2 } })")
        .map_err(|error| error.to_string())?;
    let pin = visible_window(app, "pinned-image-").await?;
    let after = repository.list_image_assets()?;
    let screenshot = after
        .iter()
        .find(|asset| asset.name.starts_with("Screenshot-") && !before.contains(asset))
        .ok_or("selected screenshot was not stored in the gallery")?;
    require(
        after.len() == before.len() + 1 && screenshot.width == 1 && screenshot.height == 2,
        "screenshot did not store exactly the selected dimensions",
    )?;
    let saved = super::images::read_image_asset(
        app.clone(),
        app.state::<LocalDataRepository>(),
        screenshot.name.clone(),
        app.state::<LocalDataRepository>().workspace()?.key,
    )
    .map_err(|error| error.to_string())?;
    let png = STANDARD
        .decode(
            saved
                .data_url
                .split_once(',')
                .ok_or("invalid saved PNG data URL")?
                .1,
        )
        .map_err(|error| error.to_string())?;
    let pixels = image::load_from_memory(&png)
        .map_err(|error| error.to_string())?
        .into_rgba8();
    require(
        pixels.get_pixel(0, 0).0 == [0x44, 0x55, 0x66, 255],
        "screenshot saved pixels from outside the chosen selection",
    )?;
    require(
        pin.is_always_on_top().map_err(|error| error.to_string())?,
        "selected screenshot was not pinned on top",
    )?;
    require(
        wait_for_webview_predicate(
            &tool,
            &format!(
                "document.querySelector('.image-library-item--active')?.textContent.includes('{}')",
                screenshot.name
            ),
        )
        .await?,
        "the open image gallery did not select the saved screenshot",
    )?;
    pin.eval("document.querySelector('.pinned-image-window__close').click()")
        .map_err(|error| error.to_string())?;
    wait_until_closed(app, pin.label()).await?;

    tool.eval("document.querySelector('[data-image-action=pin]').click()")
        .map_err(|error| error.to_string())?;
    let pin = visible_window(app, "pinned-image-").await?;
    pin.set_focus().map_err(|error| error.to_string())?;
    let gallery_view = app
        .get_webview(pin.label())
        .ok_or("gallery pin WebView is unavailable")?;
    require(
        wait_for_webview_predicate(
            &gallery_view,
            r#"(() => {
            const image = document.querySelector('.pinned-image-window__preview img');
            return image?.naturalWidth === 1 && image.naturalHeight === 2;
        })()"#,
        )
        .await?,
        "gallery pin did not display the selected screenshot",
    )?;
    let first_height = pin.inner_size().map_err(|error| error.to_string())?.height;
    // AppKit can mark a visible floating panel's document as occluded.
    // Check the actual button layout, then verify the native window resizes.
    require(wait_for_webview_predicate(&gallery_view, r#"(() => {
        const button = document.querySelector('button[data-image-action="zoom-in"]:enabled');
        const rect = button?.getBoundingClientRect();
        return rect?.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= window.innerWidth
            && rect.top >= 0 && rect.bottom <= window.innerHeight && getComputedStyle(button).visibility === 'visible';
    })()"#).await?, "gallery pin zoom control did not become visible")?;
    pin.eval(r#"document.querySelector('button[data-image-action="zoom-in"]').click()"#)
        .map_err(|error| error.to_string())?;
    let started = Instant::now();
    loop {
        let size = pin.inner_size().map_err(|error| error.to_string())?;
        if size.height > first_height {
            break;
        }
        if started.elapsed() >= CLOSE_TIMEOUT {
            return Err(format!(
                "gallery pin did not zoom in from height {first_height}: {size:?}"
            ));
        }
        sleep(Duration::from_millis(25)).await;
    }
    pin.eval(
        "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))",
    )
    .map_err(|error| error.to_string())?;
    wait_until_closed(app, pin.label()).await?;
    require(
        repository.list_image_assets()? == after,
        "pinning an existing image created or removed a gallery entry",
    )?;

    let bitmap_path = app
        .state::<NativeAcceptanceConfig>()
        .data_root
        .join("gallery sample.bmp");
    image::RgbImage::from_pixel(18, 12, image::Rgb([0x44, 0x55, 0x66]))
        .save(&bitmap_path)
        .map_err(|error| error.to_string())?;
    let invalid = bitmap_path.with_file_name("invalid.png");
    fs::write(&invalid, b"not an image").map_err(|error| error.to_string())?;
    let imported = super::images::import_image_files(
        app.clone(),
        app.state::<LocalDataRepository>(),
        vec![
            bitmap_path.display().to_string(),
            invalid.display().to_string(),
            bitmap_path.display().to_string(),
        ],
        app.state::<LocalDataRepository>().workspace()?.key,
    )
    .map_err(|error| error.to_string())?;
    require(
        imported.len() == 2
            && imported[0].name == "gallery_sample.bmp"
            && imported[1].name == "gallery_sample-2.bmp"
            && imported[0].mime_type == "image/bmp"
            && imported[0].width == 18
            && imported[0].height == 12,
        "native image import did not preserve BMP metadata",
    )?;
    tool.eval("void window.__TAURI_INTERNALS__.invoke('get_local_data_workspace').then(({ key }) => window.__TAURI_INTERNALS__.invoke('pin_image_assets', { names: ['gallery_sample.bmp'], workspace: key }))")
        .map_err(|error| error.to_string())?;
    let pin = visible_window(app, "pinned-image-").await?;
    let pinned_view = app
        .get_webview(pin.label())
        .ok_or("BMP pin WebView is unavailable")?;
    require(
        wait_for_webview_predicate(
            &pinned_view,
            r#"document.querySelector('img[alt="gallery_sample.bmp"]')?.naturalWidth === 18"#,
        )
        .await?,
        "the native WebView failed to decode the pinned bitmap",
    )?;
    pin.eval("document.querySelector('.pinned-image-window__close').click()")
        .map_err(|error| error.to_string())?;
    wait_until_closed(app, pin.label()).await?;

    // Exercise the WebView paste path without replacing the user's clipboard.
    tool.eval(
        r#"(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 31;
        canvas.height = 17;
        canvas.toBlob(blob => {
          const data = new DataTransfer();
          data.items.add(new File([blob], 'pasted.png', { type: 'image/png' }));
          document.body.dispatchEvent(new ClipboardEvent('paste', {
            clipboardData: data, bubbles: true, cancelable: true
          }));
        });
    })()"#,
    )
    .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &tool,
            r#"document.querySelector('.image-preview img')?.alt.startsWith('Untitled-')
              && document.querySelector('.image-library-item--active input')?.checked"#,
        )
        .await?,
        "pasting an image did not select the new gallery entry",
    )?;
    require(
        repository.list_image_assets()?.iter().any(|item| {
            item.name.starts_with("Untitled-")
                && item.mime_type == "image/png"
                && item.width == 31
                && item.height == 17
        }),
        "pasting an image did not persist its dimensions in the library",
    )?;

    tool.eval("document.querySelector('[data-image-action=save]').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&tool, "!!document.querySelector('dialog[open] input')").await?,
        "saving the pasted image did not open the filename prompt",
    )?;
    tool.eval(r#"(() => {
        const input = document.querySelector('dialog[open] input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'gallery copy.JPEG');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    })()"#).map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &tool,
            r#"document.querySelector('dialog[open] input')?.value === 'gallery copy.JPEG'
               && !document.querySelector('dialog[open] button[type=submit]')?.disabled"#,
        )
        .await?,
        "the filename prompt did not accept the JPEG name",
    )?;
    // Submit in a separate WebView dispatch after the controlled input update,
    // and force a focus refresh as may occur when the desktop regains focus.
    tool.eval(
        r#"(() => {
        document.querySelector('dialog[open] button[type=submit]').click();
        window.dispatchEvent(new Event('focus'));
    })()"#,
    )
    .map_err(|error| error.to_string())?;
    let preview_saved = wait_for_webview_predicate(
        &tool,
        r#"(() => {
            const img = document.querySelector('.image-preview img[alt="gallery_copy.JPEG"]');
            return Boolean(img?.src.startsWith('data:image/jpeg;base64,/9j/')
                && img.complete && img.naturalWidth === 31 && img.naturalHeight === 17
                && !document.querySelector('dialog[open]'));
        })()"#,
    )
    .await?;
    if !preview_saved {
        let diagnostic = evaluate_webview(
            &tool,
            r#"JSON.stringify({ prompt: Boolean(document.querySelector('dialog[open]')),
              error: document.querySelector('dialog[open] [role=alert]')?.textContent,
              preview: document.querySelector('.image-preview img')?.alt,
              mime: document.querySelector('.image-preview img')?.src.split(';')[0],
              hasSaveButton: Boolean(document.querySelector('[data-image-action=save]')) })"#,
        )
        .await?;
        return Err(format!(
            "saving a PNG as JPEG did not display a JPEG snapshot: {diagnostic:?}; saved entry: {:?}",
            repository
                .get_image_asset("gallery_copy.JPEG")?
                .map(|saved| (saved.mime_type, saved.width, saved.height))
        ));
    }
    let saved = repository
        .get_image_asset("gallery_copy.JPEG")?
        .ok_or("missing saved JPEG")?;
    require(
        saved.mime_type == "image/jpeg" && saved.width == 31 && saved.height == 17,
        "saving as JPEG did not preserve the original dimensions",
    )?;
    require(
        repository.list_image_assets()?.iter().any(|asset| {
            asset.name.starts_with("Untitled-")
                && asset.mime_type == "image/png"
                && asset.width == 31
                && asset.height == 17
        }),
        "saving as JPEG changed or removed the original PNG",
    )?;

    // Exercise a filesystem-only change with the actual WebView and SQLite.
    let external = app
        .state::<NativeAcceptanceConfig>()
        .data_root
        .join("data/images/外部 image.png");
    let refresh = "window.dispatchEvent(new Event('focus'))";
    for width in [21, 37] {
        image::RgbImage::new(width, 9)
            .save(&external)
            .map_err(|error| error.to_string())?;
        tool.eval(refresh).map_err(|error| error.to_string())?;
        let predicate = format!(
            r#"Array.from(document.querySelectorAll('.image-library-item'))
            .some(row => row.textContent.includes('外部 image.png') && row.textContent.includes('{width} × 9'))
            && document.querySelector('.image-preview img')?.alt === 'gallery_copy.JPEG'"#
        );
        require(
            wait_for_webview_predicate(&tool, &predicate).await?,
            "the gallery did not reflect an external change while keeping the selection",
        )?;
        require(
            repository
                .get_image_asset("外部 image.png")?
                .is_some_and(|entry| entry.width == width),
            "the gallery index did not match the external image",
        )?;
    }
    fs::remove_file(&external).map_err(|error| error.to_string())?;
    tool.eval(refresh).map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &tool,
            "!document.querySelector('.image-library-list').textContent.includes('外部 image.png')",
        )
        .await?
            && repository.get_image_asset("外部 image.png")?.is_none(),
        "the gallery retained a deleted image",
    )
}

async fn verify_http_response_windows(app: &AppHandle) -> Result<(), String> {
    let http = app
        .get_webview(ManagedToolId::Http.webview_label())
        .ok_or("HTTP WebView is unavailable")?;
    http.eval(r#"
        (async () => {
          const open = window.__TAURI_INTERNALS__.invoke;
          const large = 'first response\n' + '0123456789abcdef\n'.repeat(375000);
          await open('open_http_response_window', { response: {
            finalUrl: 'https://example.test/first', status: 200, statusText: 'OK', durationMs: 12,
            headers: [['Set-Cookie', 'fixture=first']], bodyText: large, bodyBase64: '',
            contentType: 'text/plain', sizeBytes: large.length, truncated: false
          } });
          await open('open_http_response_window', { response: {
            finalUrl: 'https://example.test/second', status: 404, statusText: 'Not Found', durationMs: 24,
            headers: [], bodyText: 'second response', bodyBase64: '',
            contentType: 'text/plain', sizeBytes: 15, truncated: false
          } });
        })().catch(error => { document.documentElement.dataset.responseWindowError = error.message || String(error) })
    "#).map_err(|error| error.to_string())?;

    let first_label = "http-response-0";
    let second_label = "http-response-1";
    let started = Instant::now();
    while started.elapsed() < SESSION_TIMEOUT && app.get_webview(second_label).is_none() {
        sleep(Duration::from_millis(100)).await;
    }
    let first = app
        .get_webview(first_label)
        .ok_or("First scripted HTTP response window did not open")?;
    let second = app
        .get_webview(second_label)
        .ok_or("Second scripted HTTP response window did not open")?;
    require(wait_for_webview_predicate(&first, r#"
          Boolean(document.querySelector('.http-response-window header strong')?.textContent === 'https://example.test/first'
            && document.querySelector('.http-response-window .cm-content')?.textContent.startsWith('first response'))
    "#).await?, "First HTTP response window did not load the large response")?;
    require(wait_for_webview_predicate(&second, r#"
          Boolean(document.querySelector('.http-response-window header strong')?.textContent === 'https://example.test/second'
            && document.querySelector('.http-response-window .cm-content')?.textContent === 'second response')
    "#).await?, "Second HTTP response window did not load its own response")?;
    first
        .eval("document.querySelectorAll('.http-response-window [role=tab]')[2].click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &first,
            r#"
        document.querySelector('.http-response-window .cm-content')?.textContent === 'fixture=first'
    "#,
        )
        .await?,
        "First response window lost its own cookies",
    )?;

    second
        .eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))")
        .map_err(|error| error.to_string())?;
    let windows = app.state::<super::http::response_window::HttpResponseWindows>();
    let started = Instant::now();
    while started.elapsed() < CLOSE_TIMEOUT && windows.snapshot(second_label)?.is_some() {
        sleep(Duration::from_millis(100)).await;
    }
    require(
        app.get_webview(second_label).is_none()
            && windows.snapshot(second_label)?.is_none()
            && app.get_webview(first_label).is_some(),
        "Escape did not close and release only the focused HTTP response",
    )?;
    first.window().close().map_err(|error| error.to_string())
}

async fn verify_pdf_exports(app: &AppHandle, state: &ToolWebviewManager) -> Result<(), String> {
    let tool_id = ManagedToolId::Pdf;
    let webview = app
        .get_webview(tool_id.webview_label())
        .ok_or("PDF WebView is unavailable")?;
    webview
        .eval("document.querySelector('.pdf-toolbar button').click()")
        .map_err(|error| error.to_string())?;
    wait_for_pdf_rows(state, "split", "ready").await?;
    let split = "document.querySelector('.pdf-toolbar button.primary-command')";
    let confirm = "document.querySelector('dialog[open] button[type=submit]')";
    webview
        .eval(format!("{split}.focus(); {split}.click()"))
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            &format!("{confirm} && {confirm} === document.activeElement"),
        )
        .await?,
        "the split confirmation did not focus its primary action",
    )?;
    webview
        .eval("document.querySelector('dialog[open]').dispatchEvent(new Event('cancel', { cancelable: true }))")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            &format!("!{confirm} && {split} === document.activeElement"),
        )
        .await?,
        "cancelling the split confirmation did not restore the PDF toolbar focus",
    )?;
    webview
        .eval(format!("{split}.click()"))
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&webview, &format!("Boolean({confirm})")).await?,
        "the split confirmation did not reopen",
    )?;
    webview
        .eval(format!("{confirm}.click()"))
        .map_err(|error| error.to_string())?;
    wait_for_pdf_rows(state, "split", "done").await?;
    let fixture = app
        .state::<NativeAcceptanceConfig>()
        .data_root
        .join("pdf-fixtures");
    for name in ["first/report_split-2.pdf", "second/report_split.pdf"] {
        let output = fs::read(fixture.join(name))
            .map_err(|error| format!("failed to read the adjacent PDF output {name}: {error}"))?;
        require(output.starts_with(b"%PDF-"), "split did not produce a PDF")?;
    }
    let existing =
        fs::read(fixture.join("first/report_split.pdf")).map_err(|error| error.to_string())?;
    require(
        existing == b"existing output",
        "split replaced the existing PDF output",
    )?;

    webview
        .eval("document.querySelector('#pdf-tab-merge').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            "document.querySelector('#pdf-tab-merge')?.getAttribute('aria-selected') === 'true'",
        )
        .await?,
        "PDF did not switch to the merge queue",
    )?;
    webview
        .eval("document.querySelector('.pdf-toolbar button').click()")
        .map_err(|error| error.to_string())?;
    wait_for_pdf_rows(state, "merge", "ready").await?;
    webview
        .eval("document.querySelector('.pdf-order button:enabled').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&webview,
            "document.querySelector('.pdf-file-cell strong')?.title.replaceAll(String.fromCharCode(92), '/').endsWith('/second/Report.PDF')"
        ).await?,
        "PDF merge could not reorder two files with the same name",
    )?;
    webview
        .eval("document.querySelector('.pdf-toolbar .primary-command').click()")
        .map_err(|error| error.to_string())?;
    wait_for_pdf_rows(state, "merge", "done").await?;
    require(
        wait_for_webview_predicate(&webview,
            "document.querySelectorAll('.pdf-output-item').length === 1 && document.querySelector('.pdf-output-item code')?.title.endsWith('merge.pdf')"
        ).await?,
        "PDF merge did not replace the recent split outputs",
    )?;
    let source_path = fixture.join("first/Report.PDF");
    let original = fs::read(&source_path).map_err(|error| error.to_string())?;
    webview
        .eval("document.querySelector('#pdf-tab-organize').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            "document.querySelector('.pdf-toolbar .primary-command')?.disabled === true",
        )
        .await?,
        "Empty organizer save must be disabled",
    )?;
    webview
        .eval("document.querySelector('.pdf-toolbar button.secondary-button').click()")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&webview, r#"document.querySelectorAll('.pdf-organizer-thumb canvas[data-rendered=true]').length >= 2 && !!document.querySelector('.pdf-organizer-main canvas[data-rendered=true]') && !document.querySelector('.pdf-toolbar .primary-command').disabled"#).await?, "PDF organizer did not render thumbnails and a page")?;
    webview.eval("document.querySelectorAll('.pdf-organizer-main .pdf-organizer-actions button')[1].click();")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&webview, "document.querySelector('.pdf-organizer-thumb:nth-child(2)')?.dataset.sourcePage === '1'").await?, "PDF organizer did not reorder page")?;
    webview
        .eval("document.querySelector('.pdf-organizer-thumb:first-child').click()")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&webview, "document.querySelector('.pdf-organizer-thumb:first-child')?.getAttribute('aria-pressed') === 'true'").await?, "PDF organizer did not select page 2")?;
    webview.eval("document.querySelectorAll('.pdf-organizer-main .pdf-organizer-actions button')[2].click()")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&webview, r#"!!document.querySelector('.pdf-organizer-main canvas[data-rendered=true]') && !document.querySelector('.pdf-toolbar .primary-command').disabled"#).await?, "PDF organizer rotation preview did not render")?;
    webview
        .eval("document.querySelector('.pdf-organizer-thumb:nth-child(2)').click()")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&webview, "document.querySelector('.pdf-organizer-thumb:nth-child(2)')?.getAttribute('aria-pressed') === 'true'").await?, "PDF organizer did not select page 1")?;
    webview.eval("document.querySelectorAll('.pdf-organizer-main .pdf-organizer-actions button')[3].click()")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&webview, "document.querySelectorAll('.pdf-organizer-thumb').length === 1 && !document.querySelector('.pdf-toolbar .primary-command').disabled").await?, "PDF organizer did not delete a page")?;
    webview
        .eval(format!("{split}.click()"))
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&webview, &format!("Boolean({confirm})")).await?,
        "PDF organizer save confirmation missing",
    )?;
    webview
        .eval(format!("{confirm}.click()"))
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            "document.querySelector('.pdf-output-item code')?.title.endsWith('organized.pdf')",
        )
        .await?,
        "PDF organizer did not save a new PDF",
    )?;
    require(
        fs::read(&source_path).map_err(|error| error.to_string())? == original,
        "PDF organizer changed its original source",
    )?;
    let organized = fs::read(fixture.join("organized.pdf")).map_err(|error| error.to_string())?;
    require(
        organized.starts_with(b"%PDF-"),
        "PDF organizer did not write a PDF",
    )?;
    webview
        .eval(format!("{split}.click()"))
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&webview, &format!("Boolean({confirm})")).await?,
        "PDF organizer duplicate save confirmation missing",
    )?;
    webview
        .eval(format!("{confirm}.click()"))
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            "!!document.querySelector('.pdf-operation-summary[role=alert]')",
        )
        .await?,
        "Duplicate organizer output must fail",
    )?;
    require(
        fs::read(fixture.join("organized.pdf")).map_err(|error| error.to_string())? == organized,
        "PDF organizer replaced the previously saved file",
    )?;
    webview
        .eval("document.querySelector('#pdf-tab-compress').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            "!!document.querySelector('.pdf-compression-panel:not([hidden]) .pdf-toolbar button')",
        )
        .await?,
        "PDF compression tab did not open",
    )?;
    webview
        .eval("document.querySelector('.pdf-compression-panel .pdf-toolbar button').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            "document.querySelectorAll('[data-compression-status=ready]').length === 2",
        )
        .await?,
        "PDF compression did not load batch",
    )?;
    webview
        .eval("document.querySelector('.pdf-compression-panel .primary-command').click()")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&webview,
        "document.querySelectorAll('[data-compression-status=success]').length === 2 && !document.querySelector('[data-testid=pdf-compress-save]').disabled")
        .await?, "PDF compression worker did not produce two reduced previews")?;
    webview
        .eval("document.querySelector('[data-testid=pdf-compress-save]').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            "document.querySelectorAll('[data-compression-status=saved]').length === 2",
        )
        .await?,
        "PDF compression did not save both independent copies",
    )?;
    require(
        fs::read(&source_path).map_err(|error| error.to_string())? == original,
        "PDF compression changed the original source",
    )?;
    for (filename, source) in [
        ("Report_compressed-2.pdf", "first/Report.PDF"),
        ("Report_compressed-2-2.pdf", "second/Report.PDF"),
    ] {
        let output = fs::read(fixture.join(filename)).map_err(|error| error.to_string())?;
        let original = fs::read(fixture.join(source)).map_err(|error| error.to_string())?;
        require(
            output.starts_with(b"%PDF-") && output.len() < original.len(),
            "PDF output must be smaller than source",
        )?;
    }
    require(
        fs::read(fixture.join("Report_compressed.pdf")).map_err(|error| error.to_string())?
            == b"existing compressed output",
        "PDF compression replaced a pre-existing file",
    )
}

async fn wait_for_pdf_rows(
    state: &ToolWebviewManager,
    queue: &str,
    status: &str,
) -> Result<(), String> {
    let started_at = Instant::now();
    while started_at.elapsed() < SESSION_TIMEOUT {
        let snapshot = state.snapshot(ManagedToolId::Pdf);
        if let Ok(digest) = serde_json::from_str::<serde_json::Value>(&snapshot.state_digest)
            && digest["busy"] == false
            && let Some(rows) = digest[queue].as_array()
            && rows.len() == 2
            && rows.iter().all(|row| row[3] == status)
        {
            return Ok(());
        }
        sleep(Duration::from_millis(100)).await;
    }
    Err(format!(
        "PDF {queue} fixtures did not reach status {status}"
    ))
}

// Activate the native menu entry that owns the actual Command+A accelerator,
// rather than synthesizing a DOM keydown that bypasses Apple's responder chain.
#[cfg(target_os = "macos")]
async fn native_select_all(app: &AppHandle, _webview: &tauri::Webview) -> Result<(), String> {
    use objc2::{MainThreadMarker, class, msg_send, runtime::AnyObject};
    use std::ffi::{CStr, c_char};
    fn trigger(menu: &AnyObject, depth: u8) -> bool {
        if depth > 8 {
            return false;
        }
        // SAFETY: These are AppKit NSMenu / NSMenuItem objects owned by the
        // running app, accessed on the main thread for this synchronous action.
        let count: isize = unsafe { msg_send![menu, numberOfItems] };
        for index in 0..count {
            let item: *mut AnyObject = unsafe { msg_send![menu, itemAtIndex: index] };
            let Some(item) = (unsafe { item.as_ref() }) else {
                continue;
            };
            let submenu: *mut AnyObject = unsafe { msg_send![item, submenu] };
            if let Some(submenu) = unsafe { submenu.as_ref() }
                && trigger(submenu, depth + 1)
            {
                return true;
            }
            let equivalent: *mut AnyObject = unsafe { msg_send![item, keyEquivalent] };
            let Some(equivalent) = (unsafe { equivalent.as_ref() }) else {
                continue;
            };
            let key: *const c_char = unsafe { msg_send![equivalent, UTF8String] };
            let flags: usize = unsafe { msg_send![item, keyEquivalentModifierMask] };
            // Device-independent NSEvent modifier flags: command only.
            if !key.is_null()
                && unsafe { CStr::from_ptr(key) }.to_bytes() == b"a"
                && flags & 0x00fe_0000 == 1 << 20
            {
                unsafe {
                    let _: () = msg_send![menu, performActionForItemAtIndex: index];
                }
                return true;
            }
        }
        false
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let found = MainThreadMarker::new().is_some() && {
            let application: *mut AnyObject =
                unsafe { msg_send![class!(NSApplication), sharedApplication] };
            if let Some(application) = unsafe { application.as_ref() } {
                let menu: *mut AnyObject = unsafe { msg_send![application, mainMenu] };
                unsafe { menu.as_ref() }.is_some_and(|menu| trigger(menu, 0))
            } else {
                false
            }
        };
        let _ = send.send(found);
    })
    .map_err(|error| error.to_string())?;
    require(
        tokio::time::timeout(SESSION_TIMEOUT, receive)
            .await
            .map_err(|_| "Select All menu timed out")?
            .map_err(|_| "Select All menu callback was dropped")?,
        "Command+A native menu item unavailable",
    )
}

#[cfg(not(target_os = "macos"))]
async fn native_select_all(_app: &AppHandle, webview: &tauri::Webview) -> Result<(), String> {
    webview.eval("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'a',code:'KeyA',ctrlKey:true,bubbles:true,cancelable:true}))").map_err(|error| error.to_string())
}

async fn verify_quick_note_select_all(
    app: &AppHandle,
    state: &ToolWebviewManager,
    path: &std::path::Path,
) -> Result<(), String> {
    let content = (0..1100)
        .map(|index| format!("Line {index:04} — synthetic note"))
        .collect::<Vec<_>>()
        .join("\n");
    fs::write(path, &content).map_err(|error| error.to_string())?;
    wait_for_quick_note_fixture(state, "acceptance-note.md", &content, 1).await?;
    let webview = app
        .get_webview(ManagedToolId::QuickNote.webview_label())
        .ok_or("Quick Note WebView unavailable")?;
    webview
        .window()
        .set_focus()
        .map_err(|error| error.to_string())?;
    webview.set_focus().map_err(|error| error.to_string())?;
    webview
        .eval(
            r#"(() => {
        const editor = document.querySelector('.quick-note-content .cm-content');
        editor.focus();
        const scroller = editor.closest('.cm-editor').querySelector('.cm-scroller');
        scroller.scrollTop = scroller.scrollHeight / 2;
    })()"#,
        )
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&webview, r#"(() => {
        const editor = document.querySelector('.quick-note-content .cm-content');
        const scroller = editor.closest('.cm-editor').querySelector('.cm-scroller');
        const bounds = scroller.getBoundingClientRect();
        const firstVisible = [...editor.querySelectorAll('.cm-line')].some(line => line.textContent.startsWith('Line 0000') && line.getBoundingClientRect().bottom > bounds.top && line.getBoundingClientRect().top < bounds.bottom);
        return document.activeElement === editor && scroller.scrollTop > 1000
           && editor.querySelectorAll('.cm-line').length < 1100 && !firstVisible;
    })()"#).await?, "Quick Note did not scroll/virtualize the synthetic document")?;
    native_select_all(app, &webview).await?;
    // CodeMirror owns the clipboard event; a synthetic DataTransfer lets us
    // inspect what would be copied without touching the actual OS clipboard.
    let whole_copy = r#"(() => {
        const editor = document.querySelector('.quick-note-content .cm-content');
        const payload = new DataTransfer();
        editor.dispatchEvent(new ClipboardEvent('copy', {clipboardData:payload, bubbles:true,cancelable:true}));
        const expected = Array.from({length:1100}, (_, index) => 'Line ' + String(index).padStart(4,'0') + ' — synthetic note').join('\n');
        window.__mootoolAcceptanceCopiedLength = payload.getData('text/plain').length;
        return payload.getData('text/plain') === expected;
    })()"#;
    if !wait_for_webview_predicate(&webview, whole_copy).await? {
        let copied = evaluate_webview(&webview, "window.__mootoolAcceptanceCopiedLength").await?;
        return Err(format!(
            "Quick Note native Select All copied only {copied:?} of {} characters",
            content.chars().count()
        ));
    }
    let cut = r#"(() => {
        const editor = document.querySelector('.quick-note-content .cm-content');
        const payload = new DataTransfer();
        editor.dispatchEvent(new ClipboardEvent('cut', {clipboardData:payload, bubbles:true,cancelable:true}));
        const expected = Array.from({length:1100}, (_, index) => 'Line ' + String(index).padStart(4,'0') + ' — synthetic note').join('\n');
        return payload.getData('text/plain') === expected;
    })()"#;
    require(
        evaluate_webview(&webview, cut).await?.as_deref() == Some("true"),
        "Quick Note Cut did not copy the whole selected document",
    )?;
    wait_for_quick_note_fixture(state, "acceptance-note.md", "", 1).await?;
    // Put the same note back, exercise Select All + Paste, and verify no suffix survives.
    fs::write(path, &content).map_err(|error| error.to_string())?;
    wait_for_quick_note_fixture(state, "acceptance-note.md", &content, 1).await?;
    webview
        .eval("document.querySelector('.quick-note-content .cm-content').focus()")
        .map_err(|error| error.to_string())?;
    native_select_all(app, &webview).await?;
    require(
        wait_for_webview_predicate(&webview, whole_copy).await?,
        "Quick Note Select All failed at the top of the document",
    )?;
    webview.eval(r#"(() => {
        const data = new DataTransfer(); data.setData('text/plain', 'replacement synthetic text');
        document.querySelector('.quick-note-content .cm-content').dispatchEvent(new ClipboardEvent('paste', {clipboardData:data,bubbles:true,cancelable:true}));
    })()"#).map_err(|error| error.to_string())?;
    wait_for_quick_note_fixture(state, "acceptance-note.md", "replacement synthetic text", 1)
        .await?;
    // The macOS test uses the real native menu. On other platforms the
    // synthetic keyboard event tests CodeMirror only; ordinary input default
    // handling requires a trusted key event (covered by the browser test).
    #[cfg(target_os = "macos")]
    {
        // The same shortcut should continue selecting text in an ordinary field.
        webview
            .eval(
                r#"(() => { const field = document.querySelector('.quick-note-search input');
            field.focus(); field.value = 'temporary search'; field.setSelectionRange(2, 2); })()"#,
            )
            .map_err(|error| error.to_string())?;
        native_select_all(app, &webview).await?;
        require(wait_for_webview_predicate(&webview, r#"(() => {const field = document.querySelector('.quick-note-search input');return document.activeElement === field && field.selectionStart === 0 && field.selectionEnd === field.value.length;})()"#).await?, "Select All did not stay in the focused Quick Note search field")?;
        webview
            .eval("document.querySelector('.quick-note-search input').value = ''")
            .map_err(|error| error.to_string())?;
    }
    fs::write(path, "Updated from disk").map_err(|error| error.to_string())?;
    wait_for_quick_note_fixture(state, "acceptance-note.md", "Updated from disk", 1).await?;
    eprintln!("[native-acceptance] quick-note: native Select All / copy / cut / replace passed");
    Ok(())
}

async fn wait_for_quick_note_fixture(
    state: &ToolWebviewManager,
    path: &str,
    content: &str,
    count: usize,
) -> Result<(), String> {
    let expected = content_fingerprint(content);
    let started_at = Instant::now();
    while started_at.elapsed() < SESSION_TIMEOUT {
        let snapshot = state.snapshot(ManagedToolId::QuickNote);
        if let Ok(digest) = serde_json::from_str::<serde_json::Value>(&snapshot.state_digest)
            && digest["activeId"] == path
            && digest["contentHash"] == expected
            && digest["count"] == count
            && digest["dirty"] == false
        {
            return Ok(());
        }
        sleep(Duration::from_millis(100)).await;
    }
    Err(format!(
        "Quick Note did not load the expected fixture {path} with {count} notes"
    ))
}

async fn verify_electron_json_vault_import(app: &AppHandle) -> Result<(), String> {
    let fixture = import_fixture_directory(app)?;
    let profile = fixture.path().join("profile");
    fs::create_dir(&profile).map_err(|error| error.to_string())?;
    let source = fixture.path().join("External JSON");
    let project = source.join("Project");
    fs::create_dir_all(project.join("Empty")).map_err(|error| error.to_string())?;
    let content = "{\"fixture\": 9007199254740993,  \"fixture\": true}";
    fs::write(project.join("imported.json"), content).map_err(|error| error.to_string())?;
    fs::write(
        profile.join("mootool-next.json"),
        serde_json::json!({"settings":{
            "vault":{"jsonPath":source},
            "layout":{"paneSizes":{"json-two-pane":[320,680]}},
            "editor":{"jsonFontSize":16}
        }, "vaultActiveFiles": {
            (serde_json::json!(["json", source]).to_string()): "Project/imported.json"
        }})
        .to_string(),
    )
    .map_err(|error| error.to_string())?;
    let result = import_electron_fixture(app, &profile, |items| {
        items.settings == 1 && items.vault_files == 1 && items.vault_folders == 2
    })?;
    let vault = app.state::<VaultRepository>();
    require(
        result.imported.vault_files == 1
            && result.preview.active_files.json.as_deref() == Some("Project/imported.json")
            && result.imported.vault_folders == 2
            && result.imported_vault_path.as_deref()
                == vault.root()?.join("Imported Next Electron").to_str(),
        "JSON import did not report the active workspace folder",
    )?;
    require(
        vault
            .read_document("Imported Next Electron/Project/imported.json")?
            .content
            == content,
        "JSON import changed the source bytes",
    )?;
    let webview = app
        .get_webview(ManagedToolId::Json.webview_label())
        .ok_or("JSON WebView is unavailable")?;
    require(
        wait_for_webview_predicate(&webview, r#"
            Boolean(document.querySelector('[data-path="Imported Next Electron/Project/imported.json"]')
              && document.querySelector('[data-path="Imported Next Electron/Project/Empty"]')
              && document.querySelector('.json-vault__file--active')
              && !document.querySelector('.json-vault__dirty')
              && document.querySelector('.json-editor .cm-content')?.textContent.includes('second command result with JSON already open'))
        "#).await?,
        "JSON workbench did not refresh the tree and finish saving the editor during migration",
    )?;
    require(
        wait_for_webview_predicate(&webview, r#"(() => {
            const root = document.querySelector('.json-workbench__content')
            const tree = root.querySelector('.json-vault')
            return Math.abs(tree.getBoundingClientRect().width / root.clientWidth - 0.32) < 0.002
              && document.documentElement.style.getPropertyValue('--json-editor-font-size') === '16px'
        })()"#).await?,
        "the open JSON workspace did not adopt imported pane sizes and editor settings",
    )?;
    let formatted = "{\n  \"fixture\": \"second command result with JSON already open\"\n}";
    require(
        vault.list_files()?.iter().any(|file| {
            vault
                .read_document(&file.relative_path)
                .is_ok_and(|document| document.content == formatted)
        }),
        "JSON workbench did not automatically persist the formatted command result",
    )?;
    let shell = app.get_webview("main").ok_or("shell unavailable")?;
    let target = result.preview.target.ok_or("missing JSON destination")?;
    let selected = result
        .imported_files
        .json
        .ok_or("no imported JSON selection")?;
    require(
        selected == "Imported Next Electron/Project/imported.json",
        "Incorrect imported JSON selection",
    )?;
    super::external_files::open_product_import_file(
        shell,
        app.clone(),
        target.confirmation,
        ManagedToolId::Json,
        selected,
    )
    .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&webview, r#"
            Boolean(document.querySelector('.json-statusbar [title="Imported Next Electron/Project/imported.json"]')
              && document.querySelector('.json-editor .cm-content')?.textContent === '{"fixture": 9007199254740993,  "fixture": true}')
        "#).await?,
        "JSON workbench could not open the imported JSON",
    )?;
    verify_vault_locate(&webview, "Imported Next Electron/Project/imported.json").await
}

async fn verify_vault_locate(webview: &tauri::Webview, path: &str) -> Result<(), String> {
    webview
        .eval(
            r#"
        document.querySelector('[data-path="Imported Next Electron"]').dispatchEvent(
            new MouseEvent('click', { bubbles: true, ctrlKey: true })
        )
    "#,
        )
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            webview,
            r#"
            document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 2
              && document.querySelectorAll('.vault-tree-actions button').length === 7
        "#,
        )
        .await?,
        "Vault tree could not select a second item",
    )?;
    webview
        .eval("document.querySelector('.vault-tree-actions button:last-child').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            webview,
            &format!(
                r#"
            document.querySelectorAll('[role="treeitem"][aria-selected="true"]').length === 1
              && document.activeElement?.dataset.path === {path:?}
              && document.activeElement?.getAttribute('aria-selected') === 'true'
        "#
            ),
        )
        .await?,
        "Locating the open file did not restore focus and single selection",
    )
}

async fn verify_java_database_json_import(app: &AppHandle) -> Result<(), String> {
    let fixture = import_fixture_directory(app)?;
    {
        let database = rusqlite::Connection::open(fixture.path().join("MooTool.db"))
            .map_err(|error| error.to_string())?;
        database.execute_batch(
            "CREATE TABLE t_json_beauty (id INTEGER PRIMARY KEY, name TEXT, content TEXT, create_time DATETIME, modified_time DATETIME);
             INSERT INTO t_json_beauty VALUES (1, 'Example JSON', '{\"legacy\": 9007199254740993,  \"legacy\": true}', NULL, '2025-06-01 10:00:00');"
        ).map_err(|error| error.to_string())?;
    }
    let result = import_fixture(app, ProductImportSource::Java, fixture.path(), |items| {
        items.vault_files == 1 && items.vault_folders == 0
    })?;
    require(
        result.imported.vault_files == 1,
        "Java database JSON was not reported as imported",
    )?;
    let webview = app
        .get_webview(ManagedToolId::Json.webview_label())
        .ok_or("JSON WebView is unavailable")?;
    require(
        wait_for_webview_predicate(&webview, r#"(() => {
            const entry = document.querySelector('[data-path="Imported MooTool Java/Example JSON.json"]')
            if (!entry) return false
            entry.click()
            return true
        })()"#).await?,
        "Java database JSON was absent from the open JSON workbench",
    )?;
    require(
        wait_for_webview_predicate(&webview, r#"
            Boolean(document.querySelector('.json-statusbar [title="Imported MooTool Java/Example JSON.json"]')
              && document.querySelector('.json-editor .cm-content')?.textContent === '{"legacy": 9007199254740993,  "legacy": true}')
        "#).await?,
        "The workbench did not open the original Java database JSON text",
    )
}

async fn verify_json_workspace_bootstrap(app: &AppHandle) -> Result<(), String> {
    let empty = import_fixture_directory(app)?;
    let repository = app.state::<VaultRepository>();
    let previous_root = repository.root()?;
    let webview = app
        .get_webview(ManagedToolId::Json.webview_label())
        .ok_or("JSON WebView is unavailable")?;

    super::vault::configure_vault(
        app.clone(),
        app.state(),
        app.state(),
        empty.path().display().to_string(),
    )
    .await
    .map_err(|error| error.to_string())?;
    let starter = async {
        require(
            wait_for_webview_predicate(
                &webview,
                r#"
            Boolean(document.querySelector('.json-vault__file--active[data-path="snippet.json"]')
              && document.querySelector('.json-editor .cm-content')?.textContent === '{}')
        "#,
            )
            .await?,
            "An empty JSON Vault did not open its starter document",
        )?;
        require(
            repository.list_files()?.len() == 1,
            "The empty JSON Vault created more than one starter",
        )?;
        let saved = repository.read_document("snippet.json")?;
        let unfinished = r#"{"number": 9007199254740993, "number":"#;
        super::vault::save_vault_document(
            app.state(),
            crate::contracts::vault::VaultSaveRequest {
                root_directory: Some(repository.root()?.display().to_string()),
                relative_path: saved.relative_path,
                content: unfinished.into(),
                expected_fingerprint: Some(saved.fingerprint),
            },
        )
        .map_err(|error| error.to_string())?;
        require(
            repository.read_document("snippet.json")?.content == unfinished,
            "JSON Vault changed unfinished text at the save command",
        )?;
        require(
            wait_for_webview_predicate(
                &webview,
                r#"Boolean(document.querySelector('.json-statusbar--error')
                  && document.querySelector('.json-editor .cm-content')?.textContent === '{"number": 9007199254740993, "number":')"#,
            )
            .await?,
            "The JSON tool did not reload unfinished text with validation feedback",
        )?;
        for (query, expected) in [("absent", false), ("NUMBER", true), ("", true)] {
            webview.eval(format!(r#"
                (() => {{
                    const input = document.querySelector('.json-vault__search input');
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '{query}');
                    input.dispatchEvent(new Event('input', {{ bubbles: true }}));
                }})()
            "#)).map_err(|error| error.to_string())?;
            require(
                wait_for_webview_predicate(&webview, &format!(
                    r#"Boolean(document.querySelector('.json-vault__file[data-path="snippet.json"]')) === {expected}"#
                )).await?,
                "JSON Vault content search did not update the visible file list",
            )?;
        }
        verify_json_move(&webview, &repository, unfinished).await
    }
    .await;
    let restore = super::vault::configure_vault(
        app.clone(),
        app.state(),
        app.state(),
        previous_root.display().to_string(),
    )
    .await
    .map_err(|error| error.to_string());
    starter?;
    restore?;
    require(wait_for_webview_predicate(&webview, r#"
        Boolean(document.querySelector('.json-vault__file--active[data-path="Imported Next Electron/Project/imported.json"]')
          && document.querySelector('.json-editor .cm-content')?.textContent.includes('9007199254740993'))
    "#).await?, "Returning to the original JSON Vault did not restore its selected document")
}

async fn verify_json_move(
    webview: &tauri::Webview,
    repository: &VaultRepository,
    content: &str,
) -> Result<(), String> {
    webview
        .eval("document.querySelector('.json-vault__actions button:nth-child(2)').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            webview,
            "Boolean(document.querySelector('dialog[open] input.tool-dialog-field')?.value)",
        )
        .await?,
        "New folder did not suggest a name",
    )?;
    webview
        .eval("document.querySelector('dialog[open] .tool-dialog-command--primary').click()")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(webview, r#"
        Boolean(!document.querySelector('dialog[open]') && document.querySelector('.json-vault__folder[aria-selected="true"]'))
    "#).await?, "New folder did not become the selection")?;
    let directories = repository.list_directories()?;
    require(directories.len() == 1, "Expected one new folder")?;
    webview
        .eval("document.querySelector('.json-vault__actions button:last-child').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            webview,
            r#"
        Boolean(document.querySelector('.json-vault__file[aria-selected="true"]'))
    "#,
        )
        .await?,
        "Could not select the open snippet",
    )?;
    webview
        .eval(
            r#"
        document.querySelector('.json-vault-more summary').click()
        document.querySelector('.json-vault-more button:nth-child(2)').click()
    "#,
        )
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            webview,
            "document.querySelector('dialog[open] select.tool-dialog-field')?.options.length === 2",
        )
        .await?,
        "Move did not offer the root and the new folder",
    )?;
    webview
        .eval(
            r#"
        const target = document.querySelector('dialog[open] select.tool-dialog-field')
        target.selectedIndex = 1
        target.dispatchEvent(new Event('change', { bubbles: true }))
        document.querySelector('dialog[open] .tool-dialog-command--primary').click()
    "#,
        )
        .map_err(|error| error.to_string())?;
    let path = format!("{}/snippet.json", directories[0]);
    require(
        wait_for_webview_predicate(
            webview,
            &format!(
                r#"
        !document.querySelector('dialog[open]') &&
        document.querySelector('.json-vault__file[aria-selected="true"]')?.dataset.path === {path:?}
    "#
            ),
        )
        .await?,
        "The JSON tree did not follow the moved snippet",
    )?;
    require(
        webview
            .state::<crate::repositories::settings::SettingsRepository>()
            .active_files
            .get(VaultKind::Json, &repository.root()?)
            .as_deref()
            == Some(path.as_str()),
        "The JSON workspace did not remember the moved snippet",
    )?;
    require(
        repository.read_document(&path)?.content == content
            && !repository.root()?.join("snippet.json").exists(),
        "Moving a snippet changed its content or left the source file behind",
    )
}

async fn verify_quick_note_import(
    app: &AppHandle,
    state: &ToolWebviewManager,
) -> Result<(), String> {
    let fixture = import_fixture_directory(app)?;
    let path = fixture.path().join("quick-notes").join("Guides");
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    let content = "Imported from the Electron backup";
    fs::write(
        path.join("Guide.md"),
        format!("---\ntitle: Guide\nsyntax: text/markdown\n---\n{content}"),
    )
    .map_err(|error| error.to_string())?;
    fs::create_dir(fixture.path().join("config")).map_err(|e| e.to_string())?;
    fs::write(fixture.path().join("config/mootool-next.json"), serde_json::json!({
        "vaultActiveFiles": { (serde_json::json!(["quickNote", "/old/quick-notes"]).to_string()): "Guides/Guide.md" }
    }).to_string()).map_err(|e| e.to_string())?;
    let result = import_electron_fixture(app, fixture.path(), |items| {
        items.quick_notes == 1 && items.quick_note_folders == 1
    })?;
    require(
        result.imported.quick_notes == 1,
        "Quick Note import did not report the new note",
    )?;

    wait_for_quick_note_fixture(state, "acceptance-note.md", "Updated from disk", 2).await?;
    let imported = "Imported Next Electron/Guides/Guide.md";
    let webview = app
        .get_webview(ManagedToolId::QuickNote.webview_label())
        .ok_or("Quick Note WebView is unavailable")?;
    require(
        result.imported_files.quick_note.as_deref() == Some(imported),
        "Incorrect imported note selection",
    )?;
    let shell = app.get_webview("main").ok_or("shell unavailable")?;
    super::external_files::open_product_import_file(
        shell,
        app.clone(),
        result
            .preview
            .target
            .ok_or("missing note destination")?
            .confirmation,
        ManagedToolId::QuickNote,
        imported.into(),
    )
    .map_err(|error| error.to_string())?;
    wait_for_quick_note_fixture(state, imported, content, 2).await?;
    verify_vault_locate(&webview, imported).await
}

async fn verify_quick_note_workspace_bootstrap(
    app: &AppHandle,
    state: &ToolWebviewManager,
) -> Result<(), String> {
    let settings = app.state::<crate::repositories::settings::SettingsRepository>();
    let sqlite = app.state::<LocalDataRepository>();
    let imported = "Imported Next Electron/Guides/Guide.md";
    let source = super::quick_note_files::list_notes(app, &sqlite, false)?
        .into_iter()
        .find(|note| note.relative_path == imported)
        .ok_or("Imported Quick Note is unavailable")?;
    sqlite.save_note(source.clone())?;

    let previous = settings.snapshot();
    let empty = import_fixture_directory(app)?;
    let mut next = previous.clone();
    next.vault.quick_note_path = empty.path().display().to_string();
    let saved = settings.replace(next)?;
    app.emit(super::settings::SETTINGS_CHANGED_EVENT, &saved)
        .map_err(|error| error.to_string())?;
    let starter = async {
        wait_for_quick_note_fixture(state, "Untitled.txt", "", 1).await?;
        require(
            empty.path().join("Untitled.txt").is_file() && !empty.path().join(imported).exists(),
            "The new Quick Note Vault should contain its own starter",
        )?;
        let webview = app
            .get_webview(ManagedToolId::QuickNote.webview_label())
            .ok_or("Quick Note WebView is unavailable")?;
        fs::create_dir(empty.path().join("Inbox")).map_err(|error| error.to_string())?;
        require(
            wait_for_webview_predicate(
                &webview,
                r#"Boolean(document.querySelector('[data-path="Inbox"]'))"#,
            )
            .await?,
            "Quick Note did not discover the destination folder",
        )?;
        let vault = super::quick_note_files::open_vault(app)?;
        webview
            .eval("document.querySelector('.quick-note-color-trigger').click()")
            .map_err(|error| error.to_string())?;
        require(
            wait_for_webview_predicate(
                &webview,
                "document.querySelectorAll('.quick-note-color-option').length === 7",
            )
            .await?,
            "Quick Note did not offer the seven note colors",
        )?;
        webview
            .eval("document.querySelectorAll('.quick-note-color-option')[4].click()")
            .map_err(|error| error.to_string())?;
        tokio::time::timeout(SESSION_TIMEOUT, async {
            loop {
                if vault
                    .read("Untitled.txt")
                    .is_ok_and(|note| note.metadata.color == "blue")
                {
                    break;
                }
                sleep(Duration::from_millis(100)).await;
            }
        })
        .await
        .map_err(|_| "Quick Note did not save the selected color to the file")?;
        verify_quick_note_relocation(&webview, state).await?;
        require(
            settings
                .active_files
                .get(VaultKind::QuickNote, vault.root())
                .as_deref()
                == Some("Inbox/Report.txt"),
            "The Quick Note workspace did not remember the moved note",
        )?;
        require(
            vault.read("Inbox/Report.txt")?.metadata.color == "blue",
            "Quick Note lost its color after rename or move",
        )?;
        verify_quick_note_create_delete(&webview, state).await?;
        let original = super::quick_note_files::list_notes(app, &sqlite, false)?
            .into_iter()
            .find(|note| note.relative_path == "Inbox/Report.txt")
            .ok_or("Quick Note deletion removed the original")?;
        let old_workspace = super::quick_note_files::workspace_key(&previous);
        require(
            super::quick_note_files::delete_note(app, &sqlite, &old_workspace, &original).is_err()
                && super::quick_note_files::delete_folder(app, &sqlite, "Inbox", 1, &old_workspace)
                    .is_err(),
            "A stale deletion was accepted in another Quick Note workspace",
        )?;
        require(
            empty.path().join("Inbox/Report.txt").is_file()
                && !empty.path().join("Untitled.txt").exists()
                && !empty.path().join("Report.txt").exists()
                && !empty.path().join("Inbox/Report (2).txt").exists(),
            "Quick Note relocation left the wrong files on disk",
        )
    }
    .await;
    let restored = settings.replace(previous)?;
    app.emit(super::settings::SETTINGS_CHANGED_EVENT, &restored)
        .map_err(|error| error.to_string())?;
    starter?;
    wait_for_quick_note_fixture(state, imported, &source.content, 2).await
}

async fn verify_quick_note_relocation(
    webview: &tauri::Webview,
    state: &ToolWebviewManager,
) -> Result<(), String> {
    for (action, field, value, path) in [
        (1, "input", "Report", "Report.txt"),
        (2, "select", "Inbox", "Inbox/Report.txt"),
    ] {
        webview
            .eval(
                r#"
            document.querySelector('.quick-note-tree__row[aria-selected="true"]')
              .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
        "#,
            )
            .map_err(|error| error.to_string())?;
        require(
            wait_for_webview_predicate(
                webview,
                "Boolean(document.querySelector('.quick-note-tree-menu'))",
            )
            .await?,
            "Quick Note context menu did not open",
        )?;
        webview
            .eval(format!(
                "document.querySelector('.quick-note-tree-menu button:nth-child({action})').click()"
            ))
            .map_err(|error| error.to_string())?;
        require(
            wait_for_webview_predicate(
                webview,
                &format!(
                    "Boolean(document.querySelector('dialog[open] {field}.tool-dialog-field'))"
                ),
            )
            .await?,
            "Quick Note entry dialog did not open",
        )?;
        webview.eval(format!(r#"(() => {{
            const field = document.querySelector('dialog[open] {field}.tool-dialog-field')
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, '{value}')
            field.dispatchEvent(new Event(field.tagName === 'INPUT' ? 'input' : 'change', {{ bubbles: true }}))
            document.querySelector('dialog[open] .tool-dialog-command--primary').click()
        }})()"#)).map_err(|error| error.to_string())?;
        wait_for_quick_note_fixture(state, path, "", 1).await?;
        require(wait_for_webview_predicate(webview, &format!(r#"
            !document.querySelector('dialog[open]') &&
            document.querySelector('.quick-note-tree__row[aria-selected="true"]')?.dataset.path === {path:?}
        "#)).await?, "Quick Note selection did not follow the file")?;
    }
    Ok(())
}

async fn verify_quick_note_create_delete(
    webview: &tauri::Webview,
    state: &ToolWebviewManager,
) -> Result<(), String> {
    webview
        .eval("document.querySelector('.quick-note-tree-actions button').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            webview,
            "Boolean(document.querySelector('dialog[open] input.tool-dialog-field'))",
        )
        .await?,
        "Quick Note create dialog did not open",
    )?;
    webview.eval(r#"(() => {
        const field = document.querySelector('dialog[open] input.tool-dialog-field')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Report')
        field.dispatchEvent(new Event('input', { bubbles: true }))
        document.querySelector('dialog[open] .tool-dialog-command--primary').click()
    })()"#).map_err(|error| error.to_string())?;
    wait_for_quick_note_fixture(state, "Inbox/Report (2).txt", "", 2).await?;
    require(wait_for_webview_predicate(webview, r#"
        document.querySelector('.quick-note-tree__row[aria-selected="true"]')?.dataset.path === 'Inbox/Report (2).txt' &&
        !document.querySelectorAll('.quick-note-tree-actions button')[3].disabled
    "#).await?, "Quick Note did not select the new numbered file")?;
    webview
        .eval("document.querySelectorAll('.quick-note-tree-actions button')[3].click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            webview,
            "Boolean(document.querySelector('dialog[open] .tool-dialog-command--danger'))",
        )
        .await?,
        "Quick Note delete confirmation did not open",
    )?;
    webview
        .eval("document.querySelector('dialog[open] .tool-dialog-command--danger').click()")
        .map_err(|error| error.to_string())?;
    wait_for_quick_note_fixture(state, "Inbox/Report.txt", "", 1).await
}

async fn verify_quick_note_attachment(
    app: &AppHandle,
    state: &ToolWebviewManager,
) -> Result<(), String> {
    let vault = super::quick_note_files::open_vault(app)?;
    fs::write(
        vault.root().join("External image note.txt"),
        "---\ntitle: External image note\nsyntax: text/plain\n---\nExternal plain text",
    )
    .map_err(|error| error.to_string())?;
    let webview = app
        .get_webview(ManagedToolId::QuickNote.webview_label())
        .ok_or("Quick Note WebView is unavailable")?;
    let select_note = r#"(() => {
        const entry = document.querySelector('[data-path="External image note.txt"]');
        if (!entry) return false;
        entry.click();
        return true;
    })()"#;
    require(
        wait_for_webview_predicate(&webview, select_note).await?,
        "Quick Note did not list the external plain-text file",
    )?;
    wait_for_quick_note_fixture(state, "External image note.txt", "External plain text", 3).await?;
    let sqlite = app.state::<LocalDataRepository>();
    require(
        !sqlite
            .list_notes()?
            .iter()
            .any(|note| note.id == "External image note.txt"),
        "the external Quick Note already has a SQLite row",
    )?;
    webview
        .eval(r#"(() => {
          const image = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWEQAAAAASUVORK5CYII='), char => char.charCodeAt(0));
          const data = new DataTransfer();
          data.items.add(new File([image], 'pasted.png', { type: 'image/png' }));
          document.querySelector('.quick-note-content .cm-content').dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
          );
        })()"#)
        .map_err(|error| error.to_string())?;

    tokio::time::timeout(SESSION_TIMEOUT, async {
        loop {
            if let Ok(note) = vault.read("External image note.md")
                && let Some(relative) = note.content.lines().find_map(|line| {
                    line.strip_prefix("![image](")
                        .and_then(|path| path.strip_suffix(')'))
                })
            {
                require(
                    note.metadata.syntax == "text/markdown",
                    "pasting did not save Markdown syntax",
                )?;
                let bytes = vault.read_attachment(relative)?;
                require(
                    bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
                    "the image was not stored in the active Vault",
                )?;
                return Ok(());
            }
            sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .map_err(|_| "Quick Note did not save the pasted image in the external note".to_string())?
}

fn queue_text_diff_fixture(app: &AppHandle, left: &str, right: &str) -> Result<(), String> {
    queue_tool_operation_restore_owned(
        app,
        OperationHistory {
            id: "native-text-diff-restore".into(),
            tool_id: ManagedToolId::TextDiff.as_str().into(),
            action: "Compare".into(),
            summary: "Native acceptance fixture".into(),
            status: "success".into(),
            input_text: left.into(),
            output_text: right.into(),
            metadata_json: r#"{"ignoreWhitespace":true,"highlightMode":"lines"}"#.into(),
            created_at: 0,
        },
    )
    .map_err(|error| error.to_string())
}

async fn wait_for_text_diff_fixture(
    state: &ToolWebviewManager,
    right: &str,
    ignore_whitespace: bool,
) -> Result<(), String> {
    let started_at = Instant::now();
    let hash = content_fingerprint(right);
    while started_at.elapsed() < SESSION_TIMEOUT {
        let snapshot = state.snapshot(ManagedToolId::TextDiff);
        if let Ok(digest) = serde_json::from_str::<serde_json::Value>(&snapshot.state_digest)
            && digest["rightHash"].as_str() == Some(hash.as_str())
            && digest["ignoreWhitespace"].as_bool() == Some(ignore_whitespace)
            && digest["stats"]["changed"].as_u64() == Some(1)
        {
            return Ok(());
        }
        sleep(Duration::from_millis(100)).await;
    }
    Err("Text Diff did not compute the restored history fixture".into())
}

fn content_fingerprint(content: &str) -> String {
    let hash = content.encode_utf16().fold(0x811c9dc5u32, |hash, unit| {
        (hash ^ u32::from(unit)).wrapping_mul(0x01000193)
    });
    format!("{hash:08x}")
}

async fn verify_electron_tool_history_import(
    app: &AppHandle,
    state: &ToolWebviewManager,
) -> Result<(), String> {
    let fixture = import_fixture_directory(app)?;
    let database_dir = fixture.path().join("database");
    fs::create_dir(&database_dir).map_err(|error| error.to_string())?;
    let input = "same\r\nold text\r\nend";
    let output = "same\r\nnew text\r\nend";
    {
        let source = rusqlite::Connection::open(database_dir.join("MooToolNext.db"))
            .map_err(|error| error.to_string())?;
        source.execute(
            "CREATE TABLE t_func_history (id INTEGER PRIMARY KEY, func_type TEXT NOT NULL, summary TEXT,
               input_text TEXT, output_text TEXT, extra_data TEXT, create_time TEXT)",
            [],
        ).map_err(|error| error.to_string())?;
        source.execute(
            r#"INSERT INTO t_func_history VALUES
                (1, 'textDiff', 'Imported comparison', ?1, ?2, '{"ignoreWhitespace":false,"highlightMode":"lines"}', '2025-06-07 12:00:00')"#,
            [input, output],
        ).map_err(|error| error.to_string())?;
    }

    let webview = app
        .get_webview(ManagedToolId::TextDiff.webview_label())
        .ok_or("Text Diff WebView is unavailable")?;
    webview
        .eval("document.querySelector('.diff-toolbar__tail button').click()")
        .map_err(|error| error.to_string())?;
    require(wait_for_webview_predicate(&webview,
        r#"Boolean(document.querySelector('.func-history-list[aria-busy="false"] .func-history-empty'))"#).await?,
        "Text Diff history did not finish loading before import")?;
    let result = import_electron_fixture(app, fixture.path(), |items| items.tool_history == 1)?;
    require(
        result.imported.tool_history == 1,
        "Electron tool history import count differs",
    )?;
    require(
        wait_for_webview_predicate(
            &webview,
            r#"(() => {
        const match = [...document.querySelectorAll('.func-history-item__main')].find(
            row => row.querySelector('strong')?.textContent === 'Imported comparison'
        )
        if (!match || match.disabled) return false
        match.click()
        return true
    })()"#,
        )
        .await?,
        "Text Diff history did not refresh after import",
    )?;
    wait_for_text_diff_fixture(state, output, false).await?;
    webview.eval(r#"(() => {
        const mode = document.querySelector('.diff-toolbar option[value="unified"]').closest('select');
        mode.value = 'unified';
        mode.dispatchEvent(new Event('change', { bubbles: true }));
        document.querySelector('.diff-toolbar__options button').click();
    })()"#).map_err(|error| error.to_string())?;
    verify_text_diff_layout(app).await
}

async fn verify_text_diff_layout(app: &AppHandle) -> Result<(), String> {
    let webview = app
        .get_webview(ManagedToolId::TextDiff.webview_label())
        .ok_or("Text Diff WebView is unavailable")?;
    require(wait_for_webview_predicate(&webview, r#"
        document.querySelector('.diff-editor-grid[data-pane-layout="stacked"] .cm-diff-line-changed')?.textContent === 'old text'
        && document.querySelector('.unified-diff .cm-diff-line-removed')?.textContent === '-old text'
        && document.querySelector('.unified-diff .cm-diff-line-added')?.textContent === '+new text'
    "#).await?, "Text Diff lost the stacked editors or unified patch for the imported comparison")
}

async fn verify_electron_cron_favorites_import(
    app: &AppHandle,
    state: &ToolWebviewManager,
) -> Result<(), String> {
    let fixture = import_fixture_directory(app)?;
    let expression = "0 15 10 ? * MON-FRI";
    {
        let source = rusqlite::Connection::open(fixture.path().join("MooToolNext.db"))
            .map_err(|error| error.to_string())?;
        source.execute_batch(
            "CREATE TABLE t_next_favorite_folder (id INTEGER PRIMARY KEY, kind TEXT, title TEXT, create_time TEXT);
             CREATE TABLE t_next_favorite (id INTEGER PRIMARY KEY, kind TEXT, folder_id INTEGER, name TEXT,
                 value TEXT, description TEXT, create_time TEXT, sort_order INTEGER);
             INSERT INTO t_next_favorite_folder VALUES (42, 'cron', 'Imported schedules', '2025-06-01 12:00:00');"
        ).map_err(|error| error.to_string())?;
        source.execute(
            "INSERT INTO t_next_favorite VALUES
                (1, 'cron', 42, 'Weekdays', ?1, 'From the Electron folder', '2025-06-02 12:00:00', 0)",
            [expression],
        ).map_err(|error| error.to_string())?;
    }
    let tool = ManagedToolId::Cron;
    let webview = app
        .get_webview(tool.webview_label())
        .ok_or("Cron WebView is unavailable")?;
    webview
        .eval("document.querySelector('.cron-builder__header button').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            r#"Boolean(document.querySelector('.managed-favorite-list[aria-busy="false"]'))"#,
        )
        .await?,
        "Cron favorites did not finish loading before import",
    )?;
    let result = import_electron_fixture(app, fixture.path(), |items| {
        items.tool_favorite_folders == 1 && items.tool_favorites == 1
    })?;
    require(
        result.imported.tool_favorites == 1,
        "Cron favorite was not imported",
    )?;
    require(wait_for_webview_predicate(&webview, r#"(() => {
        const select = document.querySelector('.managed-favorite-toolbar select[aria-disabled="false"]')
        const option = [...(select?.options ?? [])].find(item => item.text === 'Imported schedules')
        if (!option) return false
        select.value = option.value
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return true
    })()"#).await?, "The open Cron favorites did not refresh its folder list")?;
    require(wait_for_webview_predicate(&webview, r#"(() => {
        const preset = document.querySelector('.managed-favorite-item__apply:not(:disabled)')
        if (preset?.querySelector('strong')?.textContent !== 'Weekdays'
            || preset.querySelector('span')?.textContent !== 'From the Electron folder') return false
        preset.click()
        return true
    })()"#).await?, "Cron could not apply the imported favorite")?;
    let hash = content_fingerprint(expression);
    let started = Instant::now();
    while started.elapsed() < SESSION_TIMEOUT {
        let snapshot = state.snapshot(tool);
        if let Ok(digest) = serde_json::from_str::<serde_json::Value>(&snapshot.state_digest)
            && digest["expressionHash"] == hash
            && digest["valid"] == true
        {
            return Ok(());
        }
        sleep(Duration::from_millis(100)).await;
    }
    Err("Cron did not restore the imported expression".into())
}

async fn verify_java_http_and_favorites_import(app: &AppHandle) -> Result<(), String> {
    let fixture = import_fixture_directory(app)?;
    let storage = import_fixture_directory(app)?;
    let database_path = storage.path().join("MooTool.db");
    let config = fixture.path().join("config");
    fs::create_dir(&config).map_err(|error| error.to_string())?;
    fs::write(
        config.join("config.setting"),
        format!("[func.advanced]\ndbFilePath={}\n", storage.path().display()),
    )
    .map_err(|error| error.to_string())?;
    {
        let source =
            rusqlite::Connection::open(&database_path).map_err(|error| error.to_string())?;
        source
            .execute_batch(
                "CREATE TABLE t_msg_http (id INTEGER PRIMARY KEY, msg_name TEXT, method TEXT, url TEXT,
                    params TEXT, headers TEXT, cookies TEXT, body TEXT, body_type TEXT, create_time DATETIME, modified_time DATETIME);
                 INSERT INTO t_msg_http VALUES (1, 'Java request', 'GET', 'https://example.test/java',
                    '[]', '[]', '[]', '', 'text/plain', '2025-06-01', '2025-06-01');
                 CREATE TABLE t_favorite_cron_list (id INTEGER PRIMARY KEY, title TEXT, remark TEXT, create_time DATETIME);
                 CREATE TABLE t_favorite_cron_item (id INTEGER PRIMARY KEY, list_id INTEGER, name TEXT,
                    value TEXT, sort_num INTEGER, remark TEXT, create_time DATETIME);
                 INSERT INTO t_favorite_cron_list VALUES (1, 'Java schedules', 'From Java', '2025-06-01');
                 INSERT INTO t_favorite_cron_item VALUES (1, 1, 'Java weekday', '0 30 10 ? * MON-FRI', 1, '', '2025-06-01');
                 CREATE TABLE t_func_history (id INTEGER PRIMARY KEY, func_type TEXT, summary TEXT,
                    input_text TEXT, output_text TEXT, extra_data TEXT, create_time DATETIME);
                 INSERT INTO t_func_history VALUES (1, 'Cron', 'Java history', '0 15 12 ? * MON-FRI',
                    'Legacy description', '日文', '2025-06-01 10:00:01');",
            )
            .map_err(|error| error.to_string())?;
    }
    let webview = app
        .get_webview(ManagedToolId::Cron.webview_label())
        .ok_or("Cron WebView is unavailable")?;
    webview
        .eval("document.querySelector('.cron-builder__header button').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            r#"Boolean(document.querySelector('.managed-favorite-list[aria-busy="false"]'))"#,
        )
        .await?,
        "Cron favorites did not finish loading before the Java import",
    )?;
    let result = import_fixture(app, ProductImportSource::Java, fixture.path(), |items| {
        items.http_requests == 1
            && items.tool_favorite_folders == 1
            && items.tool_favorites == 1
            && items.tool_history == 1
    })?;
    require(
        result
            .preview
            .source_locations
            .as_ref()
            .is_some_and(|locations| Path::new(&locations.database) == database_path),
        "Java import preview did not identify the configured database",
    )?;
    require(
        result.imported.http_requests == 1 && result.imported.tool_favorites == 1,
        "Java requests or favorites were missing from the import result",
    )?;
    let requests = app
        .state::<LocalDataRepository>()
        .list_http_requests("Java request")?;
    require(
        requests
            .first()
            .is_some_and(|request| request.url == "https://example.test/java"),
        "The HTTP tool could not read the Java request",
    )?;
    require(wait_for_webview_predicate(&webview, r#"(() => {
        const select = document.querySelector('.managed-favorite-toolbar select[aria-disabled="false"]')
        const option = [...(select?.options ?? [])].find(item => item.text === 'Java schedules')
        if (!option) return false
        if (select.value !== option.value) {
            select.value = option.value
            select.dispatchEvent(new Event('change', { bubbles: true }))
        }
        const preset = document.querySelector('.managed-favorite-item__apply:not(:disabled)')
        if (preset?.querySelector('strong')?.textContent !== 'Java weekday'
            || preset.querySelector('span')?.textContent !== 'From Java') return false
        preset.click()
        return true
    })()"#).await?, "The open Cron tool did not show the Java favorite and folder note")?;
    webview
        .eval("document.querySelector('.cron-builder__header button:nth-of-type(2)').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &webview,
            r#"(() => {
        const record = document.querySelector('.func-history-item__main:not(:disabled)')
        if (record?.querySelector('strong')?.textContent !== 'Java history') return false
        record.click()
        return true
    })()"#,
        )
        .await?,
        "Cron did not show the imported Java tool history",
    )?;
    require(wait_for_webview_predicate(&webview, r#"
        document.querySelector('#cron-expression')?.value === '0 15 12 ? * MON-FRI'
          && document.querySelector('.cron-expression-panel select:nth-of-type(2)')?.value === 'ja-JP'
    "#).await?, "Cron did not restore the imported Java expression and description language")
}

fn import_fixture_directory(app: &AppHandle) -> Result<tempfile::TempDir, String> {
    let acceptance = app.state::<NativeAcceptanceConfig>();
    tempfile::tempdir_in(
        acceptance
            .data_root
            .parent()
            .ok_or("acceptance directory has no parent")?,
    )
    .map_err(|error| error.to_string())
}

fn import_electron_fixture(
    app: &AppHandle,
    fixture: &Path,
    expected: impl FnOnce(&ProductImportCounts) -> bool,
) -> Result<ProductImportResult, String> {
    import_fixture(app, ProductImportSource::NextElectron, fixture, expected)
}

fn import_fixture(
    app: &AppHandle,
    product: ProductImportSource,
    fixture: &Path,
    expected: impl FnOnce(&ProductImportCounts) -> bool,
) -> Result<ProductImportResult, String> {
    let source = fixture.to_string_lossy().into_owned();
    let locations = if product == ProductImportSource::NextElectron {
        super::product_import::get_electron_import_locations(source.clone())
            .map_err(|error| error.to_string())?
    } else {
        None
    };
    let preview = super::product_import::preview_product_import(
        app.clone(),
        app.state(),
        product,
        source.clone(),
        locations.clone(),
    )
    .map_err(|error| error.to_string())?;
    require(
        expected(&preview.items),
        "Product fixture import preview counts differ",
    )?;
    super::product_import::run_product_import(
        app.clone(),
        app.state(),
        preview
            .target
            .ok_or("missing migration target")?
            .confirmation,
        product,
        source,
        preview.fingerprint,
        locations,
    )
    .map_err(|error| error.to_string())
}

async fn verify_java_migration_onboarding(app: &AppHandle) -> Result<(), String> {
    let shell = app.get_webview("main").ok_or("main shell is unavailable")?;
    let hint = "document.querySelector('dialog[open] .migration-hint-message')";
    require(
        wait_for_webview_predicate(&shell, &format!("Boolean({hint})")).await?,
        "the first-run hint did not open",
    )?;
    shell
        .eval(format!(
            "{hint}.closest('dialog').querySelector('.tool-dialog-command--primary').click()"
        ))
        .map_err(|error| error.to_string())?;
    let path = super::product_import::get_default_java_import_directory(app.clone())
        .map_err(|error| error.to_string())?;
    let path_json = serde_json::to_string(&path).map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&shell, &format!(r#"(() => {{
            const input = document.querySelector('.settings-import-java-directory input');
            return Boolean(input && input.value === {path_json} && document.activeElement === input);
        }})()"#)).await?,
        "opening migration settings did not focus the default Java directory",
    )?;
    shell
        .eval("document.querySelector('.settings-page button.icon-ghost').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            &shell,
            "!document.querySelector('.settings-page, dialog[open] .migration-hint-message')",
        )
        .await?,
        "the collapsed hint or settings remained open after returning to the workbench",
    )?;
    require(
        app.state::<crate::repositories::settings::SettingsRepository>()
            .snapshot()
            .general
            .legacy_migration_hint_dismissed,
        "the migration hint dismissal was not persisted",
    )
}

async fn wait_for_webview_predicate(
    webview: &tauri::Webview,
    script: &str,
) -> Result<bool, String> {
    wait_for_webview_predicate_until(webview, script, SESSION_TIMEOUT).await
}

async fn wait_for_webview_predicate_until(
    webview: &tauri::Webview,
    script: &str,
    timeout: Duration,
) -> Result<bool, String> {
    let started_at = Instant::now();
    while started_at.elapsed() < timeout {
        if evaluate_webview(webview, script).await?.as_deref() == Some("true") {
            return Ok(true);
        }
        sleep(Duration::from_millis(100)).await;
    }
    Ok(false)
}

async fn evaluate_webview(
    webview: &tauri::Webview,
    script: &str,
) -> Result<Option<String>, String> {
    let (send, mut receive) = tokio::sync::mpsc::channel(1);
    webview
        .eval_with_callback(script, move |value| {
            let _ = send.try_send(value);
        })
        .map_err(|error| error.to_string())?;
    Ok(tokio::time::timeout(Duration::from_secs(1), receive.recv())
        .await
        .ok()
        .flatten())
}

// Run against the isolated acceptance database, with the real WebView still open.
async fn verify_live_database_restore(
    app: &AppHandle,
    state: &ToolWebviewManager,
) -> Result<(), String> {
    let fixture = import_fixture_directory(app)?;
    let original = fixture.path().join("before.sqlite");
    let replacement = fixture.path().join("after.sqlite");
    let repository = app.state::<LocalDataRepository>();
    let tool = app
        .get_webview(ManagedToolId::Calculator.webview_label())
        .ok_or("Calculator WebView is unavailable")?;
    let notify = || {
        app.emit(super::local_data::LOCAL_DATA_CHANGED_EVENT, "restore")
            .map_err(|error| error.to_string())
    };
    repository.backup_to(&original)?;
    LocalDataRepository::open(replacement.clone())?
        .save_tool_draft("calculator", r#"{"expression":"88 + 11"}"#)?;
    repository.restore_from(&replacement)?;
    let check = async {
        notify()?;
        require(
            wait_for_webview_predicate(
                &tool,
                "document.querySelector('#calculator-expression')?.value === '88 + 11'",
            )
            .await?,
            "Calculator did not load the restored database draft",
        )?;
        require(
            repository
                .get_tool_draft("calculator")?
                .is_some_and(|draft| draft.contains("88 + 11")),
            "Old editor overwrote the restored database draft",
        )
    }
    .await;
    repository.rollback_restore(&original)?;
    notify()?;
    check?;
    wait_for_calculator_fixture(state).await
}

async fn wait_for_calculator_fixture(state: &ToolWebviewManager) -> Result<(), String> {
    let started_at = Instant::now();
    while started_at.elapsed() < SESSION_TIMEOUT {
        let snapshot = state.snapshot(ManagedToolId::Calculator);
        if let Ok(digest) = serde_json::from_str::<serde_json::Value>(&snapshot.state_digest)
            && digest["expression"] == "9 + 5"
            && digest["floatHex"] == "000000000000F03F"
            && digest["floatBits"] == "64"
            && digest["floatByteOrder"] == "little"
            && digest["floatDecimal"] == "1.0"
            && digest["result"] == "1.0"
        {
            return Ok(());
        }
        sleep(Duration::from_millis(100)).await;
    }
    Err("Calculator did not restore the float conversion alongside the database draft".into())
}

async fn wait_for_command_json(state: &ToolWebviewManager, content: &str) -> Result<(), String> {
    let started_at = Instant::now();
    while started_at.elapsed() < SESSION_TIMEOUT {
        let snapshot = state.snapshot(ManagedToolId::Json);
        if let Ok(digest) = serde_json::from_str::<serde_json::Value>(&snapshot.state_digest)
            && digest["contentLength"].as_u64() == Some(content.len() as u64)
        {
            return Ok(());
        }
        sleep(Duration::from_millis(100)).await;
    }
    Err("JSON did not open the newly imported command result".into())
}
async fn measure_memory_scaling(app: &AppHandle) -> Result<MemoryScalingReport, String> {
    sleep(Duration::from_millis(750)).await;
    let idle_bytes = process_tree_memory_bytes()?;
    let external_webkit_candidates_idle = external_webkit_candidates();
    let mut external_webkit_candidates_one = None;
    let mut external_webkit_candidates_ten = None;
    let mut external_webkit_candidates_all = None;
    let mut one_tool_bytes = 0;
    let mut ten_tools_bytes = 0;
    let mut all_tools_bytes = 0;
    let bounds = acceptance_bounds();
    for (index, tool_id) in PRODUCT_TOOLS.into_iter().enumerate() {
        let state = app.state::<ToolWebviewManager>();
        open_tool_webview_owned(app, state.inner(), tool_id, bounds)
            .map_err(|error| error.to_string())?;
        wait_for_session(state.inner(), tool_id).await?;
        let opened = index + 1;
        if opened == 1 {
            one_tool_bytes = process_tree_memory_bytes()?;
            external_webkit_candidates_one = external_webkit_candidates();
        } else if opened == 10 {
            ten_tools_bytes = process_tree_memory_bytes()?;
            external_webkit_candidates_ten = external_webkit_candidates();
        } else if opened == PRODUCT_TOOLS.len() {
            all_tools_bytes = process_tree_memory_bytes()?;
            external_webkit_candidates_all = external_webkit_candidates();
        }
    }
    require(
        one_tool_bytes > 0,
        "could not measure one-tool process memory",
    )?;
    require(
        ten_tools_bytes > 0,
        "could not measure ten-tool process memory",
    )?;
    require(
        all_tools_bytes > 0,
        "could not measure all-tool process memory",
    )?;
    Ok(MemoryScalingReport {
        idle_bytes,
        one_tool_bytes,
        ten_tools_bytes,
        all_tools_bytes,
        memory_scope: memory_scope(),
        external_webkit_candidates_idle,
        external_webkit_candidates_one,
        external_webkit_candidates_ten,
        external_webkit_candidates_all,
    })
}

// WebKit's macOS XPC helpers are often parented by launchd. Do not count all
// similarly named WebKit processes (Safari or other apps), which would
// overstate this application. This fallback counts only the host and processes
// with a proven parent chain to it, not full renderer memory on macOS.
fn memory_scope() -> &'static str {
    if cfg!(target_os = "macos") {
        "host-and-descendants-only; excludes launchd-owned WebKit XPC processes"
    } else {
        "host-and-descendants RSS; excludes externally parented processes and may count shared pages"
    }
}

// Parentage alone misses external WKWebView renderers. Compare process IDs
// to a pre-launch baseline, report fresh launchd-owned WebKit helpers instead
// of attributing unrelated Safari/other-app processes to MooTool. Other apps
// started during the test can still contribute; never add this metric to the
// proven process tree total or compare it as an exact footprint.
#[cfg(target_os = "macos")]
fn external_webkit_candidates() -> Option<ExternalWebKitSample> {
    let baseline = std::env::var("MOOTOOL_NATIVE_ACCEPTANCE_WEBKIT_BASELINE").ok()?;
    let baseline: HashSet<u32> = baseline
        .split(',')
        .filter(|value| !value.is_empty())
        .filter_map(|value| value.parse().ok())
        .collect();
    let output = std::process::Command::new("/bin/ps")
        .args(["-axo", "pid=,ppid=,rss=,comm="])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let mut sample = ExternalWebKitSample::default();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let mut fields = line.split_whitespace();
        let Some(pid) = fields.next().and_then(|value| value.parse::<u32>().ok()) else {
            continue;
        };
        let Some(parent) = fields.next().and_then(|value| value.parse::<u32>().ok()) else {
            continue;
        };
        let Some(rss) = fields.next().and_then(|value| value.parse::<u64>().ok()) else {
            continue;
        };
        let path = fields.collect::<Vec<_>>().join(" ");
        if parent != 1 || baseline.contains(&pid) {
            continue;
        }
        if [
            "/com.apple.WebKit.WebContent",
            "/com.apple.WebKit.GPU",
            "/com.apple.WebKit.Networking",
        ]
        .iter()
        .any(|suffix| path.ends_with(suffix))
        {
            sample.process_count += 1;
            sample.rss_bytes = sample.rss_bytes.saturating_add(rss.saturating_mul(1024));
        }
    }
    Some(sample)
}

#[cfg(not(target_os = "macos"))]
fn external_webkit_candidates() -> Option<ExternalWebKitSample> {
    None
}

fn process_tree_memory_bytes() -> Result<u64, String> {
    let root = Pid::from_u32(std::process::id());
    let mut system = System::new_all();
    system.refresh_all();
    let mut owned = HashSet::from([root]);
    loop {
        let previous = owned.len();
        for (pid, process) in system.processes() {
            if process
                .parent()
                .is_some_and(|parent| owned.contains(&parent))
            {
                owned.insert(*pid);
            }
        }
        if owned.len() == previous {
            break;
        }
    }
    let bytes = owned
        .iter()
        .filter_map(|pid| system.process(*pid))
        .map(|process| process.memory())
        .sum();
    require(bytes > 0, "process tree memory was unavailable")?;
    Ok(bytes)
}

fn measure_data_performance(
    app: &AppHandle,
    config: &NativeAcceptanceConfig,
) -> Result<(QuickNotePerformanceReport, u128), String> {
    let notes = (0..QUICK_NOTE_BENCHMARK_COUNT)
        .map(|index| QuickNote {
            id: format!("performance-note-{index:05}"),
            title: format!("Performance note {index}"),
            content: "Quick Note performance baseline content".repeat(4),
            tags: vec!["performance".into()],
            color: "default".into(),
            folder_path: format!("Performance/{:02}", index % 100),
            relative_path: String::new(),
            editor_font: "default".into(),
            line_height: "normal".into(),
            style: String::new(),
            font_size: 14,
            font_name: String::new(),
            line_spacing: 1.0,
            line_wrapping: true,
            syntax: "markdown".into(),
            pinned: index % 50 == 0,
            created_at: index as i64,
            updated_at: index as i64,
        })
        .collect();
    let repository = app.state::<LocalDataRepository>();
    let seed_started_at = Instant::now();
    repository.import_product_records(
        "performance",
        "native-acceptance-performance",
        &"b".repeat(64),
        ProductImportRecords {
            quick_notes: notes,
            ..ProductImportRecords::default()
        },
        500,
        QUICK_NOTE_BENCHMARK_COUNT as i64,
    )?;
    let seed_ms = seed_started_at.elapsed().as_millis();
    let list_started_at = Instant::now();
    let records = repository.list_notes()?.len();
    let list_ms = list_started_at.elapsed().as_millis();
    require(
        records >= QUICK_NOTE_BENCHMARK_COUNT,
        "Quick Note benchmark did not return every seeded record",
    )?;

    let performance_directory = config.data_root.join("performance");
    fs::create_dir_all(&performance_directory)
        .map_err(|error| format!("failed to create performance directory: {error}"))?;
    let digest_path = performance_directory.join("digest-100-mib.bin");
    let digest_file = fs::File::create(&digest_path)
        .map_err(|error| format!("failed to create digest benchmark file: {error}"))?;
    digest_file
        .set_len(DIGEST_BENCHMARK_BYTES)
        .map_err(|error| format!("failed to size digest benchmark file: {error}"))?;
    let digest_started_at = Instant::now();
    let digest = super::user_files::digest_path(&digest_path, "sha256")?;
    let digest_100_mib_ms = digest_started_at.elapsed().as_millis();
    require(digest.len() == 64, "100 MiB SHA-256 digest was incomplete")?;
    Ok((
        QuickNotePerformanceReport {
            records,
            seed_ms,
            list_ms,
        },
        digest_100_mib_ms,
    ))
}

fn median(values: &[u128]) -> u128 {
    if values.is_empty() {
        return 0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_unstable();
    sorted[sorted.len() / 2]
}

fn elapsed_since_epoch_ms(started_at_ms: u128) -> Option<u128> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|duration| duration.as_millis().saturating_sub(started_at_ms))
}

async fn exercise_isolation(app: &AppHandle) -> Result<String, String> {
    let state = app.state::<ToolWebviewManager>();
    let bounds = acceptance_bounds();
    // The cross-tool invariant must cover a genuinely restored, nonempty
    // document, not an empty editor that happened to report before hydration.
    let seed = r#"{"isolation":"seeded JSON workspace","count":17}"#;
    let (root, path) = app
        .state::<VaultRepository>()
        .import_document("isolation-seed", seed)?;
    app.state::<crate::repositories::settings::SettingsRepository>()
        .active_files
        .remember(VaultKind::Json, &root, &path);
    for tool_id in [ManagedToolId::Calculator, ManagedToolId::Json] {
        open_tool_webview_owned(app, state.inner(), tool_id, bounds)
            .map_err(|error| error.to_string())?;
    }
    let calculator = wait_for_session(state.inner(), ManagedToolId::Calculator).await?;
    let json = wait_for_session(state.inner(), ManagedToolId::Json).await?;
    let digest: serde_json::Value = serde_json::from_str(&json.state_digest)
        .map_err(|_| "isolation JSON digest was not valid")?;
    require(
        digest["contentLength"].as_u64() == Some(seed.len() as u64)
            && digest["contentHash"].as_str() == Some(content_fingerprint(seed).as_str()),
        "JSON session was reported before its seeded workspace document was restored",
    )?;
    require(
        calculator.session_id != json.session_id,
        "calculator and JSON shared a session ID",
    )?;

    set_tool_webview_visible_owned(app, state.inner(), ManagedToolId::Calculator, false)
        .map_err(|error| error.to_string())?;
    let json_after_hide = state.snapshot(ManagedToolId::Json);
    assert_session_preserved(&json, &json_after_hide, "cross-tool hide")?;
    require(json_after_hide.visible, "hiding calculator also hid JSON")?;

    detach_tool_webview_owned(app, state.inner(), ManagedToolId::Calculator)
        .map_err(|error| error.to_string())?;
    sleep(Duration::from_millis(250)).await;
    let json_after_detach = state.snapshot(ManagedToolId::Json);
    assert_session_preserved(&json, &json_after_detach, "cross-tool detach")?;
    require(
        json_after_detach.placement == ToolWebviewPlacement::Docked,
        "detaching calculator also changed JSON placement",
    )?;
    let hidden_calculator = dock_tool_webview_with_visibility(
        app,
        state.inner(),
        ManagedToolId::Calculator,
        bounds,
        false,
    )
    .map_err(|error| error.to_string())?;
    require(
        !hidden_calculator.visible,
        "docking an inactive tool showed it over the current tool",
    )?;
    assert_session_preserved(&calculator, &hidden_calculator, "background dock")?;

    let cold_tool = ManagedToolId::Regex;
    let shell = app.get_webview("main").ok_or("main shell is unavailable")?;
    shell
        .eval("document.querySelector('button[data-tool-window-action=\"regex\"]').click()")
        .map_err(|error| error.to_string())?;
    let regex = wait_for_session(state.inner(), cold_tool).await?;
    require(
        regex.placement == ToolWebviewPlacement::Detached,
        "the sidebar did not open the cold tool in a detached window",
    )?;
    let detached_window = app
        .get_window("tool-detached-regex")
        .ok_or("detached window is unavailable")?;
    let scale = detached_window
        .scale_factor()
        .map_err(|error| error.to_string())?;
    let normal_size = LogicalSize::new(940.0, 610.0).to_physical::<u32>(scale);
    detached_window
        .set_size(normal_size)
        .map_err(|error| error.to_string())?;
    let geometry_supports_position =
        !cfg!(target_os = "linux") || std::env::var_os("WAYLAND_DISPLAY").is_none();
    let moved_position = if geometry_supports_position {
        let position = detached_window
            .outer_position()
            .map_err(|error| error.to_string())?;
        let moved = PhysicalPosition::new(position.x + 32, position.y + 24);
        detached_window
            .set_position(moved)
            .map_err(|error| error.to_string())?;
        Some(moved)
    } else {
        None
    };
    let repository = app.state::<WindowStateRepository>();
    let normal = tokio::time::timeout(CLOSE_TIMEOUT, async {
        loop {
            if let Some(placement) = repository.placement(detached_window.label())
                && matches_window_size(PhysicalSize::new(placement.width, placement.height), normal_size)
                && moved_position.is_none_or(|position| {
                    position.x.abs_diff(placement.x) <= 4 && position.y.abs_diff(placement.y) <= 4
                })
            {
                break placement;
            }
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .map_err(|_| format!(
        "detached window did not save size {normal_size:?} and position {moved_position:?}. Actual size {:?}, position {:?}, saved geometry {:?}",
        detached_window.inner_size(), detached_window.outer_position(), repository.placement(detached_window.label())
    ))?;
    let test_maximized = cfg!(any(target_os = "macos", target_os = "windows"));
    if test_maximized {
        detached_window
            .maximize()
            .map_err(|error| error.to_string())?;
        tokio::time::timeout(CLOSE_TIMEOUT, async {
            while !detached_window.is_maximized().unwrap_or(false) {
                sleep(Duration::from_millis(25)).await;
            }
        })
        .await
        .map_err(|_| "detached window did not maximize")?;
    }
    let main_window = app.get_window("main").ok_or("main window is unavailable")?;
    main_window.hide().map_err(|error| error.to_string())?;
    detached_window.close().map_err(|error| error.to_string())?;
    let returned = tokio::time::timeout(CLOSE_TIMEOUT, async {
        loop {
            let current = state.snapshot(cold_tool);
            if current.placement == ToolWebviewPlacement::Docked
                && !current.visible
                && main_window.is_visible().unwrap_or(false)
            {
                break current;
            }
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .map_err(|_| "closing the detached window did not restore the main window and dock the tool in the background")?;
    assert_session_preserved(&regex, &returned, "native window close")?;
    assert_session_preserved(
        &json,
        &state.snapshot(ManagedToolId::Json),
        "background window close",
    )?;
    repository.flush()?;
    let state_path = app
        .state::<NativeAcceptanceConfig>()
        .data_root
        .join("config")
        .join(WINDOW_STATE_FILE_NAME);
    let persisted = WindowStateRepository::open(state_path)?
        .placement("tool-detached-regex")
        .ok_or("detached window state was not persisted")?;
    require(
        persisted.width == normal.width
            && persisted.height == normal.height
            && persisted.x == normal.x
            && persisted.y == normal.y
            && persisted.maximized == test_maximized,
        "recording the detached window did not preserve its normal geometry and maximized state",
    )?;
    detach_tool_webview_owned(app, state.inner(), cold_tool).map_err(|error| error.to_string())?;
    let restored_window = app
        .get_window("tool-detached-regex")
        .ok_or("restored window is unavailable")?;
    if test_maximized {
        tokio::time::timeout(CLOSE_TIMEOUT, async {
            while !restored_window.is_maximized().unwrap_or(false) {
                sleep(Duration::from_millis(25)).await;
            }
        })
        .await
        .map_err(|_| "detached window did not restore its maximized state")?;
        restored_window
            .unmaximize()
            .map_err(|error| error.to_string())?;
    }
    tokio::time::timeout(CLOSE_TIMEOUT, async {
        loop {
            if restored_window.inner_size().is_ok_and(|size| {
                matches_window_size(size, PhysicalSize::new(normal.width, normal.height))
            }) && (!geometry_supports_position
                || restored_window.outer_position().is_ok_and(|position| {
                    position.x.abs_diff(normal.x) <= 4 && position.y.abs_diff(normal.y) <= 4
                }))
            {
                break;
            }
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .map_err(|_| {
        format!(
            "detached window did not restore {normal:?}. Actual size {:?}, position {:?}",
            restored_window.inner_size(),
            restored_window.outer_position()
        )
    })?;
    assert_session_preserved(
        &regex,
        &state.snapshot(cold_tool),
        "window geometry restore",
    )?;
    close_and_wait(app, cold_tool).await;
    verify_workspace_restore(app, &shell).await?;
    Ok(format!(
        "isolated sessions {} and {}; cold open, window close, detached geometry, workspace restore, zoom, tool shortcuts and notifications passed",
        calculator.session_id.unwrap_or_default(),
        json.session_id.unwrap_or_default()
    ))
}

fn matches_window_size(actual: PhysicalSize<u32>, expected: PhysicalSize<u32>) -> bool {
    actual.width.abs_diff(expected.width) <= 4 && actual.height.abs_diff(expected.height) <= 4
}

async fn verify_workspace_restore(app: &AppHandle, shell: &tauri::Webview) -> Result<(), String> {
    super::desktop::focus_main_shell(app)?;
    shell
        .eval(r#"
          document.documentElement.dataset.beforeWorkspaceReload = 'true';
          document.querySelector('button[data-tool-window-action="calculator"]').closest('.nav-button-row').querySelector('.nav-button').click();
        "#)
        .map_err(|error| error.to_string())?;
    let active_calculator = r#"Boolean(document.querySelector('.nav-button[aria-current="page"] ~ [data-tool-window-action="calculator"]'))"#;
    require(
        wait_for_webview_predicate(shell, active_calculator).await?,
        "sidebar did not select the calculator in the main workspace",
    )?;
    shell
        .eval("window.location.reload()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            shell,
            &format!(
                "!document.documentElement.dataset.beforeWorkspaceReload && {active_calculator}"
            ),
        )
        .await?,
        "main workspace did not restore the calculator after reload",
    )?;
    verify_calculator_layout(app, shell).await?;
    verify_workspace_zoom(app, shell).await?;
    verify_sidebar_switches(app, shell).await?;
    verify_workspace_shortcuts(app, shell).await?;
    shell
        .eval(r#"document.querySelector('.tool-nav button[aria-label="MooTool"]').click()"#)
        .map_err(|error| error.to_string())?;
    Ok(())
}

async fn verify_sidebar_switches(app: &AppHandle, shell: &tauri::Webview) -> Result<(), String> {
    use ManagedToolId::{Calculator, Regex};
    let state = app.state::<ToolWebviewManager>();
    tokio::time::timeout(SESSION_TIMEOUT, async {
        while !state.snapshot(Calculator).visible {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .map_err(|_| "restored calculator was not shown")?;
    let calculator = state.snapshot(Calculator);
    for (from, to) in [(Calculator, Regex), (Regex, Calculator)] {
        shell
            .eval(format!(
                r#"document.querySelector('button[data-tool-window-action="{}"]').closest('.nav-button-row').querySelector('.nav-button').click()"#,
                to.as_str()
            ))
            .map_err(|error| error.to_string())?;
        // Cover both a cold open and the return to a cached native WebView.
        tokio::time::timeout(SESSION_TIMEOUT, async {
            while state.snapshot(from).visible {
                sleep(Duration::from_millis(2)).await;
            }
        })
        .await
        .map_err(|_| format!("{} remained visible after navigation", from.as_str()))?;
        require(
            state.snapshot(to).visible,
            "sidebar navigation hid the previous tool before showing its replacement",
        )?;
    }
    assert_session_preserved(
        &calculator,
        &state.snapshot(Calculator),
        "sidebar navigation",
    )
}

async fn viewport_width(view: &tauri::Webview) -> Result<u32, String> {
    evaluate_webview(view, "window.innerWidth")
        .await?
        .and_then(|value| value.parse::<u32>().ok())
        .ok_or_else(|| format!("missing viewport width for {}", view.label()))
}

async fn verify_workspace_zoom(app: &AppHandle, shell: &tauri::Webview) -> Result<(), String> {
    use super::desktop::{ZoomAction, change_window_zoom};
    let main = app.get_window("main").ok_or("main window missing")?;
    let width = viewport_width(shell).await?;
    for (action, scale) in [(ZoomAction::In, 1.2), (ZoomAction::Out, 1.0 / 1.2)] {
        change_window_zoom(&main, action)?;
        let result = async {
            require(
                wait_for_webview_predicate(
                    shell,
                    &format!("Math.abs(window.innerWidth * {scale} - {width}) <= 2"),
                )
                .await?,
                "workspace zoom did not change the shell viewport",
            )?;
            verify_calculator_layout(app, shell).await
        }
        .await;
        change_window_zoom(&main, ZoomAction::Reset)?;
        result?;
        require(
            wait_for_webview_predicate(shell, &format!("window.innerWidth === {width}")).await?,
            "actual size did not restore the shell viewport",
        )?;
        verify_calculator_layout(app, shell).await?;
    }
    Ok(())
}

async fn verify_workspace_shortcuts(app: &AppHandle, shell: &tauri::Webview) -> Result<(), String> {
    super::desktop::focus_main_shell(app)?;
    let tool_id = ManagedToolId::Calculator;
    let state = app.state::<ToolWebviewManager>();
    let tool = app
        .get_webview(tool_id.webview_label())
        .ok_or("calculator WebView is unavailable")?;
    let before = state.snapshot(tool_id);
    let workspace_bounds = state
        .stored_bounds(tool_id)
        .ok_or("missing calculator workspace bounds")?;
    let expression = "document.querySelector('#calculator-expression')";
    let search = "document.querySelector('.command-palette input[role=combobox]')";
    let back = "document.querySelector('.settings-page__header button')";
    let escape = "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}))";
    require(
        wait_for_webview_predicate(&tool, &format!("Boolean({expression})")).await?,
        "calculator expression was unavailable for shortcut acceptance",
    )?;
    let tool_focus = if cfg!(target_os = "linux") {
        "true"
    } else {
        "document.hasFocus()"
    };
    tool.set_focus().map_err(|error| error.to_string())?;
    tool.eval(format!(r#"
        {expression}.focus();
        {expression}.dispatchEvent(new KeyboardEvent('keydown', {{
          key: 'k', metaKey: navigator.platform.toLowerCase().includes('mac'),
          ctrlKey: !navigator.platform.toLowerCase().includes('mac'), bubbles: true, cancelable: true
        }}));
    "#)).map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(shell, &format!("document.activeElement === {search}")).await?,
        "search from the docked editor did not focus the command palette",
    )?;
    require(
        !state.snapshot(tool_id).visible,
        "the command palette took focus before the docked tool was hidden",
    )?;
    // Generate a local result without touching the user's clipboard. The
    // shell must record and pin the action through the native settings adapter.
    shell
        .eval("document.querySelector('[data-command-id=uuid]').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            shell,
            "!!document.querySelector('.command-palette__preview')",
        )
        .await?,
        "UUID command did not open a preview",
    )?;
    shell
        .eval(
            "document.querySelector('.command-palette__preferences button[aria-pressed]').click()",
        )
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            shell,
            "!!document.querySelector('.command-palette__preferences button[aria-pressed=true]')",
        )
        .await?,
        "UUID command could not be pinned",
    )?;
    let preferences = app
        .state::<crate::repositories::settings::SettingsRepository>()
        .snapshot()
        .command_palette
        .unwrap_or_default();
    require(
        preferences.pinned_action_ids.iter().any(|id| id == "uuid")
            && preferences
                .recent_action_ids
                .first()
                .is_some_and(|id| id == "uuid"),
        "the shell did not persist command IDs",
    )?;
    shell.eval(escape).map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(shell, &format!("document.activeElement === {search}")).await?,
        "leaving a command preview did not restore search focus",
    )?;
    shell.eval(escape).map_err(|error| error.to_string())?;
    if !wait_for_webview_predicate(
        &tool,
        &format!("{tool_focus} && document.activeElement === {expression}"),
    )
    .await?
    {
        let focus = evaluate_webview(
            &tool,
            r#"({
                focused: document.hasFocus(), visibility: document.visibilityState,
                tag: document.activeElement?.tagName, id: document.activeElement?.id
            })"#,
        )
        .await?;
        let visible = state.snapshot(tool_id).visible;
        return Err(format!(
            "dismissing the command palette did not restore the docked editor focus (visible={visible}, {focus:?})"
        ));
    }
    tokio::time::timeout(SESSION_TIMEOUT, async {
        while !state.snapshot(tool_id).visible {
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .map_err(|_| "calculator did not become visible after the command palette closed")?;

    shell
        .eval("document.querySelector('.sidebar-group-manage').click()")
        .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(
            shell,
            "Boolean(document.activeElement.closest('.custom-group-manager'))",
        )
        .await?
            && !state.snapshot(tool_id).visible,
        "the group manager did not receive focus above the hidden tool",
    )?;
    shell
        .eval("document.querySelector('dialog[open] .tool-dialog__close').click()")
        .map_err(|error| error.to_string())?;
    tokio::time::timeout(SESSION_TIMEOUT, async {
        while !state.snapshot(tool_id).visible {
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .map_err(|_| "calculator did not become visible after closing the group manager")?;
    assert_session_preserved(&before, &state.snapshot(tool_id), "group manager")?;
    app.emit_to(
        shell.label(),
        super::desktop::TRAY_NOTICE_EVENT,
        serde_json::json!({ "message": "Native acceptance notification", "tone": "error" }),
    )
    .map_err(|error| error.to_string())?;
    let notification = r#"Array.from(document.querySelectorAll('.toast--error')).find(toast => toast.querySelector('.toast__message').textContent === 'Native acceptance notification')"#;
    require(
        wait_for_webview_predicate(&tool, &format!("Boolean({notification})")).await?,
        "main workspace notification did not reach the visible docked WebView",
    )?;

    detach_tool_webview_owned(app, state.inner(), tool_id).map_err(|error| error.to_string())?;
    tool.eval(format!(r#"
        {expression}.dispatchEvent(new KeyboardEvent('keydown', {{
          key: ',', metaKey: navigator.platform.toLowerCase().includes('mac'),
          ctrlKey: !navigator.platform.toLowerCase().includes('mac'), bubbles: true, cancelable: true
        }}));
    "#)).map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(shell, &format!("document.activeElement === {back}")).await?,
        "settings from the detached editor did not focus the workspace back button",
    )?;
    shell.eval(escape).map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(shell, "!document.querySelector('.settings-page')").await?,
        "Escape did not close settings",
    )?;
    let detached = state.snapshot(tool_id);
    require(
        detached.placement == ToolWebviewPlacement::Detached,
        "settings shortcut changed the detached tool placement",
    )?;
    assert_session_preserved(&before, &detached, "workspace shortcuts")?;
    let background_tool = app
        .get_webview(ManagedToolId::Json.webview_label())
        .ok_or("background JSON WebView is unavailable")?;
    require(
        wait_for_webview_predicate(&background_tool, &format!("!({notification})")).await?,
        "the workspace notification reached the background JSON WebView",
    )?;
    tool.eval(format!(
        "({notification})?.querySelector('.toast__dismiss').click()"
    ))
    .map_err(|error| error.to_string())?;
    require(
        wait_for_webview_predicate(&tool, &format!("!({notification})")).await?,
        "detached WebView notification could not be dismissed",
    )?;
    // A detached tool owns its zoom. Docking should put it back at the
    // workspace scale without replacing the editor session.
    let shell_width = viewport_width(shell).await?;
    let tool_width = viewport_width(&tool).await?;
    super::desktop::change_window_zoom(&tool.window(), super::desktop::ZoomAction::In)?;
    require(
        wait_for_webview_predicate(
            &tool,
            &format!("Math.abs(window.innerWidth * 1.2 - {tool_width}) <= 2"),
        )
        .await?
            && viewport_width(shell).await? == shell_width,
        "the detached calculator did not zoom independently",
    )?;
    dock_tool_webview_with_visibility(app, state.inner(), tool_id, workspace_bounds, false)
        .map_err(|error| error.to_string())?;
    verify_calculator_layout(app, shell).await?;
    assert_session_preserved(&before, &state.snapshot(tool_id), "detached zoom")?;
    Ok(())
}

async fn exercise_stress(app: &AppHandle, cycles: u32) -> Result<String, String> {
    let tool_id = ManagedToolId::Calculator;
    let state = app.state::<ToolWebviewManager>();
    let bounds = acceptance_bounds();
    open_tool_webview_owned(app, state.inner(), tool_id, bounds)
        .map_err(|error| error.to_string())?;
    let before = wait_for_session(state.inner(), tool_id).await?;
    stress_tool_webview_reparent_owned(app, state.inner(), tool_id, bounds, cycles)
        .map_err(|error| error.to_string())?;
    sleep(Duration::from_millis(750)).await;
    let after = state.snapshot(tool_id);
    assert_session_preserved(&before, &after, "stress")?;
    require(
        after.last_stress_passed == Some(true),
        "native reparent stress reported a session reload or state change",
    )?;
    require(
        after.last_stress_cycles == cycles,
        "native reparent stress cycle count did not match",
    )?;
    Ok(format!(
        "{cycles} cycles, {} reparent operations, session preserved",
        after.reparent_operations
    ))
}

#[cfg(target_os = "macos")]
fn message_board_awake(app: &AppHandle) -> Result<bool, String> {
    use super::native_desktop::{MESSAGE_BOARD_SLEEP_OWNER, get_display_sleep_status};

    get_display_sleep_status(app.state(), MESSAGE_BOARD_SLEEP_OWNER.into())
        .map(|status| status.owned)
        .map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
async fn verify_message_board_presentation(
    app: &AppHandle,
    state: &ToolWebviewManager,
) -> Result<(), String> {
    let tool_id = ManagedToolId::MessageBoard;
    let webview = app
        .get_webview(tool_id.webview_label())
        .ok_or("message board WebView is missing")?;
    let enter = "document.querySelector('.message-board-stage__display').click()";
    let assert_presenting = |snapshot: ToolWebviewSnapshot, expected: bool| {
        let digest: serde_json::Value =
            serde_json::from_str(&snapshot.state_digest).map_err(|error| error.to_string())?;
        require(
            digest.get("presenting").and_then(|value| value.as_bool()) == Some(expected),
            "unexpected message board presentation state",
        )
    };

    webview.eval(enter).map_err(|error| error.to_string())?;
    assert_presenting(wait_for_session(state, tool_id).await?, true)?;
    require(
        message_board_awake(app)?,
        "message board presentation did not prevent display sleep",
    )?;
    webview.eval("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))")
        .map_err(|error| error.to_string())?;
    assert_presenting(wait_for_session(state, tool_id).await?, false)?;
    require(
        !message_board_awake(app)?,
        "Escape did not release display sleep prevention",
    )?;

    webview.eval(enter).map_err(|error| error.to_string())?;
    assert_presenting(wait_for_session(state, tool_id).await?, true)?;
    require(
        message_board_awake(app)?,
        "display sleep prevention was not active before hiding",
    )?;
    set_tool_webview_visible_owned(app, state, tool_id, false)
        .map_err(|error| error.to_string())?;
    require(
        !message_board_awake(app)?,
        "hiding the message board kept the sleep assertion",
    )?;
    set_tool_webview_visible_owned(app, state, tool_id, true).map_err(|error| error.to_string())?;
    assert_presenting(wait_for_session(state, tool_id).await?, false)?;

    webview.eval(enter).map_err(|error| error.to_string())?;
    assert_presenting(wait_for_session(state, tool_id).await?, true)?;
    require(
        message_board_awake(app)?,
        "re-entering presentation did not prevent display sleep",
    )?;
    eprintln!("[native-acceptance] message-board: presentation, Escape and hide passed");
    Ok(())
}

async fn wait_for_session(
    state: &ToolWebviewManager,
    tool_id: ManagedToolId,
) -> Result<ToolWebviewSnapshot, String> {
    let started_at = Instant::now();
    let mut stable_since = Instant::now();
    let mut stable_snapshot: Option<ToolWebviewSnapshot> = None;
    loop {
        let snapshot = state.snapshot(tool_id);
        if snapshot.page_loads > 0 && snapshot.session_id.is_some() {
            let unchanged = stable_snapshot.as_ref().is_some_and(|previous| {
                previous.page_loads == snapshot.page_loads
                    && previous.session_id == snapshot.session_id
                    && previous.state_digest == snapshot.state_digest
            });
            if unchanged {
                if stable_since.elapsed() >= SESSION_STABILITY {
                    return Ok(snapshot);
                }
            } else {
                stable_since = Instant::now();
                stable_snapshot = Some(snapshot.clone());
            }
        }
        if started_at.elapsed() >= SESSION_TIMEOUT {
            return Err(format!(
                "timed out waiting for page load and session report (loads {}, session {})",
                snapshot.page_loads,
                snapshot.session_id.is_some()
            ));
        }
        sleep(Duration::from_millis(100)).await;
    }
}

fn assert_session_preserved(
    before: &ToolWebviewSnapshot,
    after: &ToolWebviewSnapshot,
    operation: &str,
) -> Result<(), String> {
    require(
        after.page_loads == before.page_loads,
        &format!("{operation} reloaded the page"),
    )?;
    require(
        after.session_id == before.session_id,
        &format!("{operation} replaced the session ID"),
    )?;
    require(
        after.state_digest == before.state_digest,
        &format!("{operation} changed the reported state digest"),
    )
}

async fn cleanup_all_tool_webviews(app: &AppHandle) {
    for tool_id in PRODUCT_TOOLS
        .into_iter()
        .chain([ManagedToolId::EditorLab, ManagedToolId::WebviewProbe])
    {
        close_and_wait(app, tool_id).await;
    }
}

async fn close_and_wait(app: &AppHandle, tool_id: ManagedToolId) {
    let state = app.state::<ToolWebviewManager>();
    let _ = close_tool_webview_owned(app, state.inner(), tool_id);
    let started_at = Instant::now();
    while app.get_webview(tool_id.webview_label()).is_some() && started_at.elapsed() < CLOSE_TIMEOUT
    {
        sleep(Duration::from_millis(50)).await;
    }
}

fn acceptance_bounds() -> ToolWebviewBounds {
    ToolWebviewBounds {
        x: 280.0,
        y: 64.0,
        width: 1_080.0,
        height: 760.0,
    }
}

fn require(condition: bool, message: &str) -> Result<(), String> {
    condition.then_some(()).ok_or_else(|| message.to_string())
}

fn validate_absolute_path(name: &str, path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        return Err(format!("{name} must be an absolute path"));
    }
    Ok(())
}

fn write_report(path: &Path, report: &impl Serialize) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "native acceptance result path has no parent directory".to_string())?;
    fs::create_dir_all(parent).map_err(|error| {
        format!(
            "failed to create native acceptance report directory {}: {error}",
            parent.display()
        )
    })?;
    let mut contents = serde_json::to_vec_pretty(report)
        .map_err(|error| format!("failed to serialize native acceptance report: {error}"))?;
    contents.push(b'\n');
    fs::write(path, contents).map_err(|error| {
        format!(
            "failed to write native acceptance report {}: {error}",
            path.display()
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_absolute_acceptance_paths() {
        assert!(validate_absolute_path(RESULT_ENV, Path::new("result.json")).is_err());
        let absolute = if cfg!(windows) {
            Path::new(r"C:\temp\result.json")
        } else {
            Path::new("/tmp/result.json")
        };
        assert!(validate_absolute_path(RESULT_ENV, absolute).is_ok());
    }

    #[test]
    fn product_acceptance_list_excludes_engineering_surfaces() {
        let mut expected: Vec<&str> = include_str!("../../../doc/feature-baseline.md")
            .lines()
            .filter_map(|line| {
                let mut cells = line.split('|');
                cells.nth(1)?.trim().parse::<u32>().ok()?;
                Some(cells.nth(1)?.trim().trim_matches('`'))
            })
            .collect();
        let mut actual = PRODUCT_TOOLS.map(ManagedToolId::as_str);
        expected.sort_unstable();
        actual.sort_unstable();
        assert_eq!(actual.as_slice(), expected);
        assert_eq!(PRODUCT_TOOLS.len(), 27);
        assert!(!PRODUCT_TOOLS.contains(&ManagedToolId::EditorLab));
        assert!(!PRODUCT_TOOLS.contains(&ManagedToolId::WebviewProbe));
    }

    #[test]
    fn calculates_stable_performance_medians() {
        assert_eq!(median(&[]), 0);
        assert_eq!(median(&[30, 10, 20]), 20);
        assert_eq!(median(&[40, 10, 30, 20]), 30);
    }
}

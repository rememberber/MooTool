use std::{
    collections::HashMap,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

use crate::contracts::tool_webview::{
    ManagedToolId, ToolRendererStatus, ToolSessionReport, ToolWebviewBounds, ToolWebviewPlacement,
    ToolWebviewSnapshot,
};

const RENDERER_RETRY_WINDOW: Duration = Duration::from_secs(30);
const CACHE_IDLE_TTL: Duration = Duration::from_secs(120);
const CACHE_PROBE_TTL: Duration = Duration::from_secs(10);
const CACHE_IDLE_LIMIT: usize = 3;

#[derive(Clone, Copy, Debug)]
pub(crate) struct CacheProbe {
    pub tool: ManagedToolId,
    pub instance: u64,
    pub token: u64,
}

#[derive(Default)]
pub struct ToolWebviewManager {
    inner: Mutex<HashMap<ManagedToolId, ToolWebviewRuntime>>,
    next_id: AtomicU64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RendererExitAction {
    Reload(u64),
    AwaitRetry,
}

#[derive(Debug, Default)]
struct ToolWebviewRuntime {
    instance: u64,
    exists: bool,
    visible: bool,
    placement: ToolWebviewPlacement,
    bounds: Option<ToolWebviewBounds>,
    reparent_operations: u32,
    page_loads: u32,
    session_id: Option<String>,
    first_session: Option<tokio::sync::oneshot::Sender<()>>,
    state_revision: u64,
    state_digest: String,
    state_summary: String,
    renderer_status: ToolRendererStatus,
    last_renderer_exit: Option<Instant>,
    recovery_attempt: Option<u64>,
    last_stress_cycles: u32,
    last_stress_passed: Option<bool>,
    stress_expected_page_loads: u32,
    stress_expected_session_id: Option<String>,
    stress_expected_state_digest: String,
    cache_known: bool,
    cache_protected: bool,
    idle_since: Option<Instant>,
    cache_probe: Option<(u64, Instant)>,
    last_cache_probe: Option<Instant>,
}

impl ToolWebviewManager {
    pub fn begin_open(&self, tool_id: ManagedToolId, bounds: ToolWebviewBounds) -> u64 {
        let instance = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.inner
            .lock()
            .expect("tool WebView state poisoned")
            .insert(
                tool_id,
                ToolWebviewRuntime {
                    instance,
                    exists: true,
                    visible: true,
                    placement: ToolWebviewPlacement::Docked,
                    bounds: Some(bounds),
                    ..Default::default()
                },
            );
        instance
    }

    pub fn mark_open_failed(&self, tool_id: ManagedToolId) {
        self.inner
            .lock()
            .expect("tool WebView state poisoned")
            .remove(&tool_id);
    }

    pub fn mark_docked(&self, tool_id: ManagedToolId, bounds: ToolWebviewBounds) {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions.entry(tool_id).or_default();
        state.exists = true;
        state.visible = true;
        state.placement = ToolWebviewPlacement::Docked;
        state.bounds = Some(bounds);
        state.idle_since = None;
        state.cache_probe = None;
    }

    pub fn mark_detached(&self, tool_id: ManagedToolId) {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions.entry(tool_id).or_default();
        state.exists = true;
        state.visible = true;
        state.placement = ToolWebviewPlacement::Detached;
        state.idle_since = None;
        state.cache_probe = None;
    }

    pub fn mark_visible(&self, tool_id: ManagedToolId, visible: bool) {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        if let Some(state) = sessions.get_mut(&tool_id) {
            if visible {
                state.idle_since = None;
                state.cache_probe = None;
            } else if state.visible || state.idle_since.is_none() {
                state.idle_since = Some(Instant::now());
            }
            state.visible = visible;
        }
    }

    /// Cancel a probe before native navigation/reparent begins. Once marked in
    /// use, a view is not reclaimable until a later completed hide.
    pub(crate) fn reserve_cache_use(&self, tool: ManagedToolId) -> Option<u64> {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions.get_mut(&tool)?;
        state.idle_since = None;
        state.cache_probe.take().map(|(token, _)| token)
    }

    pub(crate) fn register_cache_guard(&self, tool: ManagedToolId, instance: u64) -> bool {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let Some(state) = sessions
            .get_mut(&tool)
            .filter(|state| state.exists && state.instance == instance)
        else {
            return false;
        };
        state.cache_known = true;
        true
    }

    pub(crate) fn protect_cache(&self, tool: ManagedToolId, instance: Option<u64>) -> Option<u64> {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions.get_mut(&tool)?;
        if instance.is_some_and(|instance| state.instance != instance) {
            return None;
        }
        state.cache_protected = true;
        state.cache_probe.take().map(|(token, _)| token)
    }

    fn cache_eligible(tool: ManagedToolId, state: &ToolWebviewRuntime, active: &str) -> bool {
        !matches!(
            tool,
            ManagedToolId::Json
                | ManagedToolId::QuickNote
                | ManagedToolId::EditorLab
                | ManagedToolId::WebviewProbe
        ) && tool.as_str() != active
            && state.exists
            && !state.visible
            && state.placement == ToolWebviewPlacement::Docked
            && state.renderer_status == ToolRendererStatus::Ready
            && state.page_loads > 0
            && state.session_id.is_some()
            && state.cache_known
            && !state.cache_protected
            && state.idle_since.is_some()
    }

    /// Select only reviewed, hidden, ready and unmodified candidates.
    /// A busy, unknown or dirty tool deliberately does not count toward the
    /// clean-idle limit. Every candidate still requires a fresh renderer ack.
    pub(crate) fn cache_probes(&self, now: Instant, active: &str) -> Vec<CacheProbe> {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let mut eligible = sessions
            .iter_mut()
            .filter(|(tool, state)| Self::cache_eligible(**tool, state, active))
            .collect::<Vec<_>>();
        eligible.sort_by_key(|(_, state)| (state.idle_since, state.instance));
        let excess = eligible.len().saturating_sub(CACHE_IDLE_LIMIT);
        let mut probes = Vec::new();
        for (i, (tool, state)) in eligible.into_iter().enumerate() {
            if state
                .cache_probe
                .is_some_and(|(_, sent)| now.saturating_duration_since(sent) > CACHE_PROBE_TTL)
            {
                state.cache_probe = None;
            }
            if state.cache_probe.is_some()
                || state.last_cache_probe.is_some_and(|sent| {
                    now.saturating_duration_since(sent) < Duration::from_secs(2)
                })
            {
                continue;
            }
            if i < excess
                || now.saturating_duration_since(state.idle_since.unwrap()) >= CACHE_IDLE_TTL
            {
                let token = self.next_id.fetch_add(1, Ordering::Relaxed);
                state.cache_probe = Some((token, now));
                state.last_cache_probe = Some(now);
                probes.push(CacheProbe {
                    tool: *tool,
                    instance: state.instance,
                    token,
                });
            }
        }
        probes
    }

    /// The close callback only closes the exact native WebView, and never
    /// calls back into this state lock. Reserve/use and evict are atomic
    /// relative to each other; native view removal cannot race a shell open.
    pub(crate) fn finish_cache_probe(
        &self,
        probe: CacheProbe,
        result: &str,
        active: &str,
        now: Instant,
        close: impl FnOnce() -> Result<(), String>,
    ) -> Result<bool, String> {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let Some(state) = sessions.get_mut(&probe.tool) else {
            return Ok(false);
        };
        if state.instance != probe.instance
            || state.cache_probe.map(|(token, _)| token) != Some(probe.token)
        {
            return Ok(false);
        }
        let (_, sent) = state.cache_probe.take().unwrap();
        if result == "protected" {
            state.cache_protected = true;
        }
        if result != "clean"
            || now.saturating_duration_since(sent) > CACHE_PROBE_TTL
            || !Self::cache_eligible(probe.tool, state, active)
        {
            return Ok(false);
        }
        close()?;
        sessions.remove(&probe.tool);
        Ok(true)
    }

    pub fn update_bounds(&self, tool_id: ManagedToolId, bounds: ToolWebviewBounds) {
        self.inner
            .lock()
            .expect("tool WebView state poisoned")
            .entry(tool_id)
            .or_default()
            .bounds = Some(bounds);
    }

    pub fn stored_bounds(&self, tool_id: ManagedToolId) -> Option<ToolWebviewBounds> {
        self.inner
            .lock()
            .expect("tool WebView state poisoned")
            .get(&tool_id)
            .and_then(|state| state.bounds)
    }

    pub fn mark_closed(&self, tool_id: ManagedToolId) {
        self.inner
            .lock()
            .expect("tool WebView state poisoned")
            .remove(&tool_id);
    }

    pub fn record_reparent_operations(&self, tool_id: ManagedToolId, operations: u32) {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions.entry(tool_id).or_default();
        state.reparent_operations = state.reparent_operations.saturating_add(operations);
    }

    pub fn record_page_load(&self, tool_id: ManagedToolId) {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let Some(state) = sessions.get_mut(&tool_id) else {
            return;
        };
        state.page_loads = state.page_loads.saturating_add(1);
        if state.last_stress_cycles > 0 && state.page_loads > state.stress_expected_page_loads {
            state.last_stress_passed = Some(false);
        }
    }

    pub(crate) fn first_session(
        &self,
        tool_id: ManagedToolId,
    ) -> Option<tokio::sync::oneshot::Receiver<()>> {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions.get_mut(&tool_id)?;
        if state.session_id.is_some() || state.renderer_status != ToolRendererStatus::Ready {
            return None;
        }
        let (send, receive) = tokio::sync::oneshot::channel();
        state.first_session = Some(send);
        Some(receive)
    }

    pub fn report_session(&self, tool_id: ManagedToolId, report: ToolSessionReport) -> bool {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let Some(state) = sessions.get_mut(&tool_id) else {
            return false;
        };

        let same_session = state.session_id.as_deref() == Some(report.session_id.as_str());
        if state.renderer_status == ToolRendererStatus::Failed
            || (same_session
                && (state.renderer_status == ToolRendererStatus::Recovering
                    || report.state_revision < state.state_revision))
        {
            return false;
        }
        if let Some(expected) = &state.stress_expected_session_id
            && (expected != &report.session_id
                || state.stress_expected_state_digest != report.state_digest)
        {
            state.last_stress_passed = Some(false);
        }

        state.session_id = Some(report.session_id);
        state.state_revision = report.state_revision;
        state.state_digest = report.state_digest;
        state.state_summary = report.state_summary;
        let recovered = state.renderer_status == ToolRendererStatus::Recovering;
        state.renderer_status = ToolRendererStatus::Ready;
        state.recovery_attempt = None;
        if let Some(ready) = state.first_session.take() {
            let _ = ready.send(());
        }
        recovered
    }

    pub(crate) fn instance(&self, tool_id: ManagedToolId) -> Option<u64> {
        self.inner
            .lock()
            .expect("tool WebView state poisoned")
            .get(&tool_id)
            .filter(|state| state.exists)
            .map(|state| state.instance)
    }

    pub(crate) fn renderer_exited(
        &self,
        tool_id: ManagedToolId,
        instance: u64,
        now: Instant,
    ) -> Option<RendererExitAction> {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions.get_mut(&tool_id)?;
        if state.instance != instance
            || !state.exists
            || state.renderer_status == ToolRendererStatus::Failed
        {
            return None;
        }
        let repeated = state.last_renderer_exit.is_some_and(|previous| {
            now.saturating_duration_since(previous) < RENDERER_RETRY_WINDOW
        });
        state.last_renderer_exit = Some(now);
        // A recovery may have replaced in-memory state. Keep the view until
        // the user explicitly closes it; never infer a clean checkpoint.
        state.cache_protected = true;
        state.cache_probe = None;
        state.cache_known = false;
        if repeated {
            state.renderer_status = ToolRendererStatus::Failed;
            state.recovery_attempt = None;
            return Some(RendererExitAction::AwaitRetry);
        }
        Some(RendererExitAction::Reload(
            self.start_renderer_recovery(state),
        ))
    }

    pub(crate) fn retry_renderer(&self, tool_id: ManagedToolId) -> Option<u64> {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions
            .get_mut(&tool_id)
            .filter(|state| state.renderer_status == ToolRendererStatus::Failed)?;
        state.last_renderer_exit = Some(Instant::now());
        Some(self.start_renderer_recovery(state))
    }

    fn start_renderer_recovery(&self, state: &mut ToolWebviewRuntime) -> u64 {
        let attempt = self.next_id.fetch_add(1, Ordering::Relaxed);
        state.renderer_status = ToolRendererStatus::Recovering;
        state.recovery_attempt = Some(attempt);
        attempt
    }

    pub(crate) fn fail_renderer_recovery(&self, tool_id: ManagedToolId, attempt: u64) -> bool {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let Some(state) = sessions
            .get_mut(&tool_id)
            .filter(|state| state.recovery_attempt == Some(attempt))
        else {
            return false;
        };
        state.renderer_status = ToolRendererStatus::Failed;
        state.recovery_attempt = None;
        true
    }

    pub fn finish_stress(
        &self,
        tool_id: ManagedToolId,
        cycles: u32,
        expected_page_loads: u32,
        expected_session_id: Option<String>,
        expected_state_digest: String,
    ) {
        let mut sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions.entry(tool_id).or_default();
        let passed = state.page_loads == expected_page_loads
            && state.session_id == expected_session_id
            && state.state_digest == expected_state_digest
            && expected_session_id.is_some();
        state.last_stress_cycles = cycles;
        state.last_stress_passed = Some(passed);
        state.stress_expected_page_loads = expected_page_loads;
        state.stress_expected_session_id = expected_session_id;
        state.stress_expected_state_digest = expected_state_digest;
    }

    pub fn snapshot(&self, tool_id: ManagedToolId) -> ToolWebviewSnapshot {
        let sessions = self.inner.lock().expect("tool WebView state poisoned");
        let state = sessions.get(&tool_id);
        ToolWebviewSnapshot {
            tool_id,
            exists: state.is_some_and(|state| state.exists),
            visible: state.is_some_and(|state| {
                state.visible && state.renderer_status == ToolRendererStatus::Ready
            }),
            placement: state.map_or(ToolWebviewPlacement::Closed, |state| state.placement),
            renderer_status: state.map_or(ToolRendererStatus::Ready, |state| state.renderer_status),
            reparent_operations: state.map_or(0, |state| state.reparent_operations),
            page_loads: state.map_or(0, |state| state.page_loads),
            session_id: state.and_then(|state| state.session_id.clone()),
            state_revision: state.map_or(0, |state| state.state_revision),
            state_digest: state.map_or_else(String::new, |state| state.state_digest.clone()),
            state_summary: state.map_or_else(String::new, |state| state.state_summary.clone()),
            last_stress_cycles: state.map_or(0, |state| state.last_stress_cycles),
            last_stress_passed: state.and_then(|state| state.last_stress_passed),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bounds() -> ToolWebviewBounds {
        ToolWebviewBounds {
            x: 300.0,
            y: 120.0,
            width: 800.0,
            height: 600.0,
        }
    }

    fn report(session_id: &str, revision: u64, digest: &str) -> ToolSessionReport {
        ToolSessionReport {
            session_id: session_id.into(),
            state_revision: revision,
            state_digest: digest.into(),
            state_summary: format!("revision {revision}"),
        }
    }

    #[test]
    fn first_session_signals_readiness_without_showing_a_hidden_tool() {
        let manager = ToolWebviewManager::default();
        let tool = ManagedToolId::Calculator;
        manager.begin_open(tool, bounds());
        manager.mark_visible(tool, false);
        let mut ready = manager.first_session(tool).unwrap();
        assert_eq!(
            ready.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Empty)
        );
        manager.report_session(tool, report("calculator", 1, "0"));
        assert_eq!(ready.try_recv(), Ok(()));
        assert!(!manager.snapshot(tool).visible);
        assert!(manager.first_session(tool).is_none());
    }

    #[test]
    fn limits_renderer_reloads_and_preserves_window_visibility() {
        let manager = ToolWebviewManager::default();
        let tool = ManagedToolId::Calculator;
        let instance = manager.begin_open(tool, bounds());
        manager.mark_detached(tool);
        manager.report_session(tool, report("original", 1, "saved draft"));
        let now = Instant::now();
        let Some(RendererExitAction::Reload(first_attempt)) =
            manager.renderer_exited(tool, instance, now)
        else {
            panic!("first renderer exit should reload automatically");
        };
        assert!(!manager.snapshot(tool).visible);
        assert!(!manager.report_session(tool, report("original", 2, "stale report")));
        assert!(manager.report_session(tool, report("reloaded", 1, "saved draft")));
        assert!(!manager.fail_renderer_recovery(tool, first_attempt));
        assert!(manager.snapshot(tool).visible);
        assert_eq!(
            manager.snapshot(tool).placement,
            ToolWebviewPlacement::Detached
        );

        assert_eq!(
            manager.renderer_exited(tool, instance, now + Duration::from_secs(1)),
            Some(RendererExitAction::AwaitRetry)
        );
        assert_eq!(
            manager.snapshot(tool).renderer_status,
            ToolRendererStatus::Failed
        );
        let manual_attempt = manager.retry_renderer(tool).expect("explicit retry");
        manager.mark_docked(tool, bounds());
        manager.mark_visible(tool, false);
        assert!(manager.report_session(tool, report("retried", 1, "saved draft")));
        assert!(!manager.fail_renderer_recovery(tool, manual_attempt));
        assert!(!manager.snapshot(tool).visible);

        manager.mark_closed(tool);
        manager.begin_open(tool, bounds());
        assert!(manager.renderer_exited(tool, instance, now).is_none());
        assert_eq!(
            manager.snapshot(tool).renderer_status,
            ToolRendererStatus::Ready
        );
    }

    #[test]
    fn tracks_calculator_state_across_successful_reparent_stress() {
        let manager = ToolWebviewManager::default();
        manager.begin_open(ManagedToolId::Calculator, bounds());
        manager.record_page_load(ManagedToolId::Calculator);
        manager.report_session(
            ManagedToolId::Calculator,
            report("calculator-a", 9, "9*9=81"),
        );
        manager.record_reparent_operations(ManagedToolId::Calculator, 200);
        manager.finish_stress(
            ManagedToolId::Calculator,
            100,
            1,
            Some("calculator-a".into()),
            "9*9=81".into(),
        );

        let snapshot = manager.snapshot(ManagedToolId::Calculator);
        assert_eq!(snapshot.reparent_operations, 200);
        assert_eq!(snapshot.state_revision, 9);
        assert_eq!(snapshot.state_digest, "9*9=81");
        assert_eq!(snapshot.last_stress_passed, Some(true));
    }

    #[test]
    fn isolates_sessions_by_tool_id() {
        let manager = ToolWebviewManager::default();
        manager.begin_open(ManagedToolId::Calculator, bounds());
        manager.begin_open(ManagedToolId::Color, bounds());
        manager.begin_open(ManagedToolId::Config, bounds());
        manager.begin_open(ManagedToolId::Cron, bounds());
        manager.begin_open(ManagedToolId::Crypto, bounds());
        manager.begin_open(ManagedToolId::Host, bounds());
        manager.begin_open(ManagedToolId::Http, bounds());
        manager.begin_open(ManagedToolId::Image, bounds());
        manager.begin_open(ManagedToolId::Encode, bounds());
        manager.begin_open(ManagedToolId::EditorLab, bounds());
        manager.begin_open(ManagedToolId::Json, bounds());
        manager.begin_open(ManagedToolId::MessageBoard, bounds());
        manager.begin_open(ManagedToolId::Network, bounds());
        manager.begin_open(ManagedToolId::Pdf, bounds());
        manager.begin_open(ManagedToolId::Protobuf, bounds());
        manager.begin_open(ManagedToolId::QuickNote, bounds());
        manager.begin_open(ManagedToolId::Qrcode, bounds());
        manager.begin_open(ManagedToolId::Reformat, bounds());
        manager.begin_open(ManagedToolId::Regex, bounds());
        manager.begin_open(ManagedToolId::Runtime, bounds());
        manager.begin_open(ManagedToolId::Timestamp, bounds());
        manager.begin_open(ManagedToolId::TextDiff, bounds());
        manager.begin_open(ManagedToolId::Translation, bounds());
        manager.begin_open(ManagedToolId::Ua, bounds());
        manager.begin_open(ManagedToolId::Variables, bounds());
        manager.begin_open(ManagedToolId::System, bounds());
        manager.begin_open(ManagedToolId::WebviewProbe, bounds());
        manager.report_session(
            ManagedToolId::Calculator,
            report("calculator-a", 2, "calculator"),
        );
        manager.report_session(ManagedToolId::Color, report("color-a", 3, "color"));
        manager.report_session(ManagedToolId::Config, report("config-a", 3, "config"));
        manager.report_session(ManagedToolId::Cron, report("cron-a", 4, "cron"));
        manager.report_session(ManagedToolId::Crypto, report("crypto-a", 5, "crypto"));
        manager.report_session(ManagedToolId::Host, report("host-a", 4, "host"));
        manager.report_session(ManagedToolId::Http, report("http-a", 5, "http"));
        manager.report_session(ManagedToolId::Image, report("image-a", 7, "image"));
        manager.report_session(ManagedToolId::Encode, report("encode-a", 3, "encode"));
        manager.report_session(ManagedToolId::EditorLab, report("editor-a", 5, "editor"));
        manager.report_session(ManagedToolId::Json, report("json-a", 6, "json"));
        manager.report_session(
            ManagedToolId::MessageBoard,
            report("message-board-a", 7, "message-board"),
        );
        manager.report_session(ManagedToolId::Network, report("network-a", 8, "network"));
        manager.report_session(ManagedToolId::Pdf, report("pdf-a", 6, "pdf"));
        manager.report_session(ManagedToolId::Protobuf, report("protobuf-a", 7, "protobuf"));
        manager.report_session(
            ManagedToolId::QuickNote,
            report("quick-note-a", 8, "quick-note"),
        );
        manager.report_session(ManagedToolId::Qrcode, report("qrcode-a", 8, "qrcode"));
        manager.report_session(ManagedToolId::Reformat, report("reformat-a", 7, "reformat"));
        manager.report_session(ManagedToolId::Regex, report("regex-a", 8, "regex"));
        manager.report_session(ManagedToolId::Runtime, report("runtime-a", 6, "runtime"));
        manager.report_session(
            ManagedToolId::Timestamp,
            report("timestamp-a", 9, "timestamp"),
        );
        manager.report_session(ManagedToolId::TextDiff, report("diff-a", 7, "diff"));
        manager.report_session(
            ManagedToolId::Translation,
            report("translation-a", 9, "translation"),
        );
        manager.report_session(ManagedToolId::Ua, report("ua-a", 10, "ua"));
        manager.report_session(
            ManagedToolId::Variables,
            report("variables-a", 11, "variables"),
        );
        manager.report_session(ManagedToolId::System, report("system-a", 12, "system"));
        manager.report_session(ManagedToolId::WebviewProbe, report("probe-a", 8, "probe"));

        assert_eq!(
            manager.snapshot(ManagedToolId::Calculator).state_digest,
            "calculator"
        );
        assert_eq!(manager.snapshot(ManagedToolId::Color).state_digest, "color");
        assert_eq!(
            manager.snapshot(ManagedToolId::Config).state_digest,
            "config"
        );
        assert_eq!(manager.snapshot(ManagedToolId::Cron).state_digest, "cron");
        assert_eq!(
            manager.snapshot(ManagedToolId::Crypto).state_digest,
            "crypto"
        );
        assert_eq!(manager.snapshot(ManagedToolId::Host).state_digest, "host");
        assert_eq!(manager.snapshot(ManagedToolId::Http).state_digest, "http");
        assert_eq!(manager.snapshot(ManagedToolId::Image).state_digest, "image");
        assert_eq!(
            manager.snapshot(ManagedToolId::Encode).state_digest,
            "encode"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::EditorLab).state_digest,
            "editor"
        );
        assert_eq!(manager.snapshot(ManagedToolId::Json).state_digest, "json");
        assert_eq!(
            manager.snapshot(ManagedToolId::MessageBoard).state_digest,
            "message-board"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::Network).state_digest,
            "network"
        );
        assert_eq!(manager.snapshot(ManagedToolId::Pdf).state_digest, "pdf");
        assert_eq!(
            manager.snapshot(ManagedToolId::Protobuf).state_digest,
            "protobuf"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::QuickNote).state_digest,
            "quick-note"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::Qrcode).state_digest,
            "qrcode"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::Reformat).state_digest,
            "reformat"
        );
        assert_eq!(manager.snapshot(ManagedToolId::Regex).state_digest, "regex");
        assert_eq!(
            manager.snapshot(ManagedToolId::Runtime).state_digest,
            "runtime"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::Timestamp).state_digest,
            "timestamp"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::TextDiff).state_digest,
            "diff"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::Translation).state_digest,
            "translation"
        );
        assert_eq!(manager.snapshot(ManagedToolId::Ua).state_digest, "ua");
        assert_eq!(
            manager.snapshot(ManagedToolId::Variables).state_digest,
            "variables"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::System).state_digest,
            "system"
        );
        assert_eq!(
            manager.snapshot(ManagedToolId::WebviewProbe).state_digest,
            "probe"
        );
    }

    #[test]
    fn ignores_stale_reports_from_the_same_session() {
        let manager = ToolWebviewManager::default();
        manager.begin_open(ManagedToolId::Calculator, bounds());
        manager.report_session(ManagedToolId::Calculator, report("calculator-a", 3, "new"));
        manager.report_session(
            ManagedToolId::Calculator,
            report("calculator-a", 2, "stale"),
        );

        assert_eq!(
            manager.snapshot(ManagedToolId::Calculator).state_digest,
            "new"
        );
    }

    #[test]
    fn marks_stress_failed_when_the_page_loads_again() {
        let manager = ToolWebviewManager::default();
        manager.begin_open(ManagedToolId::Calculator, bounds());
        manager.record_page_load(ManagedToolId::Calculator);
        manager.report_session(
            ManagedToolId::Calculator,
            report("calculator-a", 1, "before"),
        );
        manager.finish_stress(
            ManagedToolId::Calculator,
            100,
            1,
            Some("calculator-a".into()),
            "before".into(),
        );
        manager.record_page_load(ManagedToolId::Calculator);
        manager.report_session(
            ManagedToolId::Calculator,
            report("calculator-b", 1, "after"),
        );

        assert_eq!(
            manager
                .snapshot(ManagedToolId::Calculator)
                .last_stress_passed,
            Some(false)
        );
    }

    #[test]
    fn closing_a_tool_clears_its_session_metadata() {
        let manager = ToolWebviewManager::default();
        manager.begin_open(ManagedToolId::Calculator, bounds());
        manager.record_page_load(ManagedToolId::Calculator);
        manager.report_session(
            ManagedToolId::Calculator,
            report("calculator-a", 4, "2*(3+4)=14"),
        );

        manager.mark_closed(ManagedToolId::Calculator);

        let snapshot = manager.snapshot(ManagedToolId::Calculator);
        assert!(!snapshot.exists);
        assert_eq!(snapshot.placement, ToolWebviewPlacement::Closed);
        assert_eq!(snapshot.page_loads, 0);
        assert_eq!(snapshot.session_id, None);
        assert!(snapshot.state_digest.is_empty());
    }

    fn cache_open(
        manager: &ToolWebviewManager,
        tool: ManagedToolId,
        hidden: bool,
        known: bool,
    ) -> u64 {
        let instance = manager.begin_open(tool, bounds());
        manager.record_page_load(tool);
        manager.report_session(tool, report("fixture", 1, "state"));
        if known {
            assert!(manager.register_cache_guard(tool, instance));
        }
        if hidden {
            manager.mark_visible(tool, false);
        }
        instance
    }

    #[test]
    fn cache_keeps_pinned_dirty_detached_active_unknown_and_recovering_views() {
        use ManagedToolId::*;
        let manager = ToolWebviewManager::default();
        for tool in [
            Json, QuickNote, Http, Calculator, Cron, Encode, Ua, Protobuf, Crypto, Timestamp,
        ] {
            cache_open(&manager, tool, true, true);
        }
        cache_open(&manager, Network, true, false);
        manager.protect_cache(Http, None);
        manager.mark_detached(Calculator);
        let instance = manager.instance(Cron).unwrap();
        manager.renderer_exited(Cron, instance, Instant::now());
        let now = Instant::now() + CACHE_IDLE_TTL;
        let probes = manager.cache_probes(now, "encode");
        assert_eq!(probes.len(), 4);
        for probe in probes {
            assert!([Ua, Protobuf, Crypto, Timestamp].contains(&probe.tool));
            assert!(
                manager
                    .finish_cache_probe(probe, "clean", "encode", now, || Ok(()))
                    .unwrap()
            );
        }
        for tool in [Json, QuickNote, Http, Calculator, Cron, Encode, Network] {
            assert!(manager.snapshot(tool).exists);
        }
    }

    #[test]
    fn cache_caps_clean_idle_lru_and_rejects_busy_stale_forged_or_reactivated_probes() {
        use ManagedToolId::*;
        let manager = ToolWebviewManager::default();
        for tool in [Ua, Encode, Protobuf, Crypto, Timestamp, Reformat] {
            cache_open(&manager, tool, true, true);
        }
        let now = Instant::now();
        let probes = manager.cache_probes(now, "home");
        assert_eq!(probes.len(), 3);
        assert_eq!(probes[0].tool, Ua);
        let probe = probes[0];
        assert!(
            !manager
                .finish_cache_probe(
                    CacheProbe {
                        instance: probe.instance + 99,
                        ..probe
                    },
                    "clean",
                    "home",
                    now,
                    || panic!("forged")
                )
                .unwrap()
        );
        assert!(
            !manager
                .finish_cache_probe(probe, "busy", "home", now, || panic!("busy"))
                .unwrap()
        );
        let probe = probes[1];
        assert_eq!(manager.reserve_cache_use(probe.tool), Some(probe.token));
        assert!(
            !manager
                .finish_cache_probe(probe, "clean", "home", now, || panic!("reactivated"))
                .unwrap()
        );
        let probe = probes[2];
        assert!(
            !manager
                .finish_cache_probe(
                    probe,
                    "clean",
                    "home",
                    now + CACHE_PROBE_TTL + Duration::from_secs(1),
                    || panic!("expired")
                )
                .unwrap()
        );
        assert!(manager.snapshot(probe.tool).exists);
    }

    #[test]
    fn cache_reopens_a_fresh_instance_without_reusing_a_stale_probe() {
        let manager = ToolWebviewManager::default();
        let tool = ManagedToolId::Ua;
        let instance = cache_open(&manager, tool, true, true);
        let now = Instant::now() + CACHE_IDLE_TTL;
        let probe = manager.cache_probes(now, "home")[0];
        assert!(
            manager
                .finish_cache_probe(probe, "clean", "home", now, || Ok(()))
                .unwrap()
        );
        assert!(!manager.snapshot(tool).exists);
        let next = cache_open(&manager, tool, true, true);
        assert_ne!(instance, next);
        assert!(
            !manager
                .finish_cache_probe(probe, "clean", "home", now, || panic!("stale instance"))
                .unwrap()
        );
        assert!(manager.snapshot(tool).exists);
    }
}

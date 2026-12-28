use super::*;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CacheAcceptance {
    pub passed: bool,
    detail: String,
    memory_scope: &'static str,
    host_and_descendants_before_bytes: u64,
    host_and_descendants_after_bytes: u64,
    external_webkit_candidates_before: Option<ExternalWebKitSample>,
    external_webkit_candidates_after: Option<ExternalWebKitSample>,
    retained_views: usize,
}

pub(super) async fn run(app: &AppHandle) -> CacheAcceptance {
    cleanup_all_tool_webviews(app).await;
    let before = process_tree_memory_bytes().unwrap_or_default();
    let external_webkit_candidates_before = external_webkit_candidates();
    let outcome = exercise(app).await;
    sleep(Duration::from_millis(750)).await;
    let after = process_tree_memory_bytes().unwrap_or_default();
    let external_webkit_candidates_after = external_webkit_candidates();
    let retained_views = PRODUCT_TOOLS
        .iter()
        .filter(|tool| app.state::<ToolWebviewManager>().snapshot(**tool).exists)
        .count();
    cleanup_all_tool_webviews(app).await;
    CacheAcceptance {
        passed: outcome.is_ok(),
        detail: outcome.unwrap_or_else(|error| error),
        memory_scope: memory_scope(),
        host_and_descendants_before_bytes: before,
        host_and_descendants_after_bytes: after,
        external_webkit_candidates_before,
        external_webkit_candidates_after,
        retained_views,
    }
}

async fn exercise(app: &AppHandle) -> Result<String, String> {
    use ManagedToolId::*;
    let state = app.state::<ToolWebviewManager>();
    app.state::<WindowStateRepository>()
        .remember_active_tool("home".into())?;
    let bounds = acceptance_bounds();
    let pinned = [Json, QuickNote];
    let clean = [Ua, Encode, Reformat, Protobuf, Config, Crypto, Cron];
    let mut pinned_sessions = Vec::new();
    for tool in pinned {
        open_tool_webview_owned(app, state.inner(), tool, bounds)
            .map_err(|error| error.to_string())?;
        pinned_sessions.push(wait_for_session(state.inner(), tool).await?.session_id);
        set_tool_webview_visible_owned(app, state.inner(), tool, false)
            .map_err(|error| error.to_string())?;
    }

    open_tool_webview_owned(app, state.inner(), Http, bounds).map_err(|error| error.to_string())?;
    let original = wait_for_session(state.inner(), Http).await?;
    let dirty_session = original.session_id;
    app.get_webview(Http.webview_label()).ok_or("HTTP workspace missing")?.eval(r#"{
        const element=document.querySelector('input[aria-label="URL"]');
        if(element){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,'https://example.invalid/cache-draft');element.dispatchEvent(new Event('input',{bubbles:true}));}
    }"#).map_err(|error| error.to_string())?;
    let mut dirty = wait_for_session(state.inner(), Http).await?;
    let started = Instant::now();
    while dirty.state_digest == original.state_digest && started.elapsed() < SESSION_TIMEOUT {
        sleep(Duration::from_millis(50)).await;
        dirty = state.snapshot(Http);
    }
    require(
        dirty.state_digest != original.state_digest,
        "HTTP synthetic dirty draft did not apply",
    )?;
    set_tool_webview_visible_owned(app, state.inner(), Http, false)
        .map_err(|error| error.to_string())?;

    open_tool_webview_owned(app, state.inner(), Qrcode, bounds)
        .map_err(|error| error.to_string())?;
    let detached = wait_for_session(state.inner(), Qrcode).await?.session_id;
    detach_tool_webview_owned(app, state.inner(), Qrcode).map_err(|error| error.to_string())?;

    let mut first_clean = None;
    for tool in clean {
        open_tool_webview_owned(app, state.inner(), tool, bounds)
            .map_err(|error| error.to_string())?;
        let session = wait_for_session(state.inner(), tool).await?.session_id;
        if first_clean.is_none() {
            first_clean = session;
        }
        set_tool_webview_visible_owned(app, state.inner(), tool, false)
            .map_err(|error| error.to_string())?;
    }

    let started = Instant::now();
    loop {
        let remaining = clean
            .iter()
            .filter(|tool| state.snapshot(**tool).exists)
            .count();
        if remaining <= 3 && !state.snapshot(Ua).exists {
            break;
        }
        if started.elapsed() >= SESSION_TIMEOUT {
            return Err(format!(
                "cache did not trim seven clean native views to three; {remaining} remained"
            ));
        }
        sleep(Duration::from_millis(100)).await;
    }
    for (tool, session) in pinned.into_iter().zip(pinned_sessions) {
        require(
            state.snapshot(tool).session_id == session
                && app.get_webview(tool.webview_label()).is_some(),
            "pinned JSON/Quick Note renderer was retired",
        )?;
    }
    require(
        state.snapshot(Http).session_id == dirty_session
            && state.snapshot(Http).state_digest == dirty.state_digest,
        "cache retired or reset dirty HTTP workspace",
    )?;
    require(
        state.snapshot(Qrcode).session_id == detached
            && state.snapshot(Qrcode).placement == ToolWebviewPlacement::Detached,
        "cache retired detached QR workspace",
    )?;
    require(
        app.get_webview(Ua.webview_label()).is_none(),
        "native UA WebView was not actually closed",
    )?;
    open_tool_webview_owned(app, state.inner(), Ua, bounds).map_err(|error| error.to_string())?;
    let reopened = wait_for_session(state.inner(), Ua).await?;
    require(
        reopened.session_id != first_clean,
        "UA reopened with the retired session identity",
    )?;
    require(
        app.get_webview(Ua.webview_label()).is_some(),
        "UA WebView did not reopen",
    )?;
    Ok("Seven clean native tools capped at three; JSON and Quick Note retained original sessions, dirty HTTP and detached QR preserved; UA native view closed and reopened".into())
}

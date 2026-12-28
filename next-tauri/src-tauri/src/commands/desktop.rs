use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::Path,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use serde::{Deserialize, Serialize};
use tauri::{
    App, AppHandle, Emitter, Manager, Runtime, State, Webview, Window, WindowEvent,
    menu::{CheckMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, SubmenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use crate::{
    commands::tool_webview::{PRODUCT_TOOLS, require_shell},
    contracts::{
        command_palette::COMMAND_ACTION_IDS,
        desktop::CloseDecision,
        error::AppResult,
        settings::{AppLanguage, AppSettings, CloseBehavior},
        tool_webview::ManagedToolId,
    },
    repositories::{
        settings::SettingsRepository,
        window_state::{WINDOW_STATE_FILE_NAME, WindowStateRepository},
    },
};

pub const CLOSE_REQUESTED_EVENT: &str = "mootool://close-requested";
const OPEN_COMMAND_PALETTE_EVENT: &str = "mootool://open-command-palette";
const RUN_COMMAND_ACTION_EVENT: &str = "mootool://run-command-action";
const OPEN_TOOL_EVENT: &str = "mootool://open-tool";
#[cfg(target_os = "macos")]
const MENU_SELECT_ALL: &str = "mootool-select-all";
const MENU_SHOW: &str = "mootool-show";
const MENU_SEARCH: &str = "mootool-search";
const MENU_SETTINGS: &str = "mootool-settings";
const SETTINGS_MENU_PREFIX: &str = "mootool-settings:";
const MENU_ACTUAL_SIZE: &str = "mootool-actual-size";
const MENU_ZOOM_IN: &str = "mootool-zoom-in";
const MENU_ZOOM_OUT: &str = "mootool-zoom-out";
const MENU_HIDE: &str = "mootool-hide-to-tray";
const MENU_QUIT: &str = "mootool-quit";
const MENU_COLOR: &str = "mootool-tray-color";
const MENU_SCREENSHOT: &str = "mootool-tray-screenshot";
const MENU_TRANSLATION: &str = "mootool-tray-translation";
const TRAY_COMMAND_PREFIX: &str = "mootool-command:";
const TRAY_HOST_PREFIX: &str = "mootool-host:";
const ACTIVE_HOST_FILE_NAME: &str = "active-host-id";
pub(super) const TRAY_NOTICE_EVENT: &str = "mootool://tray-notice";
const TRAY_ID: &str = "mootool-next-tauri-tray";
const AUTOSTART_ARGUMENT: &str = "--mootool-autostart";
const TRAY_ICON_BYTES: &[u8] = include_bytes!("../../icons/tray-icon.png");

#[derive(Default)]
pub struct TrayMenuState {
    actions: Mutex<Vec<TrayQuickAction>>,
}

#[derive(Clone)]
struct TrayQuickAction {
    id: String,
    label: String,
}

#[derive(Deserialize)]
pub struct TrayQuickActionInput {
    id: String,
    label: String,
}

#[derive(Default)]
pub struct DesktopLifecycle {
    focused_windows: Mutex<BTreeSet<String>>,
    close_prompt_active: AtomicBool,
    hidden_windows: Mutex<BTreeSet<String>>,
    zoom_levels: Mutex<BTreeMap<String, i8>>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CloseRequestPayload {
    can_minimize_to_tray: bool,
}

#[derive(Clone, Copy)]
struct MenuLabels {
    file: &'static str,
    about: &'static str,
    check_updates: &'static str,
    backup: &'static str,
    shortcuts: &'static str,
    view: &'static str,
    appearance: &'static str,
    layout: &'static str,
    tools: &'static str,
    runtime: &'static str,
    tool_defaults: &'static str,
    undo: &'static str,
    redo: &'static str,
    cut: &'static str,
    copy: &'static str,
    paste: &'static str,
    select_all: &'static str,
    actual_size: &'static str,
    zoom_in: &'static str,
    zoom_out: &'static str,
    fullscreen: &'static str,
    minimize: &'static str,
    zoom: &'static str,
    bring_all_to_front: &'static str,
    hide_others: &'static str,
    show_all: &'static str,
    show: &'static str,
    search: &'static str,
    settings: &'static str,
    hide: &'static str,
    quit: &'static str,
    edit: &'static str,
    window: &'static str,
    tray_open: &'static str,
    tray_palette: &'static str,
    tray_actions: &'static str,
    tray_color: &'static str,
    tray_screenshot: &'static str,
    tray_translation: &'static str,
    tray_quit: &'static str,
    tray_host_switched: &'static str,
    tray_host_failed: &'static str,
}

fn menu_labels(language: AppLanguage) -> MenuLabels {
    match language {
        AppLanguage::SimplifiedChinese => MenuLabels {
            file: "文件",
            about: "关于 MooTool",
            check_updates: "检查更新…",
            backup: "同步与备份…",
            shortcuts: "快捷键…",
            view: "显示",
            appearance: "外观…",
            layout: "布局与习惯…",
            tools: "工具",
            runtime: "运行环境…",
            tool_defaults: "工具默认值…",
            undo: "撤销",
            redo: "重做",
            cut: "剪切",
            copy: "复制",
            paste: "粘贴",
            select_all: "全选",
            actual_size: "实际大小",
            zoom_in: "放大",
            zoom_out: "缩小",
            fullscreen: "进入全屏幕",
            minimize: "最小化",
            zoom: "缩放",
            bring_all_to_front: "前置全部窗口",
            hide_others: "隐藏其他",
            show_all: "全部显示",
            show: "显示 MooTool",
            search: "搜索工具",
            settings: "设置…",
            hide: "隐藏 MooTool",
            quit: "退出 MooTool Next Tauri",
            edit: "编辑",
            window: "窗口",
            tray_open: "打开 MooTool",
            tray_palette: "命令面板…",
            tray_actions: "快捷动作",
            tray_color: "取色器",
            tray_screenshot: "截图",
            tray_translation: "翻译",
            tray_quit: "退出 MooTool",
            tray_host_switched: "Host 已切换：{name}",
            tray_host_failed: "Host 切换失败",
        },
        AppLanguage::English => MenuLabels {
            file: "File",
            about: "About MooTool",
            check_updates: "Check for Updates…",
            backup: "Sync and Backup…",
            shortcuts: "Keyboard Shortcuts…",
            view: "View",
            appearance: "Appearance…",
            layout: "Layout and Behavior…",
            tools: "Tools",
            runtime: "Runtimes…",
            tool_defaults: "Tool Defaults…",
            undo: "Undo",
            redo: "Redo",
            cut: "Cut",
            copy: "Copy",
            paste: "Paste",
            select_all: "Select All",
            actual_size: "Actual Size",
            zoom_in: "Zoom In",
            zoom_out: "Zoom Out",
            fullscreen: "Enter Full Screen",
            minimize: "Minimize",
            zoom: "Zoom",
            bring_all_to_front: "Bring All to Front",
            hide_others: "Hide Others",
            show_all: "Show All",
            show: "Show MooTool",
            search: "Search Tools",
            settings: "Settings…",
            hide: "Hide MooTool",
            quit: "Quit MooTool Next Tauri",
            edit: "Edit",
            window: "Window",
            tray_open: "Open MooTool",
            tray_palette: "Command Palette…",
            tray_actions: "Quick Actions",
            tray_color: "Color Picker",
            tray_screenshot: "Capture",
            tray_translation: "Translation",
            tray_quit: "Quit MooTool",
            tray_host_switched: "Host switched: {name}",
            tray_host_failed: "Host switch failed",
        },
        AppLanguage::Japanese => MenuLabels {
            file: "ファイル",
            about: "MooTool について",
            check_updates: "アップデートを確認…",
            backup: "同期とバックアップ…",
            shortcuts: "キーボードショートカット…",
            view: "表示",
            appearance: "外観…",
            layout: "レイアウトと操作…",
            tools: "ツール",
            runtime: "実行環境…",
            tool_defaults: "ツールのデフォルト…",
            undo: "取り消す",
            redo: "やり直す",
            cut: "カット",
            copy: "コピー",
            paste: "ペースト",
            select_all: "すべてを選択",
            actual_size: "実際のサイズ",
            zoom_in: "拡大",
            zoom_out: "縮小",
            fullscreen: "フルスクリーンにする",
            minimize: "しまう",
            zoom: "拡大／縮小",
            bring_all_to_front: "すべてを手前に移動",
            hide_others: "ほかを隠す",
            show_all: "すべてを表示",
            show: "MooTool を表示",
            search: "ツールを検索",
            settings: "設定…",
            hide: "MooTool を隠す",
            quit: "MooTool Next Tauri を終了",
            edit: "編集",
            window: "ウィンドウ",
            tray_open: "MooTool を開く",
            tray_palette: "コマンドパレット…",
            tray_actions: "クイックアクション",
            tray_color: "スポイト",
            tray_screenshot: "スクリーンショット",
            tray_translation: "翻訳",
            tray_quit: "MooTool を終了",
            tray_host_switched: "Host を切り替えました：{name}",
            tray_host_failed: "Host の切り替えに失敗しました",
        },
    }
}

fn load_tray_icon() -> Result<tauri::image::Image<'static>, String> {
    let rgba = image::load_from_memory_with_format(TRAY_ICON_BYTES, image::ImageFormat::Png)
        .map_err(|error| format!("failed to decode system tray icon: {error}"))?
        .to_rgba8();
    let (width, height) = rgba.dimensions();
    Ok(tauri::image::Image::new_owned(
        rgba.into_raw(),
        width,
        height,
    ))
}

fn sanitize_menu_label(value: &str) -> String {
    let label: String = value
        .chars()
        .filter(|character| !character.is_control())
        .take(80)
        .collect();
    label.trim().to_string()
}

fn default_tray_actions(language: AppLanguage) -> Vec<TrayQuickAction> {
    let labels: [(&str, &str); 3] = match language {
        AppLanguage::SimplifiedChinese => [
            ("uuid", "生成 UUID"),
            ("json-format", "格式化 JSON"),
            ("base64-decode", "Base64 解码"),
        ],
        AppLanguage::English => [
            ("uuid", "Generate UUID"),
            ("json-format", "Format JSON"),
            ("base64-decode", "Base64 decode"),
        ],
        AppLanguage::Japanese => [
            ("uuid", "UUID を生成"),
            ("json-format", "JSON を整形"),
            ("base64-decode", "Base64 を復号"),
        ],
    };
    labels
        .into_iter()
        .map(|(id, label)| TrayQuickAction {
            id: id.to_string(),
            label: label.to_string(),
        })
        .collect()
}

fn normalize_tray_actions(
    actions: Vec<TrayQuickActionInput>,
    language: AppLanguage,
) -> Vec<TrayQuickAction> {
    let mut result = Vec::new();
    for action in actions {
        let Some(id) = COMMAND_ACTION_IDS
            .iter()
            .copied()
            .find(|item| *item == action.id)
        else {
            continue;
        };
        if result.iter().any(|item: &TrayQuickAction| item.id == id) {
            continue;
        }
        let label = sanitize_menu_label(&action.label);
        if label.is_empty() {
            continue;
        }
        result.push(TrayQuickAction {
            id: id.to_string(),
            label,
        });
        if result.len() == COMMAND_ACTION_IDS.len() {
            break;
        }
    }
    if result.is_empty() {
        default_tray_actions(language)
    } else {
        result
    }
}

fn current_tray_actions(
    app: &AppHandle,
    language: AppLanguage,
) -> Result<Vec<TrayQuickAction>, String> {
    let Some(state) = app.try_state::<TrayMenuState>() else {
        return Ok(default_tray_actions(language));
    };
    let actions = state
        .actions
        .lock()
        .map_err(|_| "tray menu state is unavailable".to_string())?;
    if actions.is_empty() {
        Ok(default_tray_actions(language))
    } else {
        Ok(actions.clone())
    }
}

struct TrayHostItem {
    id: i64,
    label: String,
    checked: bool,
}

pub fn matching_host_id(stored: Option<i64>, ids: &[i64]) -> Option<i64> {
    stored.filter(|id| *id > 0 && ids.contains(id))
}

fn active_host_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|error| format!("failed to resolve active host directory: {error}"))?
        .join(ACTIVE_HOST_FILE_NAME))
}

fn read_active_host_id(app: &AppHandle) -> Option<i64> {
    let path = active_host_path(app).ok()?;
    let text = fs::read_to_string(path).ok()?;
    text.trim().parse::<i64>().ok().filter(|id| *id > 0)
}

pub fn remember_active_host(app: &AppHandle, id: Option<i64>) -> Result<(), String> {
    let path = active_host_path(app)?;
    match id.filter(|value| *value > 0) {
        Some(id) => {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|error| format!("failed to create active host directory: {error}"))?;
            }
            fs::write(path, id.to_string())
                .map_err(|error| format!("failed to remember active host: {error}"))
        }
        None => {
            if path.exists() {
                fs::remove_file(path)
                    .map_err(|error| format!("failed to clear active host: {error}"))?;
            }
            Ok(())
        }
    }
}

fn tray_hosts(app: &AppHandle) -> Vec<TrayHostItem> {
    let Some(repository) = app.try_state::<crate::repositories::local_data::LocalDataRepository>()
    else {
        return Vec::new();
    };
    let Ok(profiles) = repository.list_host_profiles("", false) else {
        return Vec::new();
    };
    let ids = profiles
        .iter()
        .map(|profile| profile.id)
        .collect::<Vec<_>>();
    let active = matching_host_id(read_active_host_id(app), &ids);
    if read_active_host_id(app) != active {
        let _ = remember_active_host(app, active);
    }
    profiles
        .into_iter()
        .filter_map(|profile| {
            let label = sanitize_menu_label(&profile.name);
            if label.is_empty() {
                None
            } else {
                Some(TrayHostItem {
                    id: profile.id,
                    label,
                    checked: active == Some(profile.id),
                })
            }
        })
        .collect()
}

fn show_host_switch_error(app: &AppHandle, message: &str) {
    let language = app
        .try_state::<SettingsRepository>()
        .map(|repository| repository.snapshot().general.language)
        .unwrap_or_default();
    app.dialog()
        .message(message)
        .title(menu_labels(language).tray_host_failed)
        .kind(MessageDialogKind::Error)
        .blocking_show();
}

fn switch_host_from_tray(app: &AppHandle, host_id: i64) -> Result<(), String> {
    let repository = app
        .try_state::<crate::repositories::local_data::LocalDataRepository>()
        .ok_or_else(|| "host profiles are unavailable".to_string())?;
    let profiles = repository.list_host_profiles("", true)?;
    let Some(profile) = profiles.into_iter().find(|item| item.id == host_id) else {
        remember_active_host(app, None)?;
        let settings = app.state::<SettingsRepository>().snapshot();
        return apply_tray_menu(app, &settings);
    };
    let current =
        crate::commands::local_data::read_system_hosts().map_err(|error| error.message)?;
    let name = profile.name.clone();
    crate::commands::local_data::write_system_hosts(
        app.clone(),
        profile.content,
        current.content,
        Some(profile.id),
    )
    .map_err(|error| error.message)?;
    let language = app
        .state::<SettingsRepository>()
        .snapshot()
        .general
        .language;
    let body = menu_labels(language)
        .tray_host_switched
        .replace("{name}", &name);
    app.emit_to(
        "main",
        TRAY_NOTICE_EVENT,
        serde_json::json!({ "message": body, "tone": "success" }),
    )
    .map_err(|error| format!("failed to report host switch: {error}"))?;
    Ok(())
}

pub fn refresh_tray(app: &AppHandle) -> Result<(), String> {
    let Some(repository) = app.try_state::<SettingsRepository>() else {
        return Ok(());
    };
    apply_tray_menu(app, &repository.snapshot())
}

fn build_tray_menu(
    app: &AppHandle,
    language: AppLanguage,
    actions: &[TrayQuickAction],
) -> Result<Menu<tauri::Wry>, String> {
    let labels = menu_labels(language);
    let open = MenuItem::with_id(app, MENU_SHOW, labels.tray_open, true, None::<&str>)
        .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let palette = MenuItem::with_id(app, MENU_SEARCH, labels.tray_palette, true, None::<&str>)
        .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let mut command_items = Vec::with_capacity(actions.len());
    for action in actions {
        command_items.push(
            MenuItem::with_id(
                app,
                format!("{TRAY_COMMAND_PREFIX}{}", action.id),
                &action.label,
                true,
                None::<&str>,
            )
            .map_err(|error| format!("failed to create tray menu: {error}"))?,
        );
    }
    let mut quick_actions = SubmenuBuilder::new(app, labels.tray_actions);
    for item in &command_items {
        quick_actions = quick_actions.item(item);
    }
    let quick_actions = quick_actions
        .build()
        .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let settings = MenuItem::with_id(app, MENU_SETTINGS, labels.settings, true, None::<&str>)
        .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let separator = PredefinedMenuItem::separator(app)
        .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let color = MenuItem::with_id(app, MENU_COLOR, labels.tray_color, true, None::<&str>)
        .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let screenshot = MenuItem::with_id(
        app,
        MENU_SCREENSHOT,
        labels.tray_screenshot,
        true,
        None::<&str>,
    )
    .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let translation = MenuItem::with_id(
        app,
        MENU_TRANSLATION,
        labels.tray_translation,
        true,
        None::<&str>,
    )
    .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let separator_after_tools = PredefinedMenuItem::separator(app)
        .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let hosts = tray_hosts(app);
    let mut host_items = Vec::with_capacity(hosts.len());
    for host in &hosts {
        host_items.push(
            CheckMenuItem::with_id(
                app,
                format!("{TRAY_HOST_PREFIX}{}", host.id),
                &host.label,
                true,
                host.checked,
                None::<&str>,
            )
            .map_err(|error| format!("failed to create tray menu: {error}"))?,
        );
    }
    let separator_after_hosts = PredefinedMenuItem::separator(app)
        .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let quit = MenuItem::with_id(app, MENU_QUIT, labels.tray_quit, true, None::<&str>)
        .map_err(|error| format!("failed to create tray menu: {error}"))?;
    let mut entries: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = vec![
        &open,
        &palette,
        &quick_actions,
        &settings,
        &separator,
        &color,
        &screenshot,
        &translation,
        &separator_after_tools,
    ];
    for item in &host_items {
        entries.push(item);
    }
    if !host_items.is_empty() {
        entries.push(&separator_after_hosts);
    }
    entries.push(&quit);
    Menu::with_items(app, &entries).map_err(|error| format!("failed to create tray menu: {error}"))
}

fn apply_tray_menu(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return Ok(());
    };
    let actions = current_tray_actions(app, settings.general.language)?;
    let menu = build_tray_menu(app, settings.general.language, &actions)?;
    tray.set_menu(Some(menu))
        .map_err(|error| format!("failed to apply tray menu: {error}"))?;
    tray.set_tooltip(Some("MooTool"))
        .map_err(|error| format!("failed to apply tray tooltip: {error}"))?;
    tray.set_visible(settings.general.tray_enabled)
        .map_err(|error| format!("failed to apply system tray visibility: {error}"))
}

#[tauri::command]
pub fn sync_tray_quick_actions(
    app: AppHandle,
    state: tauri::State<'_, TrayMenuState>,
    actions: Vec<TrayQuickActionInput>,
) -> AppResult<()> {
    let settings = app.state::<SettingsRepository>().snapshot();
    let normalized = normalize_tray_actions(actions, settings.general.language);
    *state
        .actions
        .lock()
        .map_err(|_| "tray menu state is unavailable")? = normalized;
    apply_tray_menu(&app, &settings)?;
    Ok(())
}

pub fn build_application_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    build_application_menu_for(app, &AppSettings::default())
}

fn build_application_menu_for(
    app: &AppHandle,
    settings_value: &AppSettings,
) -> tauri::Result<Menu<tauri::Wry>> {
    use crate::contracts::shortcuts::native_accelerator;
    let labels = menu_labels(settings_value.general.language);
    let show = MenuItem::with_id(app, MENU_SHOW, labels.show, true, Some("CmdOrCtrl+Shift+M"))?;
    let search = MenuItem::with_id(
        app,
        MENU_SEARCH,
        labels.search,
        true,
        Some(native_accelerator(&settings_value.shortcuts.search).as_str()),
    )?;
    let settings = MenuItem::with_id(
        app,
        MENU_SETTINGS,
        labels.settings,
        true,
        Some(native_accelerator(&settings_value.shortcuts.settings).as_str()),
    )?;
    let quit = MenuItem::with_id(app, MENU_QUIT, labels.quit, true, Some("CmdOrCtrl+Q"))?;
    let hide = MenuItem::with_id(
        app,
        MENU_HIDE,
        labels.hide,
        settings_value.general.tray_enabled,
        Some("CmdOrCtrl+Shift+H"),
    )?;
    let link = |category: &str| format!("{SETTINGS_MENU_PREFIX}{category}");
    let application = if cfg!(target_os = "macos") {
        SubmenuBuilder::new(app, "MooTool")
            .text(link("about"), labels.about)
            .text(link("check-updates"), labels.check_updates)
            .separator()
            .item(&settings)
            .text(link("data"), labels.backup)
            .text(link("shortcuts"), labels.shortcuts)
            .separator()
            .hide_with_text(labels.hide)
            .hide_others_with_text(labels.hide_others)
            .show_all_with_text(labels.show_all)
    } else {
        SubmenuBuilder::new(app, labels.file)
            .item(&settings)
            .text(link("data"), labels.backup)
            .text(link("shortcuts"), labels.shortcuts)
            .text(link("check-updates"), labels.check_updates)
            .separator()
            .item(&hide)
    }
    .separator()
    .item(&quit)
    .build()?;
    let edit = SubmenuBuilder::new(app, labels.edit)
        .undo_with_text(labels.undo)
        .redo_with_text(labels.redo)
        .separator()
        .cut_with_text(labels.cut)
        .copy_with_text(labels.copy)
        .paste_with_text(labels.paste);
    // AppKit's predefined Select All calls selectAll: on WKWebView, bypassing
    // CodeMirror's Mod-a command and selecting only its virtualized DOM.
    #[cfg(target_os = "macos")]
    let select_all = MenuItem::with_id(
        app,
        MENU_SELECT_ALL,
        labels.select_all,
        true,
        Some("CmdOrCtrl+A"),
    )?;
    #[cfg(target_os = "macos")]
    let edit = edit.item(&select_all);
    #[cfg(not(target_os = "macos"))]
    let edit = edit.select_all_with_text(labels.select_all);
    let edit = edit.separator().item(&search).build()?;
    let actual_size = MenuItem::with_id(
        app,
        MENU_ACTUAL_SIZE,
        labels.actual_size,
        true,
        Some("CmdOrCtrl+0"),
    )?;
    let zoom_in = MenuItem::with_id(app, MENU_ZOOM_IN, labels.zoom_in, true, Some("CmdOrCtrl+="))?;
    let zoom_out = MenuItem::with_id(
        app,
        MENU_ZOOM_OUT,
        labels.zoom_out,
        true,
        Some("CmdOrCtrl+-"),
    )?;
    let view = SubmenuBuilder::new(app, labels.view)
        .item(&actual_size)
        .item(&zoom_in)
        .item(&zoom_out)
        .separator()
        .fullscreen_with_text(labels.fullscreen)
        .separator()
        .text(link("appearance"), labels.appearance)
        .text(link("layout"), labels.layout)
        .build()?;
    let window = SubmenuBuilder::new(app, labels.window)
        .minimize_with_text(labels.minimize)
        .maximize_with_text(labels.zoom)
        .separator()
        .item(&show);
    let window = if cfg!(target_os = "macos") {
        window.bring_all_to_front_with_text(labels.bring_all_to_front)
    } else {
        window
    }
    .build()?;
    let tools = SubmenuBuilder::new(app, labels.tools)
        .text(MENU_SEARCH, labels.search)
        .separator()
        .text(link("runtime"), labels.runtime)
        .text(link("tools"), labels.tool_defaults)
        .build()?;
    Menu::with_items(app, &[&application, &edit, &view, &window, &tools])
}

pub fn setup(
    app: &mut App,
    state_directory_override: Option<&Path>,
    synchronize_autostart: bool,
) -> Result<(), String> {
    let settings = app.state::<SettingsRepository>().snapshot();
    let state_path = match state_directory_override {
        Some(directory) => directory.join(WINDOW_STATE_FILE_NAME),
        None => app
            .path()
            .app_config_dir()
            .map_err(|error| format!("failed to resolve Tauri window state directory: {error}"))?
            .join(WINDOW_STATE_FILE_NAME),
    };
    let window_state = WindowStateRepository::open(state_path)?;
    if let Some(main) = app.get_window("main") {
        window_state.restore_window(&main, None)?;
        if settings.general.start_maximized {
            main.maximize()
                .map_err(|error| format!("failed to maximize main window: {error}"))?;
        }
    }
    app.manage(window_state);

    let tray_actions = current_tray_actions(app.handle(), settings.general.language)?;
    let tray_menu = build_tray_menu(app.handle(), settings.general.language, &tray_actions)?;
    let tray = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&tray_menu)
        .icon(load_tray_icon()?)
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip("MooTool")
        .show_menu_on_left_click(false)
        .build(app)
        .map_err(|error| format!("failed to create system tray icon: {error}"))?;
    tray.set_visible(settings.general.tray_enabled)
        .map_err(|error| format!("failed to apply system tray visibility: {error}"))?;

    sync_desktop_preferences(app.handle(), &settings)?;
    super::global_shortcut::register_screen_capture(app.handle());
    super::global_shortcut::sync_global_shortcut(app.handle(), &settings);
    if synchronize_autostart {
        sync_autostart(app.handle(), &settings)?;
    }
    if std::env::args().any(|argument| argument == AUTOSTART_ARGUMENT) {
        hide_product_windows(app.handle())?;
    }
    Ok(())
}

pub(super) fn emit_open_tool(app: &AppHandle, tool_id: &str) -> Result<(), String> {
    app.emit_to("main", OPEN_TOOL_EVENT, tool_id.to_string())
        .map_err(|error| format!("failed to open {tool_id}: {error}"))
}

pub(super) enum ZoomAction {
    Reset,
    In,
    Out,
}

impl ZoomAction {
    fn next(self, current: i8) -> i8 {
        // Keep enough space for a docked tool at the minimum window size.
        match self {
            Self::Reset => 0,
            Self::In => (current + 1).min(3),
            Self::Out => (current - 1).max(-3),
        }
    }
}

fn zoom_factor(level: i8) -> f64 {
    1.2_f64.powi(i32::from(level))
}

impl DesktopLifecycle {
    fn zoom_level(&self, label: &str) -> i8 {
        self.zoom_levels
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(label)
            .copied()
            .unwrap_or_default()
    }
}

pub(super) fn workspace_zoom(app: &AppHandle) -> f64 {
    zoom_factor(app.state::<DesktopLifecycle>().zoom_level("main"))
}

pub(super) fn change_window_zoom(window: &Window, action: ZoomAction) -> Result<(), String> {
    let label = window.label();
    if label != "main"
        && !label.starts_with("tool-detached-")
        && !super::http::response_window::is_response_window(label)
    {
        return Ok(());
    }
    let state = window.state::<DesktopLifecycle>();
    let next = action.next(state.zoom_level(label));
    // Publish the scale before the shell's resize observer sends new CSS bounds.
    state
        .zoom_levels
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(label.to_owned(), next);
    let mut result = Ok(());
    for webview in window.webviews() {
        if let Err(error) = webview.set_zoom(zoom_factor(next)) {
            result = Err(format!("failed to zoom {}: {error}", webview.label()));
        }
    }
    result
}

// The menu is application-wide, but the action belongs to the exact WKWebView
// that owns the native first responder. A docked tool and the shell can coexist
// in the same window; broadcasting selection would also hit hidden editors.
#[cfg(target_os = "macos")]
fn select_all_focused_webview(app: &AppHandle) -> Result<(), String> {
    use objc2_app_kit::NSView;
    const SCRIPT: &str = r#"(() => {
        const active = document.activeElement;
        if (!active || !document.hasFocus()) return;
        // The shared CodeEditor consumes this event using the document model.
        // Other controls keep ordinary WebKit selection, not editor selection.
        const unhandled = active.dispatchEvent(new Event('mootool:native-select-all', {cancelable: true}));
        if (unhandled) document.execCommand('selectAll');
    })()"#;
    let Some(window) = app.get_focused_window() else {
        return Ok(());
    };
    for webview in window.webviews() {
        let target = webview.clone();
        webview
            .with_webview(move |native| {
                // SAFETY: Tauri executes this callback on the owning UI thread;
                // the borrowed WKWebView is an NSView and remains alive here.
                let Some(view) = (unsafe { native.inner().cast::<NSView>().as_ref() }) else {
                    return;
                };
                let Some(window) = view.window() else {
                    return;
                };
                let Some(responder) = window.firstResponder() else {
                    return;
                };
                let Some(responder) = responder.downcast_ref::<NSView>() else {
                    return;
                };
                if responder.isDescendantOf(view) {
                    // Do not re-enter Tauri's WebView dispatcher from this
                    // callback: it may still hold the WebView window lock.
                    tauri::async_runtime::spawn(async move {
                        if let Err(error) = target.eval(SCRIPT) {
                            tracing::warn!(%error, "Could not select all in the focused WebView");
                        }
                    });
                }
            })
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn handle_menu_event(app: &AppHandle, event: MenuEvent) {
    let id = event.id().as_ref().to_string();
    let result = if let Some(category) = id.strip_prefix(SETTINGS_MENU_PREFIX) {
        super::settings::open_settings_window(app.clone(), Some(category.to_owned()))
            .map_err(|error| error.to_string())
    } else if let Some(action_id) = id.strip_prefix(TRAY_COMMAND_PREFIX) {
        let action_id = action_id.to_string();
        show_main_window(app).and_then(|_| {
            if COMMAND_ACTION_IDS.contains(&action_id.as_str()) {
                app.emit_to("main", RUN_COMMAND_ACTION_EVENT, action_id)
                    .map_err(|error| format!("failed to run tray command: {error}"))
            } else {
                Ok(())
            }
        })
    } else {
        match id.as_str() {
            #[cfg(target_os = "macos")]
            MENU_SELECT_ALL => select_all_focused_webview(app),
            MENU_SHOW => show_main_window(app),
            MENU_ACTUAL_SIZE | MENU_ZOOM_IN | MENU_ZOOM_OUT => {
                let action = match id.as_str() {
                    MENU_ZOOM_IN => ZoomAction::In,
                    MENU_ZOOM_OUT => ZoomAction::Out,
                    _ => ZoomAction::Reset,
                };
                app.get_focused_window()
                    .or_else(|| app.get_window("main"))
                    .map_or(Ok(()), |window| change_window_zoom(&window, action))
            }
            MENU_SEARCH => open_command_palette(app),
            MENU_SETTINGS => super::settings::open_settings_window(app.clone(), None)
                .map_err(|error| error.to_string()),
            MENU_COLOR => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) =
                        super::native_desktop::screen_picker::pick_screen_color_from_tray(&app)
                            .await
                    {
                        let _ = show_main_window(&app);
                        let _ = app.emit_to(
                            "main",
                            TRAY_NOTICE_EVENT,
                            serde_json::json!({ "message": error, "tone": "error" }),
                        );
                    }
                });
                Ok(())
            }
            MENU_SCREENSHOT => {
                super::native_desktop::screen_picker::capture_and_pin_from_desktop(app);
                Ok(())
            }
            MENU_TRANSLATION => {
                show_main_window(app).and_then(|_| emit_open_tool(app, "translation"))
            }
            MENU_HIDE => hide_product_windows(app),
            _ if id.starts_with(TRAY_HOST_PREFIX) => {
                match id[TRAY_HOST_PREFIX.len()..].parse::<i64>() {
                    Ok(host_id) if host_id > 0 => match switch_host_from_tray(app, host_id) {
                        Ok(()) => Ok(()),
                        Err(error) => {
                            show_host_switch_error(app, &error);
                            Err(error)
                        }
                    },
                    _ => Ok(()),
                }
            }
            MENU_QUIT => {
                app.exit(0);
                Ok(())
            }
            _ => Ok(()),
        }
    };
    if let Err(error) = result {
        eprintln!("MooTool Next Tauri menu action failed: {error}");
    }
}

pub fn handle_tray_event(app: &AppHandle, event: TrayIconEvent) {
    let should_show = matches!(
        event,
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } | TrayIconEvent::DoubleClick {
            button: MouseButton::Left,
            ..
        }
    );
    if should_show && let Err(error) = show_main_window(app) {
        eprintln!("MooTool Next Tauri tray restore failed: {error}");
    }
}

fn update_focus(windows: &mut BTreeSet<String>, label: &str, focused: bool) -> Option<bool> {
    let was_active = !windows.is_empty();
    if focused {
        windows.insert(label.to_owned());
    } else {
        windows.remove(label);
    }
    let active = !windows.is_empty();
    (active != was_active).then_some(active)
}

pub fn handle_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    let app = window.app_handle();
    if matches!(event, WindowEvent::Focused(_) | WindowEvent::Destroyed)
        && let Some(state) = app.try_state::<DesktopLifecycle>()
    {
        let changed = update_focus(
            &mut state
                .focused_windows
                .lock()
                .unwrap_or_else(|p| p.into_inner()),
            window.label(),
            matches!(event, WindowEvent::Focused(true)),
        );
        if let Some(active) = changed {
            let _ = app.emit("mootool://application-active", active);
        }
    }
    if matches!(event, WindowEvent::Destroyed)
        && let Some(state) = app.try_state::<DesktopLifecycle>()
    {
        state
            .zoom_levels
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(window.label());
    }
    if super::http::response_window::is_response_window(window.label()) {
        if matches!(event, WindowEvent::Destroyed)
            && let Some(windows) =
                app.try_state::<super::http::response_window::HttpResponseWindows>()
        {
            windows.remove(window.label());
        }
        return;
    }
    if window.label() != "main" {
        return;
    }
    if matches!(
        event,
        WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
    ) && let Some(repository) = app.try_state::<WindowStateRepository>()
        && let Err(error) = repository.remember_window(window)
    {
        eprintln!("MooTool Next Tauri window state capture failed: {error}");
    }

    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    api.prevent_close();
    if let Some(repository) = app.try_state::<WindowStateRepository>()
        && let Err(error) = repository
            .remember_window(window)
            .and_then(|_| repository.flush())
    {
        eprintln!("MooTool Next Tauri final window state save failed: {error}");
    }

    let settings = app
        .try_state::<SettingsRepository>()
        .map(|repository| repository.snapshot())
        .unwrap_or_default();
    match settings.general.close_behavior {
        CloseBehavior::Quit => app.exit(0),
        CloseBehavior::Hide => {
            if let Err(error) = hide_main_window(app, settings.general.tray_enabled) {
                eprintln!("MooTool Next Tauri could not hide the main window: {error}");
            }
        }
        CloseBehavior::Ask => request_close_confirmation(app, settings.general.tray_enabled),
    }
}

pub fn flush_window_state(app: &AppHandle) {
    if let Some(repository) = app.try_state::<WindowStateRepository>()
        && let Err(error) = repository.flush()
    {
        eprintln!("MooTool Next Tauri could not flush window state: {error}");
    }
}

fn is_workspace_tool(tool_id: &str) -> bool {
    tool_id == "home" || PRODUCT_TOOLS.iter().any(|tool| tool.as_str() == tool_id)
}

#[tauri::command]
pub fn get_active_workspace_tool(
    caller: Webview,
    repository: State<'_, WindowStateRepository>,
) -> AppResult<String> {
    require_shell(&caller)?;
    Ok(repository
        .active_tool_id()?
        .filter(|id| is_workspace_tool(id))
        .unwrap_or_else(|| "home".into()))
}

#[tauri::command]
pub fn set_active_workspace_tool(
    caller: Webview,
    repository: State<'_, WindowStateRepository>,
    tool_id: String,
) -> AppResult<()> {
    require_shell(&caller)?;
    if !is_workspace_tool(&tool_id) {
        return Err("invalid workspace tool".into());
    }
    Ok(repository.remember_active_tool(tool_id)?)
}

#[tauri::command]
pub fn resolve_close_request(
    app: AppHandle,
    lifecycle: tauri::State<'_, DesktopLifecycle>,
    decision: CloseDecision,
) -> AppResult<()> {
    lifecycle
        .close_prompt_active
        .store(false, Ordering::Release);
    match decision {
        CloseDecision::Cancel => Ok(()),
        CloseDecision::Hide => {
            let tray = app
                .state::<SettingsRepository>()
                .snapshot()
                .general
                .tray_enabled;
            Ok(hide_main_window(&app, tray)?)
        }
        CloseDecision::Quit => {
            app.exit(0);
            Ok(())
        }
    }
}

pub fn sync_autostart(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let manager = app.autolaunch();
    let enabled = manager
        .is_enabled()
        .map_err(|error| format!("failed to inspect launch-at-login state: {error}"))?;
    match (settings.general.launch_at_login, enabled) {
        (true, false) => manager
            .enable()
            .map_err(|error| format!("failed to enable launch at login: {error}")),
        (false, true) => manager
            .disable()
            .map_err(|error| format!("failed to disable launch at login: {error}")),
        _ => Ok(()),
    }
}

pub fn sync_desktop_preferences(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let menu = build_application_menu_for(app, settings)
        .map_err(|error| format!("failed to rebuild application menu: {error}"))?;
    app.set_menu(menu)
        .map_err(|error| format!("failed to apply application menu: {error}"))?;
    apply_tray_menu(app, settings)?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceShortcut {
    Search,
    Settings,
}

#[tauri::command]
pub fn open_workspace_shortcut(
    caller: Webview,
    app: AppHandle,
    shortcut: WorkspaceShortcut,
) -> AppResult<()> {
    let tool = ManagedToolId::from_webview_label(caller.label());
    if !tool.is_some_and(|tool| PRODUCT_TOOLS.contains(&tool)) {
        return Err("workspace shortcuts must come from an owned product tool".into());
    }
    match shortcut {
        WorkspaceShortcut::Search => Ok(open_command_palette(&app)?),
        WorkspaceShortcut::Settings => super::settings::open_settings_window(app, None),
    }
}

pub fn open_command_palette(app: &AppHandle) -> Result<(), String> {
    focus_main_shell(app)?;
    app.emit_to("main", OPEN_COMMAND_PALETTE_EVENT, ())
        .map_err(|error| format!("failed to open command palette: {error}"))
}

pub(super) fn focus_main_shell(app: &AppHandle) -> Result<(), String> {
    show_main_window(app)?;
    app.get_webview("main")
        .ok_or("main WebView is unavailable")?
        .set_focus()
        .map_err(|error| format!("failed to focus the main WebView: {error}"))
}

pub fn show_main_window(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    app.show()
        .map_err(|error| format!("failed to show macOS application: {error}"))?;
    if let Some(lifecycle) = app.try_state::<DesktopLifecycle>() {
        let labels = std::mem::take(
            &mut *lifecycle
                .hidden_windows
                .lock()
                .map_err(|_| "desktop lifecycle state poisoned".to_string())?,
        );
        for label in labels {
            if let Some(window) = app.get_window(&label) {
                window
                    .show()
                    .map_err(|error| format!("failed to restore window {label}: {error}"))?;
            }
        }
    }
    let main = app
        .get_window("main")
        .ok_or_else(|| "main window is unavailable".to_string())?;
    main.show()
        .and_then(|_| main.unminimize())
        .and_then(|_| main.set_focus())
        .map_err(|error| format!("failed to show main window: {error}"))
}

// Closing the workspace leaves detached tools and pinned images alone.
// Without a tray or Dock entry, keep a taskbar button for restoring the app.
fn hide_main_window<R: Runtime>(app: &AppHandle<R>, tray_enabled: bool) -> Result<(), String> {
    let main = app.get_window("main").ok_or("main window is unavailable")?;
    if tray_enabled || cfg!(target_os = "macos") {
        main.hide()
    } else {
        main.minimize()
    }
    .map_err(|error| format!("failed to hide main window: {error}"))
}

fn request_close_confirmation<R: Runtime>(app: &AppHandle<R>, can_minimize_to_tray: bool) {
    let Some(lifecycle) = app.try_state::<DesktopLifecycle>() else {
        return;
    };
    if lifecycle
        .close_prompt_active
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    if let Some(shell) = app.get_webview("main") {
        let _ = shell.set_focus();
    }
    if let Err(error) = app.emit_to(
        "main",
        CLOSE_REQUESTED_EVENT,
        CloseRequestPayload {
            can_minimize_to_tray,
        },
    ) {
        lifecycle
            .close_prompt_active
            .store(false, Ordering::Release);
        eprintln!("MooTool Next Tauri could not request close confirmation: {error}");
    }
}

fn hide_product_windows<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let lifecycle = app
        .try_state::<DesktopLifecycle>()
        .ok_or_else(|| "desktop lifecycle state is unavailable".to_string())?;
    let mut hidden = BTreeSet::new();
    for (label, window) in app.windows() {
        if window.is_visible().unwrap_or(false) {
            window
                .hide()
                .map_err(|error| format!("failed to hide window {label}: {error}"))?;
            hidden.insert(label);
        }
    }
    #[cfg(target_os = "macos")]
    app.hide()
        .map_err(|error| format!("failed to hide macOS application: {error}"))?;
    super::native_desktop::end_message_board_presentation(app);
    *lifecycle
        .hidden_windows
        .lock()
        .map_err(|_| "desktop lifecycle state poisoned".to_string())? = hidden;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn moving_between_windows_keeps_the_application_active() {
        let mut windows = std::collections::BTreeSet::new();
        assert_eq!(super::update_focus(&mut windows, "main", true), Some(true));
        assert_eq!(super::update_focus(&mut windows, "detached", true), None);
        assert_eq!(super::update_focus(&mut windows, "main", false), None);
        assert_eq!(
            super::update_focus(&mut windows, "detached", false),
            Some(false)
        );
        assert_eq!(super::update_focus(&mut windows, "detached", false), None);
    }

    use super::*;

    #[test]
    fn zoom_steps_are_bounded_and_reversible() {
        assert_eq!(ZoomAction::In.next(3), 3);
        assert_eq!(ZoomAction::Out.next(-3), -3);
        assert_eq!(zoom_factor(ZoomAction::Reset.next(-2)), 1.0);
        assert_eq!(
            zoom_factor(ZoomAction::Out.next(ZoomAction::In.next(0))),
            1.0
        );
    }

    #[test]
    fn close_prompt_is_single_flight() {
        let lifecycle = DesktopLifecycle::default();
        assert!(
            lifecycle
                .close_prompt_active
                .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
        );
        assert!(
            lifecycle
                .close_prompt_active
                .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
                .is_err()
        );
        lifecycle
            .close_prompt_active
            .store(false, Ordering::Release);
        assert!(!lifecycle.close_prompt_active.load(Ordering::Acquire));
    }

    #[test]
    fn tray_actions_keep_pinned_order_and_fall_back() {
        let pinned = normalize_tray_actions(
            vec![
                TrayQuickActionInput {
                    id: "base64-decode".into(),
                    label: "解码".into(),
                },
                TrayQuickActionInput {
                    id: "nope".into(),
                    label: "忽略".into(),
                },
                TrayQuickActionInput {
                    id: "base64-decode".into(),
                    label: "重复".into(),
                },
                TrayQuickActionInput {
                    id: "timestamp".into(),
                    label: " 时间戳 ".into(),
                },
            ],
            AppLanguage::SimplifiedChinese,
        );
        assert_eq!(
            pinned
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["base64-decode", "timestamp"]
        );
        assert_eq!(pinned[1].label, "时间戳");
        assert_eq!(matching_host_id(Some(4), &[9, 4, 2]), Some(4));
        assert_eq!(matching_host_id(Some(7), &[9, 4]), None);
        assert_eq!(matching_host_id(Some(0), &[0]), None);
        assert_eq!(
            menu_labels(AppLanguage::SimplifiedChinese)
                .tray_host_switched
                .replace("{name}", "办公室"),
            "Host 已切换：办公室"
        );
        assert_eq!(
            menu_labels(AppLanguage::English).tray_host_failed,
            "Host switch failed"
        );
        assert_eq!(
            menu_labels(AppLanguage::Japanese).tray_host_switched,
            "Host を切り替えました：{name}"
        );
        let fallback = normalize_tray_actions(Vec::new(), AppLanguage::English);
        assert_eq!(
            fallback
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["uuid", "json-format", "base64-decode"]
        );
    }

    #[test]
    fn tray_icon_preserves_high_dpi_source() {
        let icon = load_tray_icon().expect("tray icon should decode");
        assert_eq!(icon.width(), 512);
        assert_eq!(icon.height(), 512);
    }
}

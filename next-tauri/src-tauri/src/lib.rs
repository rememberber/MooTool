mod commands;
mod contracts;
mod repositories;
mod state;

fn app_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

fn install_tls_provider() {
    // The updater also enables ring. Select one provider before reqwest builds a client.
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "macos")]
    if commands::mac_update::run_helper_if_requested() {
        return;
    }
    install_tls_provider();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(
        commands::tool_webview::renderer_recovery::web_content_terminated,
    );
    #[cfg(desktop)]
    let builder = if !cfg!(target_os = "linux")
        || std::env::var_os("DBUS_SESSION_BUS_ADDRESS").is_some()
        || std::env::var_os("XDG_RUNTIME_DIR")
            .is_some_and(|directory| std::path::PathBuf::from(directory).join("bus").exists())
    {
        builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            commands::external_files::enqueue_args(
                app,
                args.into_iter().map(Into::into),
                std::path::Path::new(&cwd),
            );
            if let Err(error) = commands::desktop::show_main_window(app) {
                eprintln!("MooTool Next Tauri instance restore failed: {error}");
            }
        }))
    } else {
        builder
    };
    let app = builder
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--mootool-autostart"]),
        ))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    commands::global_shortcut::handle_global_shortcut(app, shortcut, event.state);
                })
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(commands::environment::EnvironmentSession::default())
        .manage(commands::external_files::ExternalFiles::default())
        .manage(commands::desktop::DesktopLifecycle::default())
        .manage(commands::desktop::TrayMenuState::default())
        .manage(state::ToolWebviewManager::default())
        .manage(commands::tool_webview::ToolDestinations::default())
        .manage(commands::tool_webview::ToolOperationRestores::default())
        .manage(commands::http::HttpRequestManager::default())
        .manage(commands::http::response_window::HttpResponseWindows::default())
        .manage(commands::code_runtime::CodeExecutionManager::default())
        .manage(commands::java_regex::JavaRegexManager::default())
        .manage(commands::translation::TranslationManager::default())
        .manage(commands::native_desktop::NativeDesktopManager::default())
        .manage(commands::network_tools::NetworkTaskManager::default())
        .manage(commands::pdf_files::PdfExportManager::default())
        .manage(commands::ocr::component::OcrComponent::default())
        .manage(commands::images::vectorization::ImageVectorizeJobs::default())
        .manage(commands::images::pinned_windows::PinnedImages::default())
        .manage(repositories::vault::VaultRepository::default())
        .manage(commands::quick_note_files::QuickNoteWatch::default())
        .manage(commands::vault::VaultGitManager::default())
        .manage(commands::update::ProductUpdateManager::default())
        .menu(commands::desktop::build_application_menu)
        .on_menu_event(commands::desktop::handle_menu_event)
        .on_tray_icon_event(commands::desktop::handle_tray_event)
        .on_window_event(commands::desktop::handle_window_event)
        .setup(|app| {
            use tauri::Manager;

            let native_acceptance = commands::native_acceptance::configuration_from_environment()?;
            #[cfg(target_os = "macos")]
            if native_acceptance.is_none() {
                std::thread::spawn(|| {
                    loop {
                        commands::mac_update::clean_completed_stages();
                        std::thread::sleep(std::time::Duration::from_secs(24 * 60 * 60));
                    }
                });
            }
            let logging_directory = native_acceptance
                .as_ref()
                .map(|config| config.data_root.join("logs"));
            let logging =
                commands::diagnostics::initialize_logging(app, logging_directory.as_deref())?;
            app.manage(logging);
            let settings_path = match &native_acceptance {
                Some(config) => config
                    .data_root
                    .join("config")
                    .join(repositories::settings::SETTINGS_FILE_NAME),
                None => app
                    .path()
                    .app_config_dir()
                    .map_err(|error| {
                        format!("failed to resolve Tauri settings directory: {error}")
                    })?
                    .join(repositories::settings::SETTINGS_FILE_NAME),
            };
            let repository = repositories::settings::SettingsRepository::open(settings_path)
                .map_err(|error| format!("failed to initialize settings: {error}"))?;
            let settings_snapshot = repository.snapshot();
            app.manage(repository);
            app.manage(commands::window_material::initialize(
                app.handle(),
                settings_snapshot.appearance.window_material,
            ));
            commands::vault::configure_from_settings(
                app.handle(),
                app.state::<repositories::vault::VaultRepository>().inner(),
                &settings_snapshot,
                native_acceptance
                    .as_ref()
                    .map(|config| config.data_root.as_path()),
            );
            let database_path = match &native_acceptance {
                Some(config) => config
                    .data_root
                    .join("data")
                    .join(repositories::local_data::DATABASE_FILE_NAME),
                None => commands::settings::database_file(app.handle(), &settings_snapshot)?,
            };
            let local_data = repositories::local_data::LocalDataRepository::open(database_path)
                .map_err(|error| format!("failed to initialize local data: {error}"))?;
            app.manage(local_data);
            let rename_root = match &native_acceptance {
                Some(config) => config.data_root.clone(),
                None => app.path().app_data_dir()?,
            };
            app.manage(std::sync::Mutex::new(
                commands::batch_rename::BatchRenameService::new(
                    rename_root.join("file-operations"),
                ),
            ));
            let window_state_directory = native_acceptance
                .as_ref()
                .map(|config| config.data_root.join("config"));
            #[cfg(target_os = "linux")]
            commands::tool_webview::gtk_layout::install(app.handle())?;
            commands::desktop::setup(
                app,
                window_state_directory.as_deref(),
                native_acceptance.is_none(),
            )?;
            if let Ok(cwd) = std::env::current_dir() {
                commands::external_files::enqueue_args(app.handle(), std::env::args_os(), &cwd);
            }
            commands::tool_webview::idle_cache::start(app.handle().clone());
            if let Some(config) = native_acceptance {
                app.manage(config.clone());
                commands::native_acceptance::start(app.handle().clone(), config);
            }
            Ok(())
        })
        .invoke_handler({
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                commands::runtime::get_runtime_info,
                commands::external_files::external_files_ready,
                commands::external_files::take_external_file_import,
                commands::external_files::open_product_import_file,
                commands::external_files::send_tool_text,
                commands::external_files::import_command_result,
                commands::clipboard::read_command_clipboard,
                commands::batch_rename::select_rename_files,
                commands::batch_rename::preview_batch_rename,
                commands::batch_rename::execute_batch_rename,
                commands::batch_rename::undo_batch_rename,
                commands::batch_rename::get_batch_rename_status,
                commands::batch_rename::delete_batch_rename_preset,
                commands::batch_rename::get_batch_rename_presets,
                commands::batch_rename::save_batch_rename_preset,
                commands::diagnostics::get_environment_variables,
                commands::diagnostics::read_runtime_process,
                commands::environment::read_persistent_environment,
                commands::environment::update_environment_variable,
                commands::diagnostics::get_system_snapshot,
                commands::diagnostics::report_frontend_error,
                commands::diagnostics::export_diagnostics_bundle,
                commands::update::check_for_product_update,
                commands::update::download_product_update,
                commands::update::install_downloaded_product_update,
                commands::update::install_product_update,
                commands::update::open_product_update_page,
                commands::update::cancel_product_update,
                commands::update::product_update_recovery,
                commands::update::relaunch_after_product_update,
                commands::vault::vault_active_file,
                commands::vault::get_vault_snapshot,
                commands::vault::configure_vault,
                commands::vault::disconnect_vault,
                commands::vault::search_vault_contents,
                commands::vault::read_vault_document,
                commands::vault::ensure_vault_workspace_document,
                commands::vault::save_vault_document,
                commands::vault::create_vault_directory,
                commands::vault::move_vault_entry,
                commands::vault::duplicate_vault_document,
                commands::vault::delete_vault_entry,
                commands::vault::export_vault_files,
                commands::vault::reveal_vault_root,
                commands::vault::reveal_vault_entry,
                commands::vault::pull_unopened_vaults,
                commands::vault::get_vault_git_status,
                commands::vault::get_vault_git_details,
                commands::vault::get_vault_git_diff,
                commands::vault::configure_vault_git_remote,
                commands::vault::run_vault_git,
                commands::vault::cancel_vault_git,
                commands::ai_integration::ai_integration,
                commands::ai_integration::ai_data_access,
                commands::settings::get_settings,
                commands::window_material::get_window_material_status,
                commands::web_links::open_external_page,
                commands::settings::update_settings,
                commands::settings::update_command_palette,
                commands::settings::reset_settings,
                commands::global_shortcut::get_global_shortcut_status,
                commands::global_shortcut::retry_global_shortcut,
                commands::settings::open_settings_window,
                commands::desktop::open_workspace_shortcut,
                commands::secure_credentials::get_proxy_credential_status,
                commands::secure_credentials::set_proxy_password,
                commands::secure_credentials::get_git_credential_status,
                commands::secure_credentials::set_git_token,
                commands::secure_credentials::get_deepl_credential_status,
                commands::secure_credentials::set_deepl_api_key,
                commands::desktop::resolve_close_request,
                commands::desktop::get_active_workspace_tool,
                commands::desktop::set_active_workspace_tool,
                commands::desktop::sync_tray_quick_actions,
                commands::local_data::list_quick_notes,
                commands::local_data::ensure_quick_note_workspace_document,
                commands::local_data::save_quick_note,
                commands::quick_note_files::watch_quick_note_vault,
                commands::local_data::create_quick_note,
                commands::local_data::duplicate_quick_note,
                commands::local_data::rename_quick_note_entry,
                commands::local_data::move_quick_note_entry,
                commands::local_data::delete_quick_note,
                commands::local_data::export_quick_note_files,
                commands::local_data::reveal_quick_note_entry,
                commands::local_data::open_quick_note_vault,
                commands::web_links::open_quick_note_link,
                commands::quick_note_git::quick_note_git_status,
                commands::quick_note_git::quick_note_git_history,
                commands::quick_note_git::quick_note_git_diff,
                commands::quick_note_git::quick_note_git_action,
                commands::local_data::list_quick_note_folders,
                commands::local_data::save_quick_note_folder,
                commands::local_data::rename_quick_note_folder,
                commands::local_data::delete_quick_note_folder,
                commands::local_data::list_tool_favorites,
                commands::local_data::save_tool_favorite,
                commands::local_data::delete_tool_favorite,
                commands::local_data::import_quick_note_attachment,
                commands::local_data::import_quick_note_attachment_data,
                commands::local_data::read_quick_note_attachment_file,
                commands::local_data::list_func_history,
                commands::local_data::save_func_history,
                commands::local_data::delete_func_history,
                commands::local_data::clear_func_history,
                commands::local_data::list_favorite_folders,
                commands::local_data::create_favorite_folder,
                commands::local_data::rename_favorite_folder,
                commands::local_data::delete_favorite_folder,
                commands::local_data::list_named_favorites,
                commands::local_data::save_named_favorite,
                commands::local_data::delete_named_favorite,
                commands::local_data::move_named_favorite,
                commands::local_data::get_local_data_workspace,
                commands::local_data::get_tool_draft,
                commands::local_data::save_tool_draft,
                commands::local_data::list_board_messages,
                commands::local_data::save_board_message,
                commands::local_data::delete_board_message,
                commands::local_data::list_host_profiles,
                commands::local_data::save_host_profile,
                commands::local_data::delete_host_profile,
                commands::local_data::list_translation_words,
                commands::local_data::save_translation_word,
                commands::local_data::delete_translation_word,
                commands::local_data::list_translation_history,
                commands::local_data::delete_translation_history,
                commands::local_data::clear_translation_history,
                commands::local_data::read_system_hosts,
                commands::local_data::write_system_hosts,
                commands::local_data::resolve_host,
                commands::network_tools::list_network_interfaces,
                commands::network_tools::read_network_interface_report,
                commands::network_tools::resolve_network_host,
                commands::network_tools::scan_tcp_ports,
                commands::network_tools::scan_ipv4_range,
                commands::network_tools::cancel_network_task,
                commands::network_tools::query_network_whois,
                commands::network_tools::list_network_connections,
                commands::network_tools::flush_network_dns_cache,
                commands::network_tools::ping_network_host,
                commands::network_tools::ping_ipv4_prefix,
                commands::http::execute_http_request,
                commands::http::cancel_http_request,
                commands::http::list_saved_http_requests,
                commands::http::save_http_request,
                commands::http::delete_saved_http_request,
                commands::http::list_http_request_history,
                commands::http::delete_http_request_history,
                commands::http::clear_http_request_history,
                commands::http::response_window::open_http_response_window,
                commands::http::response_window::get_http_response_snapshot,
                commands::user_files::pick_text_file,
                commands::user_files::export_text_file,
                commands::user_files::export_binary_data_url,
                commands::user_files::digest_user_file,
                commands::pdf_files::choose_pdf_sources,
                commands::pdf_files::open_pdf_source,
                commands::pdf_files::read_pdf_source,
                commands::pdf_files::close_pdf_source,
                commands::pdf_files::begin_pdf_export,
                commands::pdf_files::write_pdf_export_chunk,
                commands::pdf_files::finish_pdf_export,
                commands::pdf_files::cancel_pdf_export,
                commands::pdf_files::act_on_pdf_output,
                commands::code_runtime::detect_code_runtimes,
                commands::code_runtime::run_code,
                commands::code_runtime::cancel_code_run,
                commands::java_regex::match_java_regex,
                commands::java_regex::cancel_java_regex,
                commands::translation::translate_text,
                commands::translation::cancel_translation,
                commands::images::list_image_assets,
                commands::images::save_image_asset,
                commands::images::import_image_files,
                commands::images::select_and_import_images,
                commands::images::read_image_asset,
                commands::images::open_image_asset,
                commands::images::pinned_windows::pin_image_assets,
                commands::images::pinned_windows::get_pinned_image,
                commands::images::pinned_windows::pinned_image_ready,
                commands::images::pinned_windows::close_pinned_image,
                commands::images::pinned_windows::drag_pinned_image,
                commands::images::pinned_windows::zoom_pinned_image,
                commands::images::export_image_assets,
                commands::images::vectorization::vectorize_image_assets,
                commands::images::vectorization::cancel_image_vectorization,
                commands::images::rename_image_asset,
                commands::images::delete_image_assets,
                commands::ocr::image_text_recognition_status,
                commands::ocr::component::download_image_ocr_component,
                commands::ocr::component::read_image_ocr_model,
                commands::ocr::component::restart_for_image_ocr_component,
                commands::ocr::recognize_image_text,
                commands::ocr::cancel_image_text_recognition,
                commands::native_desktop::capture_display_images,
                commands::native_desktop::sample_screen_color,
                commands::native_desktop::screen_picker::pick_screen_color,
                commands::native_desktop::screen_picker::get_screen_picker_frame,
                commands::native_desktop::screen_picker::screen_picker_ready,
                commands::native_desktop::screen_picker::finish_screen_picker,
                commands::native_desktop::screen_picker::take_pending_screen_color,
                commands::native_desktop::screen_picker::confirm_screen_region,
                commands::native_desktop::screen_picker::capture_screen_region,
                commands::native_desktop::screen_picker::capture_and_pin_screen,
                commands::global_shortcut::get_screen_capture_shortcut,
                commands::native_desktop::get_display_sleep_status,
                commands::native_desktop::set_display_sleep_prevention,
                commands::history::record_operation_history,
                commands::history::list_operation_history,
                commands::history::delete_operation_history,
                commands::history::clear_operation_history,
                commands::backup::export_product_backup,
                commands::backup::preview_product_backup,
                commands::backup::import_product_backup,
                commands::backup::get_backup_info,
                commands::backup::open_backup_location,
                commands::product_import::get_default_java_import_directory,
                commands::product_import::get_electron_import_locations,
                commands::product_import::preview_product_import,
                commands::product_import::run_product_import,
                commands::tool_webview::get_tool_webview_snapshot,
                commands::tool_webview::get_detached_tool_webviews,
                commands::tool_webview::open_detached_tool_webview,
                commands::tool_webview::focus_detached_tool_webview,
                commands::tool_webview::open_tool_webview,
                commands::tool_webview::update_tool_webview_bounds,
                commands::tool_webview::set_tool_webview_visible,
                commands::tool_webview::detach_tool_webview,
                commands::tool_webview::dock_tool_webview,
                commands::tool_webview::toggle_own_tool_webview,
                commands::tool_webview::set_own_tool_window_title,
                commands::tool_webview::close_own_tool_webview,
                commands::tool_webview::dismiss_escape_window,
                commands::tool_webview::stress_tool_webview_reparent,
                commands::tool_webview::close_tool_webview,
                commands::tool_webview::report_tool_webview_session,
                commands::http::workspace::delete_http_profile,
                commands::http::workspace::list_http_profiles,
                commands::http::workspace::save_http_profile,
                commands::http::workspace::set_http_profile_secret,
                commands::tool_webview::idle_cache::register_tool_cache_guard,
                commands::tool_webview::idle_cache::protect_tool_cache,
                commands::tool_webview::idle_cache::acknowledge_tool_cache,
                commands::tool_webview::renderer_recovery::retry_tool_renderer,
                commands::tool_webview::queue_tool_destination,
                commands::tool_webview::take_tool_destination,
                commands::tool_webview::queue_tool_operation_restore,
                commands::tool_webview::take_tool_operation_restore
            ];
            move |invoke| {
                commands::tool_webview::idle_cache::protect_unknown_command(&invoke);
                handler(invoke)
            }
        })
        .build(app_context())
        .expect("failed to build MooTool Next Tauri");
    app.run(|app, event| match event {
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            if let Err(error) = commands::desktop::show_main_window(app) {
                eprintln!("MooTool Next Tauri dock restore failed: {error}");
            }
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Opened { urls } => {
            commands::external_files::enqueue(
                app,
                urls.into_iter().filter_map(|url| url.to_file_path().ok()),
            );
        }
        tauri::RunEvent::Exit => {
            use tauri::Manager;
            app.state::<commands::code_runtime::CodeExecutionManager>()
                .shutdown();
        }
        tauri::RunEvent::ExitRequested { .. } => commands::desktop::flush_window_state(app),
        _ => {}
    });
}

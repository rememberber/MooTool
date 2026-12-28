mod app;
mod core;
mod services;
mod store;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(all(target_os = "macos", feature = "native-benchmark"))]
    if std::env::args_os()
        .nth(1)
        .is_some_and(|a| a == "--isolated-native-benchmark")
    {
        return app::run_native_benchmark();
    }
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() == 1 && args[0] == services::pdf_worker::ARG {
        if services::pdf_worker::worker_main().is_err() {
            std::process::exit(3)
        }
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    if args.len() == 1 && args[0] == services::update_runtime::HELPER_ARG {
        if services::update_runtime::helper_main().is_err() {
            std::process::exit(4);
        }
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    if args
        .first()
        .is_some_and(|a| a == services::update_runtime::TRIAL_ARG)
    {
        if args.len() != 3 || services::update_runtime::trial_allowed().is_err() {
            std::process::exit(4);
        }
        let stage = std::path::PathBuf::from(&args[1]);
        let Some(token) = args[2].to_str() else {
            std::process::exit(4);
        };
        if app::run_trial(stage, token.to_owned()).is_err() {
            std::process::exit(4);
        }
        return Ok(());
    }
    app::run()
}

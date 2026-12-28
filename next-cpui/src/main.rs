mod app;
mod core;
mod services;
mod store;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() == 1 && args[0] == services::pdf_worker::ARG {
        if services::pdf_worker::worker_main().is_err() {
            std::process::exit(3)
        }
        return Ok(());
    }
    app::run()
}

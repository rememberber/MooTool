mod app;
mod core;
mod services;
mod store;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    app::run()
}

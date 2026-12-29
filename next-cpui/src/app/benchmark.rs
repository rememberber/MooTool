//! Local acceptance only. Compiled solely with the explicit benchmark feature;
//! the candidate must be launched with an existing, isolated synthetic root.
use super::*;
use std::{fs, io};

struct NativeBench {
    app: Moo,
    profile: PathBuf,
    begun: Instant,
    step: u8,
    home_ms: u128,
    note_begun: Instant,
    large: bool,
}
impl App for NativeBench {
    fn ui(&mut self, ui: &mut Ui<'_>) {
        let painted = ui
            .frame_times()
            .last()
            .is_some_and(|f| f.paint > Duration::ZERO);
        match self.step {
            0 => {
                ui.profile_frames(true);
                self.step = 1;
            }
            1 if painted => {
                self.home_ms = self.begun.elapsed().as_millis();
                if self.large {
                    self.app.go(Tool::Note);
                    self.note_begun = Instant::now();
                    self.step = 2;
                } else {
                    self.step = 3;
                    self.report(ui, None);
                }
            }
            2 if painted => {
                self.step = 3;
                let note_ms = self.note_begun.elapsed().as_millis();
                self.report(ui, Some(note_ms));
            }
            _ => {}
        }
        self.app.ui(ui);
        if self.step < 3 {
            ui.request_repaint();
        }
    }
}
impl NativeBench {
    fn report(&self, ui: &mut Ui<'_>, note_ms: Option<u128>) {
        let bytes = self.app.note.len();
        let frame = ui
            .frame_times()
            .last()
            .map(|f| f.total.as_secs_f64() * 1000.0);
        let value = serde_json::json!({
            "pid": std::process::id(),
            "home_paint_ms_from_main": self.home_ms,
            "note_paint_ms": note_ms,
            "note_bytes": bytes,
            "note_lines": self.app.note.lines().count(),
            "last_frame_ms": frame,
            "data_intact": self.app.note == self.app.saved_note,
            "version": VERSION
        });
        let tmp = self.profile.join("bench-result.tmp");
        let dest = self.profile.join("bench-result.json");
        let result = fs::write(&tmp, value.to_string()).and_then(|_| fs::rename(tmp, dest));
        if result.is_err() {
            ui.quit();
        }
        ui.profile_frames(false);
    }
}

pub fn run_native_benchmark() -> Result<(), Box<dyn std::error::Error>> {
    let begun = Instant::now();
    let supplied = std::env::var_os("MOOTOOL_CPUI_DATA_DIR")
        .ok_or_else(|| io::Error::other("benchmark requires private fixture"))?;
    let profile = fs::canonicalize(supplied)?;
    let parent = profile
        .parent()
        .ok_or_else(|| io::Error::other("invalid fixture"))?;
    let base = parent
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    // On macOS our local controlled fixtures explicitly live in /private/tmp.
    // Hosted Windows/Linux use only the platform's canonical temporary root.
    let temporary = if cfg!(target_os = "macos") {
        fs::canonicalize("/tmp")?
    } else {
        fs::canonicalize(std::env::temp_dir())?
    };
    if parent.parent() != Some(temporary.as_path())
        || !base.starts_with("mootool-cpui-native-perf.")
        || fs::read(parent.join("fixture-marker"))? != b"synthetic CPUI benchmark only"
        || !profile.is_dir()
        || profile
            .file_name()
            .and_then(|n| n.to_str())
            .is_none_or(|n| !n.starts_with("profile-"))
    {
        return Err("benchmark refuses non-fixture profile".into());
    }
    let store = Store::open(profile.clone())?;
    let mut settings = store.load_settings()?;
    settings.auto_check_updates = false;
    settings.silent_download_updates = false;
    settings.remember_tool = false;
    settings.language = Language::English;
    settings.mode = Mode::Dark;
    store.save_settings(&settings)?;
    let mut app = Moo::new(store, false);
    if !app.load_error.is_empty() || app.settings_readonly || app.note_readonly {
        return Err("invalid synthetic workbench".into());
    }
    let large = std::env::args_os().any(|a| a == "--large-note");
    if large && (app.note.lines().count() != 20_000 || app.note.len() > 2 * 1024 * 1024) {
        return Err("unexpected synthetic note size".into());
    }
    app.tool = Tool::Home;
    let (light, dark) = themes(&app.settings);
    cpui::run(
        Options::new("MooTool CPUI · isolated benchmark")
            .size(1120, 740)
            .min_size(820, 580)
            .focused(false)
            .themes(light, dark)
            .appearance(appearance(app.settings.mode)),
        NativeBench {
            app,
            profile,
            begun,
            step: 0,
            home_ms: 0,
            note_begun: begun,
            large,
        },
    )?;
    Ok(())
}

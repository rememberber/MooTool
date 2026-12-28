use super::*;
use crate::services::{
    files, images, pdf, pdf_worker, rename,
    task::{Cancel, Progress, Task},
};
use std::sync::Arc;

enum ResultJob {
    Preview(files::Preview),
    Image(images::ResultImage),
    Qr(String),
    Palette(Vec<[u8; 3]>),
    Pdf(Arc<Vec<PreparedPdf>>),
    PdfExport(String),
    Organized(Arc<pdf::PdfResult>),
    Plan(rename::Plan),
    Applied(rename::Applied),
    Recovered(rename::Applied),
    Undo(rename::Applied, Result<(), String>),
    Exported,
}
struct PreparedPdf {
    name: String,
    result: Result<pdf::PdfResult, String>,
}
fn prepare_pdf_batch(
    paths: Vec<PathBuf>,
    request: pdf_worker::Request,
    cancel: Cancel,
    progress: Progress,
) -> Result<Arc<Vec<PreparedPdf>>, String> {
    if paths.is_empty() || paths.len() > 20 {
        return Err("Choose 1–20 PDFs".into());
    }
    let mut prepared = vec![];
    let mut total = 0usize;
    let count = paths.len();
    for (index, path) in paths.iter().enumerate() {
        cancel.check()?;
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let mut result =
            pdf_worker::compress_selected(path, request, cancel.clone(), Progress::default());
        if let Ok(v) = &result {
            if total + v.data.len() > 128 * 1024 * 1024 {
                result =
                    Err("Batch preview exceeds 128 MiB result budget; use smaller batches".into());
            } else {
                total += v.data.len();
            }
        }
        cancel.check()?;
        prepared.push(PreparedPdf { name, result });
        progress.set((index + 1) * 100 / count);
    }
    Ok(Arc::new(prepared))
}
fn export_pdf_batch(
    root: &std::path::Path,
    prepared: &[PreparedPdf],
    cancel: Cancel,
    progress: Progress,
) -> String {
    let mut messages = vec![];
    let mut saved = 0;
    for (index, item) in prepared.iter().enumerate() {
        if cancel.check().is_err() {
            messages.push("Cancelled; completed outputs remain saved.".to_string());
            break;
        }
        if let Ok(result) = &item.result
            && result.data.len() < result.original_size
        {
            let stem = std::path::Path::new(&item.name)
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy();
            let cleaned: String = stem
                .chars()
                .take(40)
                .map(|c| {
                    if c.is_alphanumeric() || matches!(c, '-' | '_') {
                        c
                    } else {
                        '_'
                    }
                })
                .collect();
            let name = format!("MooTool-{:02}-{}-compressed.pdf", index + 1, cleaned);
            match files::export_new(&root.join(&name), &result.data) {
                Ok(()) => {
                    saved += 1;
                    messages.push(format!("Saved: {name}"))
                }
                Err(error) => messages.push(format!("Not saved: {name} · {error}")),
            }
        }
        progress.set((index + 1) * 100 / prepared.len().max(1));
    }
    format!(
        "{saved} new PDF files saved.
{}",
        messages.join(
            "
"
        )
    )
}
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
enum FileSection {
    #[default]
    Summary,
    Images,
    Compress,
    Organize,
    Rename,
}
const FILE_SECTIONS: [FileSection; 5] = [
    FileSection::Summary,
    FileSection::Images,
    FileSection::Compress,
    FileSection::Organize,
    FileSection::Rename,
];
impl FileSection {
    fn label(self, l: Language) -> &'static str {
        match self {
            Self::Summary => tr(l, "文件摘要", "Summary", "ファイル"),
            Self::Images => tr(l, "图片 / QR", "Images / QR", "画像 / QR"),
            Self::Compress => tr(l, "PDF 压缩", "PDF compress", "PDF 圧縮"),
            Self::Organize => tr(l, "PDF 整理", "PDF organize", "PDF 整理"),
            Self::Rename => tr(l, "重命名", "Rename", "名前変更"),
        }
    }
}
macro_rules! clicked {
    ($owner:expr,$key:expr,$button:expr) => {{
        let response = $button.response();
        #[cfg(test)]
        $owner.test_rects.insert($key, response.rect());
        response.clicked()
    }};
}
pub(super) struct FileUi {
    section: FileSection,
    summary_export_pending: Option<Vec<u8>>,
    #[cfg(test)]
    test_rects: std::collections::BTreeMap<&'static str, cpui::Rect>,
    file: Option<PathBuf>,
    result: Option<files::Preview>,
    image_source: Option<PathBuf>,
    image_result: Option<images::ResultImage>,
    image_export_pending: Option<(Vec<u8>, &'static str)>,
    image_format: images::OutputFormat,
    image_max_side: String,
    image_quality: String,
    image_white_matte: bool,
    image_preview: Option<cpui::Bitmap>,
    watermark_source: Option<PathBuf>,
    watermark_opacity: String,
    watermark_size: String,
    watermark_corner: images::Corner,
    qr_result: String,
    palette: Vec<[u8; 3]>,
    pdf_paths: Vec<PathBuf>,
    organize_sources: Vec<(PathBuf, String)>,
    organize_result: Option<Arc<pdf::PdfResult>>,
    organize_export_pending: Option<Arc<pdf::PdfResult>>,
    pdf_mode: String,
    pdf_target: String,
    pdf_custom_quality: String,
    pdf_custom_dpi: String,
    pdf_prepared: Option<Arc<Vec<PreparedPdf>>>,
    pdf_export_pending: Option<Arc<Vec<PreparedPdf>>>,
    selections: Vec<PathBuf>,
    names: String,
    prefix: String,
    suffix: String,
    plan: Option<rename::Plan>,
    applied: Option<rename::Applied>,
    task: Option<Task<ResultJob>>,
    status: String,
}
impl FileUi {
    pub(super) fn new() -> Self {
        Self {
            section: FileSection::Summary,
            summary_export_pending: None,
            #[cfg(test)]
            test_rects: std::collections::BTreeMap::new(),
            file: None,
            result: None,
            image_source: None,
            image_result: None,
            image_export_pending: None,
            image_format: images::OutputFormat::Png,
            image_max_side: "4096".into(),
            image_quality: "85".into(),
            image_white_matte: false,
            image_preview: None,
            watermark_source: None,
            watermark_opacity: "60".into(),
            watermark_size: "20".into(),
            watermark_corner: images::Corner::BottomRight,
            qr_result: String::new(),
            palette: vec![],
            pdf_paths: vec![],
            organize_sources: vec![],
            organize_result: None,
            organize_export_pending: None,
            pdf_mode: "standard".into(),
            pdf_target: "5".into(),
            pdf_custom_quality: "85".into(),
            pdf_custom_dpi: "180".into(),
            pdf_prepared: None,
            pdf_export_pending: None,
            selections: vec![],
            names: String::new(),
            prefix: String::new(),
            suffix: String::new(),
            plan: None,
            applied: None,
            task: None,
            status: String::new(),
        }
    }
    #[cfg(target_os = "macos")]
    pub(super) fn update_busy(&self) -> bool {
        self.task.is_some()
    }
    pub(super) fn cancel_if_active(&self) -> bool {
        if let Some(task) = &self.task {
            task.cancel();
            true
        } else {
            false
        }
    }
    pub(super) fn poll(&mut self, ui: &mut Ui<'_>) {
        if let Some(result) = self.task.as_ref().and_then(Task::poll) {
            self.task = None;
            match result {
                Ok(ResultJob::Preview(v)) => {
                    self.result = Some(v);
                    self.status.clear();
                }
                Ok(ResultJob::Image(v)) => {
                    self.image_preview =
                        cpui::Bitmap::from_rgba(v.preview.0, v.preview.1, v.preview.2.clone());
                    self.image_result = Some(v);
                    self.status.clear();
                }
                Ok(ResultJob::Qr(v)) => {
                    self.qr_result = v;
                    self.status.clear();
                }
                Ok(ResultJob::Palette(v)) => {
                    self.palette = v;
                    self.status.clear();
                }
                Ok(ResultJob::Pdf(v)) => {
                    self.pdf_prepared = Some(v);
                    self.status.clear();
                }
                Ok(ResultJob::Organized(result)) => {
                    self.organize_result = Some(result);
                    self.status.clear();
                }
                Ok(ResultJob::PdfExport(message)) => {
                    self.status = message;
                }
                Ok(ResultJob::Plan(p)) => {
                    self.plan = Some(p);
                    self.status.clear();
                }
                Ok(ResultJob::Applied(a)) => {
                    self.status = format!("{} · {}", a.plan.review(), a.journal.display());
                    self.applied = Some(a);
                }
                Ok(ResultJob::Recovered(a)) => {
                    self.status = format!("Recovery/undo review: {}", a.plan.review());
                    self.applied = Some(a);
                }
                Ok(ResultJob::Undo(a, res)) => match res {
                    Ok(()) => self.status = "Original filenames restored.".into(),
                    Err(e) => {
                        self.status = e;
                        self.applied = Some(a);
                    }
                },
                Ok(ResultJob::Exported) => self.status = "New file exported.".into(),
                Err(e) => self.status = e,
            }
        }
        if self.task.is_some() {
            ui.request_repaint_after(Duration::from_millis(75));
        }
    }
    pub(super) fn show(&mut self, ui: &mut Ui<'_>, l: Language, data_dir: &std::path::Path) {
        let busy = self.task.is_some();
        ui.title(tr(
            l,
            "文件工作台",
            "File workbench",
            "ファイルワークベンチ",
        ));
        ui.text(tr(
            l,
            "只处理所选的本地文件。输出不覆盖，批量重命名前先审阅。",
            "Selected local files only. No overwrite; review batch renames before applying.",
            "ローカルで選択済みファイルのみ。上書きなし、名前変更前に確認。",
        ))
        .muted();
        if let Some(task) = &self.task {
            ui.row().gap(8).children(|ui| {
                ui.text(format!("{}%", task.progress()));
                if ui
                    .button(tr(l, "取消", "Cancel", "キャンセル"))
                    .outline()
                    .clicked()
                {
                    task.cancel();
                }
            });
        }
        // Five discrete tasks instead of one overlong scrolling form. At
        // smaller widths the native selector keeps every section accessible.
        ui.row().gap(6).w_fill().children(|ui| {
            if ui.available_width() >= 660.0 {
                for (index, section) in FILE_SECTIONS.into_iter().enumerate() {
                    let button = ui.button(section.label(l)).small().disabled(busy);
                    let button = if section == self.section {
                        button.primary()
                    } else {
                        button.outline()
                    };
                    #[cfg(test)]
                    let tag = [
                        "tab-summary",
                        "tab-images",
                        "tab-compress",
                        "tab-organize",
                        "tab-rename",
                    ][index];
                    #[cfg(not(test))]
                    let _ = index;
                    if clicked!(self, tag, button) {
                        self.section = section;
                        self.status.clear();
                    }
                }
            } else {
                let choices = FILE_SECTIONS.map(|section| (section, section.label(l)));
                let mut selected = self.section;
                if ui.select(&mut selected, &choices).changed() && !busy {
                    self.section = selected;
                    self.status.clear();
                }
            }
        });
        ui.separator();
        if !self.status.is_empty() {
            ui.text(&self.status).muted();
        }
        // Section-specific IDs retain independent widgets across switching.
        ui.key(self.section as u8, |ui| match self.section {
            FileSection::Summary => self.show_summary(ui, l, busy),
            FileSection::Images => self.show_images(ui, l, busy),
            FileSection::Compress => self.show_pdf(ui, l, busy),
            FileSection::Organize => self.show_pdf_organize(ui, l, busy),
            FileSection::Rename => self.show_rename(ui, l, busy, data_dir),
        });
    }
    pub(super) fn set_preview_section(&mut self, name: &str) {
        self.section = match name {
            "images" => FileSection::Images,
            "compress" => FileSection::Compress,
            "organize" => FileSection::Organize,
            "rename" => FileSection::Rename,
            _ => FileSection::Summary,
        };
    }
    fn show_summary(&mut self, ui: &mut Ui<'_>, l: Language, busy: bool) {
        ui.heading(tr(
            l,
            "文件预览与 SHA-256",
            "File preview & SHA-256",
            "ファイルプレビュー・SHA-256",
        ));
        ui.row().gap(8).children(|ui| {
            if clicked!(
                self,
                "summary-choose",
                ui.button(tr(l, "选择文件", "Choose file", "ファイルを選択"))
                    .outline()
                    .disabled(busy)
            ) {
                ui.show_file_dialog("cpui-file-inspect", cpui::FileDialog::open_file());
            }
            if clicked!(
                self,
                "summary-run",
                ui.button(tr(l, "检查", "Inspect", "検査"))
                    .primary()
                    .disabled(busy || self.file.is_none())
            ) && let Some(path) = self.file.clone()
            {
                self.result = None;
                self.task = Some(Task::spawn(move |c, p| {
                    files::inspect(&path, c, p).map(ResultJob::Preview)
                }));
            }
        });
        if !busy && let Some([path]) = ui.file_dialog_result("cpui-file-inspect") {
            self.file = Some(path.clone());
            self.result = None;
        }
        if let Some(path) = &self.file {
            ui.text(path.display()).muted();
        }
        if let Some(v) = &mut self.result {
            ui.text(format!(
                "{} · {} bytes · {}",
                v.name,
                v.bytes,
                if v.binary { "Hex" } else { "UTF-8" }
            ));
            ui.text(&v.sha256).mono();
            if v.truncated {
                ui.text(tr(
                    l,
                    "预览已截断，摘要覆盖完整文件",
                    "Preview truncated; digest covers entire file",
                    "プレビューを省略。ハッシュは全文。",
                ))
                .muted();
            }
            ui.textarea(&mut v.content)
                .read_only()
                .mono()
                .w_fill()
                .h(160);
            if clicked!(
                self,
                "summary-save",
                ui.button(tr(
                    l,
                    "导出摘要（新文件）",
                    "Export summary (new file)",
                    "摘要を新規ファイルへ",
                ))
                .outline()
                .disabled(busy)
            ) {
                self.summary_export_pending = Some(
                    format!("{}\n{} bytes\nSHA-256: {}\n", v.name, v.bytes, v.sha256).into_bytes(),
                );
                ui.show_file_dialog(
                    "cpui-file-summary",
                    cpui::FileDialog::save_file().file_name("MooTool-file-summary.txt"),
                );
            }
        }
        if !busy
            && let Some([path]) = ui.file_dialog_result("cpui-file-summary")
            && let Some(data) = self.summary_export_pending.take()
        {
            let path = path.clone();
            self.task = Some(Task::spawn(move |c, _| {
                c.check()?;
                files::export_new(&path, &data)?;
                Ok(ResultJob::Exported)
            }));
        }
    }
    fn show_rename(
        &mut self,
        ui: &mut Ui<'_>,
        l: Language,
        busy: bool,
        data_dir: &std::path::Path,
    ) {
        ui.heading(tr(l, "批量重命名", "Batch rename", "一括名前変更"));
        ui.row().gap(8).children(|ui| {
            if clicked!(
                self,
                "rename-choose",
                ui.button(tr(
                    l,
                    "选择同目录文件",
                    "Select files in one folder",
                    "同じフォルダのファイルを選択",
                ))
                .outline()
                .disabled(busy)
            ) {
                ui.show_file_dialog("cpui-rename-select", cpui::FileDialog::open_files());
            }
            ui.text(format!("{}", self.selections.len())).muted();
        });
        if !busy && let Some(paths) = ui.file_dialog_result("cpui-rename-select") {
            self.selections = paths.to_vec();
            self.names = self
                .selections
                .iter()
                .map(|p| p.file_name().unwrap_or_default().to_string_lossy())
                .collect::<Vec<_>>()
                .join("\n");
            self.plan = None;
        }
        if !self.selections.is_empty() {
            ui.row().gap(8).children(|ui| {
                ui.text_input(&mut self.prefix)
                    .placeholder(tr(l, "前缀", "Prefix", "接頭辞"))
                    .w_fill();
                ui.text_input(&mut self.suffix)
                    .placeholder(tr(l, "后缀", "Suffix", "接尾辞"))
                    .w_fill();
                if ui
                    .button(tr(l, "生成目标名称", "Generate names", "名前を生成"))
                    .outline()
                    .disabled(busy)
                    .clicked()
                {
                    self.names = self
                        .selections
                        .iter()
                        .map(|p| {
                            let stem = p.file_stem().unwrap_or_default().to_string_lossy();
                            let ext = p
                                .extension()
                                .map(|e| format!(".{}", e.to_string_lossy()))
                                .unwrap_or_default();
                            format!("{}{}{}{}", self.prefix, stem, self.suffix, ext)
                        })
                        .collect::<Vec<_>>()
                        .join("\n");
                    self.plan = None;
                }
            });
            ui.text(tr(
                l,
                "目标名称（一行对应一个已选文件，顺序固定）",
                "Target names (one per selected file, original order)",
                "対象名（選択した順に1行ずつ）",
            ))
            .muted();
            let before = self.names.clone();
            ui.textarea(&mut self.names)
                .mono()
                .w_fill()
                .h(120)
                .max_length(60000);
            if self.names != before {
                self.plan = None;
            }
            if clicked!(
                self,
                "rename-review",
                ui.button(tr(
                    l,
                    "审阅重命名计划",
                    "Review rename plan",
                    "名前変更を確認",
                ))
                .primary()
                .disabled(busy)
            ) {
                self.plan = None;
                let paths = self.selections.clone();
                let names = self.names.lines().map(str::to_owned).collect::<Vec<_>>();
                self.task = Some(Task::spawn(move |c, _| {
                    c.check()?;
                    rename::Plan::prepare(&paths, &names).map(ResultJob::Plan)
                }));
            }
        }
        if let Some(plan) = &self.plan {
            ui.text(plan.review()).mono();
            if clicked!(
                self,
                "rename-execute",
                ui.button(tr(
                    l,
                    "确认执行（保留撤销日志）",
                    "Confirm execute (recovery journal retained)",
                    "実行を確定（復元ログを保持）",
                ))
                .primary()
                .disabled(busy || self.applied.is_some())
            ) && let Some(plan) = self.plan.take()
            {
                let root = data_dir.to_path_buf();
                self.task = Some(Task::spawn(move |c, p| {
                    plan.execute(&root, c, p).map(ResultJob::Applied)
                }));
            }
        }
        if let Some(applied) = &self.applied {
            ui.text(applied.plan.review()).mono();
            ui.text(applied.journal.display()).muted();
            if clicked!(
                self,
                "rename-undo",
                ui.button(tr(
                    l,
                    "确认撤销/恢复原名",
                    "Confirm undo / restore filenames",
                    "元の名前へ復元を確定",
                ))
                .outline()
                .disabled(busy)
            ) && let Some(a) = self.applied.take()
            {
                self.task = Some(Task::spawn(move |_, _| {
                    let result = a.undo();
                    Ok(ResultJob::Undo(a, result))
                }));
            }
        } else if ui
            .button(tr(
                l,
                "读取本产品恢复日志",
                "Review recovery journal",
                "復元ログを確認",
            ))
            .outline()
            .disabled(busy)
            .clicked()
        {
            ui.show_file_dialog(
                "cpui-rename-recovery",
                cpui::FileDialog::open_file().filter("CPUI recovery", &["json"]),
            );
        }
        if !busy && let Some([path]) = ui.file_dialog_result("cpui-rename-recovery") {
            let path = path.clone();
            let root = data_dir.to_path_buf();
            self.task = Some(Task::spawn(move |c, _| {
                c.check()?;
                let root =
                    std::fs::canonicalize(root).map_err(|_| "App recovery folder unavailable")?;
                let actual = files::selected_path(&path)?;
                if actual.parent() != Some(root.as_path()) {
                    return Err(
                        "Only recovery journals in this product's data folder may be opened."
                            .into(),
                    );
                }
                rename::Plan::recover(&actual).map(ResultJob::Recovered)
            }));
        }
    }
    fn show_pdf(&mut self, ui: &mut Ui<'_>, l: Language, busy: bool) {
        ui.heading(tr(
            l,
            "PDF 本地压缩",
            "Local PDF compression",
            "ローカル PDF 圧縮",
        ));
        ui.text(tr(l,"只处理已选文件。保留文字、矢量与未支持的图片；目标体积不保证达成。只有能验证实际图片放置时才降低 DPI，其他原样保持像素。","Selected local PDFs only. Preserves text, vectors and unsupported image streams; target is not guaranteed. DPI reduction only when every placement is verified; otherwise original pixel dimensions remain.","選択した PDF のみ。文字・ベクター・非対応画像を保持。目標サイズは保証されません。配置を確認できる場合のみ DPI を下げます。")).muted();
        ui.row().gap(8).children(|ui| {
            if clicked!(
                self,
                "pdf-choose",
                ui.button(tr(
                    l,
                    "选择 PDF（最多 20 份）",
                    "Choose PDFs (up to 20)",
                    "PDF を選択（最大20）",
                ))
                .outline()
                .disabled(busy)
            ) {
                ui.show_file_dialog(
                    "cpui-pdf-sources",
                    cpui::FileDialog::open_files().filter("PDF", &["pdf"]),
                );
            }
            ui.text(format!(
                "{} {}",
                self.pdf_paths.len(),
                tr(l, "份", "selected", "件選択")
            ))
            .muted();
        });
        if !busy
            && let Some(paths) = ui.file_dialog_result("cpui-pdf-sources")
            && !paths.is_empty()
        {
            if paths.len() > 20 {
                self.status = "Choose at most 20 PDFs".into();
            } else {
                self.pdf_paths = paths.to_vec();
                self.pdf_prepared = None;
            }
        }
        for path in &self.pdf_paths {
            ui.text(path.file_name().unwrap_or_default().to_string_lossy())
                .muted();
        }
        let choices = [
            (
                "light".to_string(),
                tr(l, "轻度", "Light", "軽度").to_string(),
            ),
            (
                "standard".to_string(),
                tr(l, "标准", "Standard", "標準").to_string(),
            ),
            (
                "strong".to_string(),
                tr(l, "高强度", "Strong", "強").to_string(),
            ),
            (
                "custom".to_string(),
                tr(
                    l,
                    "自定义 JPEG 质量",
                    "Custom JPEG quality",
                    "JPEG 品質指定",
                )
                .to_string(),
            ),
            (
                "target".to_string(),
                tr(l, "指定目标大小", "Target size", "目標サイズ").to_string(),
            ),
        ];
        ui.row().gap(8).children(|ui| {
            let mut mode = self.pdf_mode.clone();
            if ui.select(&mut mode, &choices).changed() && !busy {
                self.pdf_mode = mode;
            }
        });
        if self.pdf_mode == "target" || self.pdf_mode == "custom" {
            ui.row().gap(8).children(|ui| {
                if self.pdf_mode == "target" {
                    ui.text("MB").muted();
                    ui.text_input(&mut self.pdf_target).w(80).max_length(8);
                }
                if self.pdf_mode == "custom" {
                    ui.text("1–100").muted();
                    ui.text_input(&mut self.pdf_custom_quality)
                        .w(70)
                        .max_length(3);
                    ui.text("DPI 72–600").muted();
                    ui.text_input(&mut self.pdf_custom_dpi).w(70).max_length(3);
                }
            });
        }
        if clicked!(
            self,
            "pdf-run",
            ui.button(tr(
                l,
                "准备压缩预览",
                "Prepare compression",
                "圧縮プレビュー",
            ))
            .primary()
            .disabled(busy || self.pdf_paths.is_empty())
        ) {
            let request = match self.pdf_mode.as_str() {
                "target" => self
                    .pdf_target
                    .trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|v| v.is_finite() && *v > 0.0 && *v <= 52.0)
                    .map(|mb| pdf_worker::Request {
                        quality: 85,
                        dpi: None,
                        target: Some((mb * 1_000_000.0).floor().max(1.0) as usize),
                    }),
                "custom" => self
                    .pdf_custom_quality
                    .trim()
                    .parse::<u8>()
                    .ok()
                    .filter(|v| (1..=100).contains(v))
                    .and_then(|quality| {
                        self.pdf_custom_dpi
                            .trim()
                            .parse::<u16>()
                            .ok()
                            .filter(|dpi| (72..=600).contains(dpi))
                            .map(|dpi| pdf_worker::Request {
                                quality,
                                dpi: Some(dpi),
                                target: None,
                            })
                    }),
                mode => Some(pdf_worker::Request {
                    quality: match mode {
                        "light" => 95,
                        "strong" => 45,
                        _ => 80,
                    },
                    dpi: Some(match mode {
                        "light" => 300,
                        "strong" => 100,
                        _ => 180,
                    }),
                    target: None,
                }),
            };
            if let Some(request) = request {
                self.pdf_prepared = None;
                let paths = self.pdf_paths.clone();
                self.task = Some(Task::spawn(move |c, p| {
                    prepare_pdf_batch(paths, request, c, p).map(ResultJob::Pdf)
                }));
            } else {
                self.status = tr(
                    l,
                    "目标大小或质量无效",
                    "Invalid target or quality",
                    "目標サイズまたは品質が無効",
                )
                .into();
            }
        }
        if let Some(prepared) = &self.pdf_prepared {
            ui.text(tr(
                l,
                "已生成结果（参数修改不会改变此结果，需重新生成）",
                "Prepared results (re-prepare after changing settings)",
                "生成済み結果（設定変更後は再生成）",
            ))
            .muted();
            for item in prepared.iter() {
                ui.text(&item.name);
                match &item.result {
                    Ok(result) => {
                        let before = result.original_size;
                        let after = result.data.len();
                        ui.text(format!("{} p · {:.2} MB → {:.2} MB · {}% · JPEG {} · {} image(s) · {} round(s)",
                            result.pages,before as f64/1e6,after as f64/1e6,(before-after)*100/before.max(1),
                            result.quality.map_or_else(||"—".to_string(),|q|q.to_string()),result.optimized_images,result.attempts)).mono();
                        if let Some(dpi) = result.dpi {
                            ui.text(format!("{} DPI · {} resized", dpi, result.resized_images))
                                .muted();
                        } else {
                            ui.text(tr(
                                l,
                                "原像素尺寸（无安全降采样或无需降采样）",
                                "Original pixels (no safe or necessary resampling)",
                                "元ピクセル数を保持",
                            ))
                            .muted();
                        }
                        if let Some(target) = result.target {
                            ui.text(format!(
                                "{:.2} MB · {}",
                                target as f64 / 1e6,
                                if result.reached_target() {
                                    tr(l, "达到目标", "Target met", "目標達成")
                                } else {
                                    tr(
                                        l,
                                        "未达到目标（最小有效结果）",
                                        "Target not met (smallest valid result)",
                                        "目標未達（最小の有効結果）",
                                    )
                                }
                            ))
                            .muted();
                        }
                        if after == before {
                            ui.text(tr(
                                l,
                                "未减小，保留原件",
                                "No reduction; original retained",
                                "減少なし、原本を保持",
                            ))
                            .muted();
                        }
                    }
                    Err(error) => {
                        ui.text(error).muted();
                    }
                }
            }
            let any = prepared.iter().any(|x| {
                x.result
                    .as_ref()
                    .is_ok_and(|r| r.data.len() < r.original_size)
            });
            if clicked!(
                self,
                "pdf-save",
                ui.button(tr(
                    l,
                    "另存已减小的 PDF 到文件夹",
                    "Save reduced PDFs to folder",
                    "縮小済み PDF をフォルダに保存",
                ))
                .outline()
                .disabled(busy || !any)
            ) {
                self.pdf_export_pending = Some(prepared.clone());
                ui.show_file_dialog("cpui-pdf-output-folder", cpui::FileDialog::open_folder());
            }
        }
        if !busy && let Some(paths) = ui.file_dialog_result("cpui-pdf-output-folder") {
            let frozen = self.pdf_export_pending.take();
            if let (Some(path), Some(prepared)) = (paths.first(), frozen) {
                let root = path.clone();
                self.task = Some(Task::spawn(move |c, p| {
                    Ok(ResultJob::PdfExport(export_pdf_batch(
                        &root, &prepared, c, p,
                    )))
                }));
            }
        }
    }
    fn show_pdf_organize(&mut self, ui: &mut Ui<'_>, l: Language, busy: bool) {
        ui.heading(tr(
            l,
            "PDF 拆分、合并与整理",
            "PDF split, merge & reorder",
            "PDF 分割・結合・並べ替え",
        ));
        ui.text(tr(l,
            "按列表顺序合并；单文件选择页码可拆分。页码留空代表全部，支持 3,1-2 或 5-3。不保留文档级元数据；书签、表单、注释、附件、签名等复杂文档将拒绝处理，不会覆盖原件。",
            "Merge in listed order; choose pages from one file to extract. Blank means all; e.g. 3,1-2 or 5-3. Document metadata is not transferred; bookmarks, forms, annotations, attachments, signatures and other complex PDFs are rejected. Originals are never overwritten.",
            "一覧順に結合。単一ファイルのページ抽出も可能。空欄は全ページ、例 3,1-2・5-3。文書メタデータは引き継ぎません。しおり・フォーム・注釈・添付・署名等の複雑な PDF は拒否し、原本は上書きしません。")).muted();
        if clicked!(
            self,
            "organize-choose",
            ui.button(tr(
                l,
                "选择整理源文件",
                "Choose source PDFs",
                "整理する PDF を選ぶ",
            ))
            .outline()
            .disabled(busy)
        ) {
            ui.show_file_dialog(
                "cpui-organize-source",
                cpui::FileDialog::open_files().filter("PDF", &["pdf"]),
            );
        }
        if !busy
            && let Some(paths) = ui.file_dialog_result("cpui-organize-source")
            && !paths.is_empty()
        {
            if paths.len() > 20 {
                self.status = "Choose at most 20 PDFs".into();
            } else {
                self.organize_sources = paths.iter().map(|p| (p.clone(), String::new())).collect();
                self.organize_result = None;
            }
        }
        let count = self.organize_sources.len();
        let mut change = None;
        for (i, (path, ranges)) in self.organize_sources.iter_mut().enumerate() {
            ui.key(("organize", i), |ui| {
                ui.text(format!(
                    "{} · {}",
                    i + 1,
                    path.file_name().unwrap_or_default().to_string_lossy()
                ));
                ui.row().gap(6).children(|ui| {
                    ui.text(tr(l, "页码", "Pages", "ページ")).muted();
                    ui.text_input(ranges).w(160).max_length(120);
                    if ui.button("↑").outline().disabled(busy || i == 0).clicked() {
                        change = Some((i, i - 1));
                    }
                    if ui
                        .button("↓")
                        .outline()
                        .disabled(busy || i + 1 == count)
                        .clicked()
                    {
                        change = Some((i, i + 1));
                    }
                });
            });
        }
        if let Some((a, b)) = change {
            self.organize_sources.swap(a, b);
            self.organize_result = None;
        }
        if clicked!(
            self,
            "organize-run",
            ui.button(tr(
                l,
                "准备整理结果",
                "Prepare organized PDF",
                "整理結果を生成",
            ))
            .primary()
            .disabled(busy || count == 0)
        ) {
            let sources = self.organize_sources.clone();
            self.organize_result = None;
            self.task = Some(Task::spawn(move |c, p| {
                pdf_worker::organize_selected(&sources, c, p)
                    .map(|r| ResultJob::Organized(Arc::new(r)))
            }));
        }
        if let Some(result) = &self.organize_result {
            ui.text(tr(
                l,
                "已生成（修改页码后需重新生成）",
                "Prepared (re-prepare after range edits)",
                "生成済み（ページ指定変更後は再生成）",
            ))
            .muted();
            ui.text(format!(
                "{} p · {:.2} MB → {:.2} MB",
                result.pages,
                result.original_size as f64 / 1e6,
                result.data.len() as f64 / 1e6
            ))
            .mono();
            if clicked!(
                self,
                "organize-save",
                ui.button(tr(
                    l,
                    "另存整理后的 PDF",
                    "Save organized PDF",
                    "整理済み PDF を保存",
                ))
                .outline()
                .disabled(busy)
            ) {
                self.organize_export_pending = Some(result.clone());
                ui.show_file_dialog(
                    "cpui-organize-output",
                    cpui::FileDialog::save_file().file_name("MooTool-organized.pdf"),
                );
            }
        }
        if !busy && let Some(paths) = ui.file_dialog_result("cpui-organize-output") {
            let frozen = self.organize_export_pending.take();
            if let (Some(path), Some(result)) = (paths.first(), frozen) {
                if !path
                    .extension()
                    .and_then(|x| x.to_str())
                    .is_some_and(|x| x.eq_ignore_ascii_case("pdf"))
                {
                    self.status = "PDF output requires a .pdf extension".into();
                } else {
                    let path = path.clone();
                    self.task = Some(Task::spawn(move |c, _| {
                        c.check()?;
                        files::export_new(&path, &result.data)?;
                        Ok(ResultJob::Exported)
                    }));
                }
            }
        }
    }
    fn show_images(&mut self, ui: &mut Ui<'_>, l: Language, busy: bool) {
        ui.heading(tr(
            l,
            "图片转换与压缩",
            "Image conversion & compression",
            "画像変換と圧縮",
        ));
        ui.text(tr(l,
            "本地静态图片；调整尺寸、JPEG质量，重新编码会移除部分原始元数据。不覆盖原件。",
            "Local still images; resize and set JPEG quality. Re-encoding removes some original metadata. No source overwrite.",
            "ローカル静止画のみ。サイズ・JPEG 品質調整。再エンコードで一部メタデータが除去されます。上書きなし。")).muted();
        let mut prepare_clicked = false;
        ui.row().gap(8).children(|ui| {
            if clicked!(
                self,
                "image-choose",
                ui.button(tr(l, "选择图片", "Choose image", "画像を選択"))
                    .outline()
                    .disabled(busy)
            ) {
                ui.show_file_dialog(
                    "cpui-image-source",
                    cpui::FileDialog::open_file().filter(
                        "PNG / JPEG / WebP / BMP",
                        &["png", "jpeg", "jpg", "webp", "bmp"],
                    ),
                );
            }
            prepare_clicked = clicked!(
                self,
                "image-run",
                ui.button(tr(
                    l,
                    "生成转换预览",
                    "Prepare conversion",
                    "変換プレビュー"
                ))
                .primary()
                .disabled(busy || self.image_source.is_none())
            );
        });
        if let Some(path) = &self.image_source {
            ui.text(path.file_name().unwrap_or_default().to_string_lossy())
                .muted();
        }
        if !busy && let Some([path]) = ui.file_dialog_result("cpui-image-source") {
            self.image_source = Some(path.clone());
            self.image_result = None;
            self.image_preview = None;
            self.qr_result.clear();
            self.palette.clear();
        }
        let choices = [
            (images::OutputFormat::Png, "PNG".to_string()),
            (images::OutputFormat::Jpeg, "JPEG".to_string()),
            (images::OutputFormat::WebP, "WebP (lossless)".to_string()),
            (images::OutputFormat::Bmp, "BMP".to_string()),
        ];
        ui.row().gap(8).children(|ui| {
            ui.text(tr(l, "格式", "Format", "形式")).muted();
            let mut format = self.image_format;
            if ui.select(&mut format, &choices).changed() && !busy {
                self.image_format = format;
                self.image_result = None;
            }
        });
        ui.row().gap(8).children(|ui| {
            ui.text(tr(l, "最长边 px", "Max side px", "長辺 px"))
                .muted();
            ui.text_input(&mut self.image_max_side).max_length(4).w(80);
            ui.text(tr(l, "JPEG质量", "JPEG quality", "JPEG 品質"))
                .muted();
            ui.text_input(&mut self.image_quality).max_length(3).w(70);
        });
        ui.checkbox(
            &mut self.image_white_matte,
            tr(
                l,
                "仅JPEG/BMP输出：允许用白底合成透明区域",
                "For JPEG/BMP only: explicitly allow white matte for alpha",
                "JPEG/BMP のみ：透明部分の白背景合成を許可",
            ),
        );
        ui.row().gap(8).children(|ui| {
            if ui
                .button(tr(
                    l,
                    "选择图片水印",
                    "Choose image watermark",
                    "画像透かしを選択",
                ))
                .outline()
                .disabled(busy)
                .clicked()
            {
                ui.show_file_dialog(
                    "cpui-image-watermark",
                    cpui::FileDialog::open_file().filter(
                        "PNG / JPEG / WebP / BMP",
                        &["png", "jpg", "jpeg", "webp", "bmp"],
                    ),
                );
            }
            if let Some(path) = &self.watermark_source {
                ui.text(path.file_name().unwrap_or_default().to_string_lossy())
                    .muted();
                if ui
                    .button(tr(l, "清除", "Clear", "解除"))
                    .outline()
                    .disabled(busy)
                    .clicked()
                {
                    self.watermark_source = None;
                    self.image_result = None;
                    self.image_preview = None;
                }
            }
        });
        if !busy && let Some([path]) = ui.file_dialog_result("cpui-image-watermark") {
            self.watermark_source = Some(path.clone());
            self.image_result = None;
            self.image_preview = None;
        }
        if self.watermark_source.is_some() {
            ui.row().gap(8).children(|ui| {
                ui.text(tr(l, "比例 %", "Size %", "サイズ %")).muted();
                ui.text_input(&mut self.watermark_size).max_length(3).w(70);
                ui.text(tr(l, "不透明度 %", "Opacity %", "不透明度 %"))
                    .muted();
                ui.text_input(&mut self.watermark_opacity)
                    .max_length(3)
                    .w(70);
            });
            ui.row().gap(8).children(|ui| {
                let choices = [
                    (images::Corner::TopLeft, tr(l, "左上", "Top left", "左上")),
                    (images::Corner::TopRight, tr(l, "右上", "Top right", "右上")),
                    (
                        images::Corner::BottomLeft,
                        tr(l, "左下", "Bottom left", "左下"),
                    ),
                    (
                        images::Corner::BottomRight,
                        tr(l, "右下", "Bottom right", "右下"),
                    ),
                    (images::Corner::Center, tr(l, "居中", "Center", "中央")),
                ];
                ui.select(&mut self.watermark_corner, &choices);
            });
        }
        ui.text(tr(
            l,
            "生成后请检查实际输出，再选择另存。参数修改后须重新生成。",
            "Inspect the prepared output before saving. Re-prepare after changing settings.",
            "変換プレビューを確認して保存。設定変更後は再生成。",
        ))
        .muted();
        if prepare_clicked && let Some(path) = self.image_source.clone() {
            let side = self.image_max_side.trim().parse::<u32>();
            let quality = self.image_quality.trim().parse::<u8>();
            match (side, quality) {
                (Ok(max_side), Ok(jpeg_quality)) => {
                    let options = images::Options {
                        format: self.image_format,
                        max_side,
                        jpeg_quality,
                        white_matte: self.image_white_matte,
                    };
                    let watermark = match self.watermark_source.clone() {
                        Some(path) => match (
                            self.watermark_size.trim().parse::<u8>(),
                            self.watermark_opacity.trim().parse::<u8>(),
                        ) {
                            (Ok(size_percent), Ok(opacity_percent)) => Some(images::Watermark {
                                path,
                                size_percent,
                                opacity_percent,
                                corner: self.watermark_corner,
                            }),
                            _ => {
                                self.status = tr(
                                    l,
                                    "请输入有效水印比例和不透明度",
                                    "Enter valid watermark size and opacity",
                                    "有効な透かしサイズと不透明度を入力",
                                )
                                .into();
                                return;
                            }
                        },
                        None => None,
                    };
                    self.image_result = None;
                    self.image_preview = None;
                    self.task = Some(Task::spawn(move |c, p| {
                        match watermark {
                            Some(mark) => {
                                images::transform_with_watermark(&path, options, Some(mark), c, p)
                            }
                            None => images::transform(&path, options, c, p),
                        }
                        .map(ResultJob::Image)
                    }));
                }
                _ => {
                    self.status = tr(
                        l,
                        "请输入有效整数",
                        "Enter valid whole numbers",
                        "有効な整数を入力",
                    )
                    .into()
                }
            }
        }
        if let Some(result) = &self.image_result {
            if let Some(bitmap) = &self.image_preview {
                ui.image(bitmap)
                    .w(result.preview.0.min(480) as f32)
                    .h(result.preview.1.min(320) as f32);
            }
            if result.watermark_applied {
                ui.text(tr(
                    l,
                    "已合成图片水印",
                    "Image watermark applied",
                    "透かしを合成済み",
                ))
                .muted();
            }
            ui.text(format!(
                "{} × {} → {} × {} · {} B → {} B ({})",
                result.source_dimensions.0,
                result.source_dimensions.1,
                result.output_dimensions.0,
                result.output_dimensions.1,
                result.source_bytes,
                result.bytes.len(),
                result.extension.to_uppercase()
            ))
            .mono();
            if result.bytes.len() as u64 >= result.source_bytes {
                ui.text(tr(
                    l,
                    "输出并未减小体积",
                    "The output is not smaller",
                    "出力サイズは減少していません",
                ))
                .muted();
            }
            if clicked!(
                self,
                "image-save",
                ui.button(tr(
                    l,
                    "另存已生成结果",
                    "Save prepared output",
                    "変換結果を保存",
                ))
                .outline()
                .disabled(busy)
            ) {
                self.image_export_pending = Some((result.bytes.clone(), result.extension));
                ui.show_file_dialog(
                    "cpui-image-output",
                    cpui::FileDialog::save_file()
                        .file_name(format!("MooTool-image.{}", result.extension)),
                );
            }
        }
        if !busy
            && let Some(paths) = ui.file_dialog_result("cpui-image-output")
            && let Some((bytes, extension)) = self.image_export_pending.take()
            && let Some(path) = paths.first()
        {
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            if ext == extension || (extension == "jpg" && ext == "jpeg") {
                let path = path.clone();
                self.task = Some(Task::spawn(move |c, _| {
                    c.check()?;
                    files::export_new(&path, &bytes)?;
                    Ok(ResultJob::Exported)
                }));
            } else {
                self.status = tr(
                    l,
                    "文件扩展名必须与生成格式相符",
                    "Filename extension must match the prepared format",
                    "拡張子は生成形式と一致する必要があります",
                )
                .into();
            }
        }
        ui.separator();
        ui.heading(tr(
            l,
            "二维码识别与取色",
            "QR recognition & color palette",
            "QR 読み取り・カラーパレット",
        ));
        ui.text(tr(l,"从已选择的本地图片读取内容，不打开链接。大图将缩小扫描，可先裁剪二维码。","Read selected local image; never open decoded links. Large images are downsampled; crop around a small QR if needed.","選択したローカル画像を読み取り、リンクは開きません。大画像は縮小されます。")).muted();
        ui.row().gap(8).children(|ui| {
            if ui
                .button(tr(l, "识别二维码", "Scan QR", "QR 読取"))
                .primary()
                .disabled(busy || self.image_source.is_none())
                .clicked()
                && let Some(path) = self.image_source.clone()
            {
                self.qr_result.clear();
                self.task = Some(Task::spawn(move |c, p| {
                    images::scan_qr(&path, c, p).map(ResultJob::Qr)
                }));
            }
            if ui
                .button(tr(l, "提取代表色", "Extract palette", "代表色を抽出"))
                .outline()
                .disabled(busy || self.image_source.is_none())
                .clicked()
                && let Some(path) = self.image_source.clone()
            {
                self.palette.clear();
                self.task = Some(Task::spawn(move |c, p| {
                    images::palette(&path, c, p).map(ResultJob::Palette)
                }));
            }
        });
        if !self.qr_result.is_empty() {
            ui.textarea(&mut self.qr_result)
                .read_only()
                .mono()
                .w_fill()
                .h(130);
        }
        for rgb in &self.palette {
            let hex = (u32::from(rgb[0]) << 16) | (u32::from(rgb[1]) << 8) | u32::from(rgb[2]);
            ui.row().gap(10).children(|ui| {
                ui.column()
                    .w(26)
                    .h(26)
                    .bg(Color::hex(hex))
                    .rounded(5)
                    .children(|_| {});
                ui.text(format!(
                    "#{hex:06X}   RGB({}, {}, {})",
                    rgb[0], rgb[1], rgb[2]
                ))
                .mono();
            });
        }
    }
}

#[cfg(test)]
mod acceptance {
    use super::*;
    use cpui::{App, Context, FrameOutput, Offscreen, Theme};
    use std::{
        fs,
        path::{Path, PathBuf},
        thread,
        time::{Duration, Instant},
    };
    struct Page {
        files: FileUi,
        language: Language,
        data: PathBuf,
    }
    impl App for Page {
        fn ui(&mut self, ui: &mut Ui<'_>) {
            self.files.poll(ui);
            ui.scroll()
                .fill()
                .p(12)
                .gap(8)
                .children(|ui| self.files.show(ui, self.language, &self.data));
        }
    }
    struct Driver {
        page: Page,
        ctx: Context,
        target: Offscreen,
    }
    impl Driver {
        fn new(data: &Path) -> Self {
            let mut driver = Self {
                page: Page {
                    files: FileUi::new(),
                    language: Language::English,
                    data: data.to_owned(),
                },
                ctx: Context::new(Theme::dark()),
                target: Offscreen::new(1000.0, 1000.0, 1.0).unwrap(),
            };
            driver.frame();
            driver.frame();
            driver
        }
        fn frame(&mut self) -> FrameOutput {
            self.ctx.frame(&mut self.target, &mut self.page)
        }
        fn click(&mut self, tag: &str) -> FrameOutput {
            self.frame();
            self.frame();
            let rect = *self
                .page
                .files
                .test_rects
                .get(tag)
                .unwrap_or_else(|| panic!("button not displayed: {tag}"));
            assert!(
                rect.w > 0.0
                    && rect.h > 0.0
                    && rect.x >= 0.0
                    && rect.y >= 0.0
                    && rect.x + rect.w <= 1000.0
                    && rect.y + rect.h <= 1000.0,
                "clipped {tag}: {rect:?}"
            );
            self.ctx.input.pointer = Some((rect.x + rect.w / 2.0, rect.y + rect.h / 2.0));
            self.ctx.input.pressed = true;
            self.ctx.input.down = true;
            let press = self.frame();
            self.ctx.input.released = true;
            self.ctx.input.down = false;
            let release = self.frame();
            if release.file_dialog.is_some() {
                release
            } else {
                press
            }
        }
        fn choose(&mut self, tag: &str, paths: Vec<PathBuf>) {
            let (id, _) = self
                .click(tag)
                .file_dialog
                .expect("native file-dialog request");
            self.ctx.input.file_dialog = Some((id, paths));
            self.frame();
            self.frame();
        }
        fn finish(&mut self) {
            let deadline = Instant::now() + Duration::from_secs(10);
            while self.page.files.task.is_some() {
                assert!(Instant::now() < deadline, "task timed out");
                thread::sleep(Duration::from_millis(8));
                self.frame();
            }
            self.frame();
            self.frame();
        }
    }
    #[test]
    fn offscreen_host_clicks_picker_preview_export_and_rename_undo() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let originals = root.path().join("originals");
        fs::create_dir(&data).unwrap();
        fs::create_dir(&originals).unwrap();
        let a = originals.join("alpha.txt");
        let b = originals.join("beta.txt");
        fs::write(&a, b"alpha sample").unwrap();
        fs::write(&b, b"beta sample").unwrap();
        let mut d = Driver::new(&data);
        d.choose("summary-choose", vec![a.clone()]);
        d.click("summary-run");
        d.finish();
        assert_eq!(
            d.page.files.result.as_ref().unwrap().content,
            "alpha sample"
        );
        let summary = root.path().join("summary.txt");
        d.choose("summary-save", vec![summary.clone()]);
        d.finish();
        assert!(fs::read_to_string(&summary).unwrap().contains("SHA-256:"));
        assert_eq!(fs::read(&a).unwrap(), b"alpha sample");
        d.click("tab-images");
        d.frame();
        assert_eq!(d.page.files.section, FileSection::Images);
        let pic = originals.join("image.png");
        image::RgbaImage::from_pixel(40, 30, image::Rgba([50, 90, 150, 255]))
            .save(&pic)
            .unwrap();
        d.choose("image-choose", vec![pic.clone()]);
        d.click("image-run");
        d.finish();
        assert_eq!(
            d.page
                .files
                .image_result
                .as_ref()
                .unwrap()
                .output_dimensions,
            (40, 30)
        );
        let image = root.path().join("output.png");
        d.choose("image-save", vec![image.clone()]);
        d.finish();
        assert_eq!(
            image::open(&image).unwrap().to_rgba8().get_pixel(0, 0).0,
            [50, 90, 150, 255]
        );
        d.click("tab-rename");
        d.frame();
        assert_eq!(d.page.files.section, FileSection::Rename);
        d.choose("rename-choose", vec![a.clone(), b.clone()]);
        // This is the exact destination text entered in the native textarea.
        // The host clicks all review, apply and undo controls below.
        d.page.files.names = "beta.txt\nalpha.txt".into();
        d.click("rename-review");
        d.finish();
        assert!(d.page.files.plan.is_some());
        d.click("rename-execute");
        d.finish();
        assert_eq!(fs::read(&a).unwrap(), b"beta sample");
        assert_eq!(fs::read(&b).unwrap(), b"alpha sample");
        d.click("rename-undo");
        d.finish();
        assert_eq!(fs::read(&a).unwrap(), b"alpha sample");
        assert_eq!(fs::read(&b).unwrap(), b"beta sample");
        // Test the actual host's file selection UI for the isolated PDF paths.
        let pdf_path = originals.join("synthetic.pdf");
        let source = pdf::tests::fixture();
        fs::write(&pdf_path, &source).unwrap();
        d.click("tab-compress");
        d.frame();
        d.choose("pdf-choose", vec![pdf_path.clone()]);
        assert_eq!(d.page.files.pdf_paths, vec![pdf_path.clone()]);
        d.click("tab-organize");
        d.frame();
        d.choose("organize-choose", vec![pdf_path.clone()]);
        assert_eq!(
            d.page.files.organize_sources,
            vec![(pdf_path, String::new())]
        );
        // A production helper binary is verified separately by the integration
        // target, not by pretending the unit test executable is that helper.
    }
    #[test]
    fn every_section_three_languages_two_themes_two_widths() {
        let root = tempfile::tempdir().unwrap();
        let mut count = 0;
        let captures = std::env::var_os("MOOTOOL_CPUI_CAPTURE_DIR").map(PathBuf::from);
        for (l, label) in [
            (Language::Chinese, "zh"),
            (Language::English, "en"),
            (Language::Japanese, "ja"),
        ] {
            for mode in ["light", "dark"] {
                for width in [820.0, 1120.0] {
                    for section in FILE_SECTIONS {
                        let data = root.path().join(format!("case-{count}"));
                        let store = Store::open(data).unwrap();
                        let mut app = Moo::new(store, false);
                        app.tool = Tool::Files;
                        app.settings.language = l;
                        app.settings.mode = if mode == "dark" {
                            Mode::Dark
                        } else {
                            Mode::Light
                        };
                        app.files.section = section;
                        let (light, dark) = themes(&app.settings);
                        let mut context = Context::new(if mode == "dark" { dark } else { light });
                        let mut target = Offscreen::new(width, 580.0, 1.0).unwrap();
                        context.frame(&mut target, &mut app);
                        context.frame(&mut target, &mut app);
                        let snapshot = target.snapshot();
                        assert_eq!((snapshot.width, snapshot.height), (width as u32, 580));
                        assert!(snapshot.pixels.iter().any(|&p| p != snapshot.pixels[0]));
                        let tag = match section {
                            FileSection::Summary => "summary-choose",
                            FileSection::Images => "image-choose",
                            FileSection::Compress => "pdf-choose",
                            FileSection::Organize => "organize-choose",
                            FileSection::Rename => "rename-choose",
                        };
                        let r = app.files.test_rects[tag];
                        assert!(
                            r.w > 0.0
                                && r.h > 0.0
                                && r.x >= 0.0
                                && r.y >= 0.0
                                && r.x + r.w <= width
                                && r.y + r.h <= 580.0,
                            "{label} {mode} {width} {section:?} {r:?}"
                        );
                        if let Some(dir) = &captures {
                            fs::create_dir_all(dir).unwrap();
                            let pixels = snapshot
                                .pixels
                                .iter()
                                .flat_map(|p| {
                                    [(p >> 16) as u8, (p >> 8) as u8, *p as u8, (p >> 24) as u8]
                                })
                                .collect::<Vec<_>>();
                            image::save_buffer(
                                dir.join(format!(
                                    "{label}-{mode}-{}-{section:?}.png",
                                    width as u32
                                )),
                                &pixels,
                                snapshot.width,
                                snapshot.height,
                                image::ColorType::Rgba8,
                            )
                            .unwrap();
                        }
                        count += 1;
                    }
                }
            }
        }
        assert_eq!(count, 60);
    }
}

use super::*;
use crate::services::{files, git, images, ocr, protobuf, runtime, screenshot, system};
use std::sync::Arc;

enum ResultJob {
    Proto(String),
    Summary(String),
    Ocr(String),
    Git(String),
    RuntimePlan(runtime::Plan),
    RuntimeOutput(String),
    Screenshot(images::ResultImage),
    ScreenshotSaved,
}

macro_rules! hit {
    ($owner:expr,$key:expr,$button:expr) => {{
        let response = $button.response();
        #[cfg(test)]
        $owner.test_rects.insert($key, response.rect());
        response.clicked()
    }};
}
#[derive(Default)]
pub(super) struct SystemUi {
    #[cfg(test)]
    test_rects: std::collections::BTreeMap<&'static str, cpui::Rect>,
    #[cfg(test)]
    test_ocr_available: bool,

    proto_input: String,
    proto_base64: bool,
    proto_result: String,
    proto_origin: String,
    summary: String,
    ocr_result: String,
    ocr_name: String,
    ocr_language: ocr::RecognitionLanguage,
    ocr_complete: bool,
    git_name: String,
    git_result: String,
    runtime_path: Option<PathBuf>,
    runtime_args: String,
    runtime_plan: Option<runtime::Plan>,
    runtime_output: String,
    screenshot_result: Option<Arc<images::ResultImage>>,
    screenshot_preview: Option<cpui::Bitmap>,
    screenshot_pending: Option<Arc<images::ResultImage>>,
    screenshot_saved: bool,
    screenshot_discard: bool,
    error: String,
    task: Option<Task<ResultJob>>,
    owner: Option<Tool>,
}
impl SystemUi {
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
    pub(super) fn cancel_on_leave(&mut self, next: Tool) {
        if self.owner.is_some_and(|owner| owner != next)
            && matches!(
                self.owner,
                Some(Tool::Runtime | Tool::Ocr | Tool::Screenshot)
            )
        {
            self.cancel_if_active();
        }
        if next != Tool::Screenshot {
            self.screenshot_discard = true;
            self.screenshot_result = None;
            self.screenshot_preview = None;
            self.screenshot_pending = None;
            self.screenshot_saved = false;
        }
    }
    pub(super) fn poll(&mut self, ui: &mut Ui<'_>) {
        if let Some(r) = self.task.as_ref().and_then(Task::poll) {
            self.task = None;
            match r {
                Ok(ResultJob::Proto(s)) => {
                    self.proto_result = s;
                    self.error.clear();
                }
                Ok(ResultJob::Summary(s)) => {
                    self.summary = s;
                    self.error.clear();
                }
                Ok(ResultJob::Ocr(s)) => {
                    self.ocr_result = s;
                    self.ocr_complete = true;
                    self.error.clear();
                }
                Ok(ResultJob::Git(s)) => {
                    self.git_result = s;
                    self.error.clear();
                }
                Ok(ResultJob::RuntimePlan(p)) => {
                    self.runtime_plan = Some(p);
                    self.error.clear();
                }
                Ok(ResultJob::RuntimeOutput(s)) => {
                    self.runtime_output = s;
                    self.error.clear();
                }
                Ok(ResultJob::Screenshot(v)) => {
                    if self.screenshot_discard {
                        return;
                    }
                    self.screenshot_preview =
                        cpui::Bitmap::from_rgba(v.preview.0, v.preview.1, v.preview.2.clone());
                    self.screenshot_result = Some(Arc::new(v));
                    self.screenshot_saved = false;
                    self.error.clear();
                }
                Ok(ResultJob::ScreenshotSaved) => {
                    self.screenshot_saved = true;
                    self.error.clear();
                }
                Err(e) => self.error = e,
            }
        }
        if self.task.is_some() {
            ui.request_repaint_after(Duration::from_millis(75));
        }
    }
    fn start_proto(&mut self, path: Option<PathBuf>) {
        let text = self.proto_input.clone();
        let encoding = if self.proto_base64 {
            protobuf::Encoding::Base64
        } else {
            protobuf::Encoding::Hex
        };
        self.proto_result.clear();
        self.error.clear();
        self.owner = Some(Tool::Protobuf);
        self.proto_origin = path
            .as_ref()
            .and_then(|p| p.file_name())
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|| format!("{encoding:?} · {} characters", text.chars().count()));
        self.task = Some(Task::spawn(move |cancel, _| {
            let result = if let Some(path) = path {
                protobuf::inspect_file(&path, &cancel)?
            } else {
                protobuf::inspect_text(&text, encoding, &cancel)?
            };
            Ok(ResultJob::Proto(result))
        }));
    }
    pub(super) fn show(&mut self, ui: &mut Ui<'_>, l: Language, tool: Tool) {
        let busy = self.task.is_some();
        ui.title(tool.name(l));
        ui.text(tool.description(l)).muted();
        match tool {
            Tool::Protobuf => {
                ui.card().children(|ui| {
                    ui.heading(tr(l,"Wire 格式检查","Wire-format inspection","Wire 形式の検査"));
                    ui.text(tr(l,"不需要 .proto；不推断数字符号、字符串、嵌套消息等 schema 类型。文件最多 1 MiB、2048 字段，数据仅保留于当前会话。","No .proto required; signed values, strings and nested messages are not inferred. Up to 1 MiB and 2048 fields. Session-only.",".proto 不要。符号・文字列・入れ子は推定しません。1 MiB・2048 フィールドまで。セッションのみ。")).muted();
                    ui.row().gap(8).children(|ui| {
                        if ui.button("Hex").outline().disabled(busy).clicked() { self.proto_base64=false; }
                        if ui.button("Base64").outline().disabled(busy).clicked() { self.proto_base64=true; }
                        ui.badge(if self.proto_base64 {"Base64"} else {"Hex"});
                    });
                    ui.textarea(&mut self.proto_input).mono().h(135).w_fill().max_length(262144);
                    ui.row().gap(8).children(|ui| {
                        if hit!(self,"proto-run",ui.button(tr(l,"检查输入","Inspect input","入力を検査")).primary().disabled(busy)) { self.start_proto(None); }
                        if hit!(self,"proto-select",ui.button(tr(l,"选择二进制文件","Choose binary file","バイナリを選択")).outline().disabled(busy)) {
                            ui.show_file_dialog("cpui-proto-file", cpui::FileDialog::open_file());
                        }
                    });
                    if !busy && let Some([path]) = ui.file_dialog_result("cpui-proto-file") { self.start_proto(Some(path.clone())); }
                });
                ui.card().children(|ui| {
                    ui.heading(tr(l, "冻结检查结果", "Last inspection", "前回の検査結果"));
                    if !self.proto_origin.is_empty() {
                        ui.text(&self.proto_origin).muted().text_sm();
                    }
                    if ui
                        .button(tr(l, "复制结果", "Copy result", "結果をコピー"))
                        .outline()
                        .disabled(self.proto_result.is_empty())
                        .clicked()
                    {
                        ui.copy_text(&self.proto_result);
                    }
                    ui.textarea(&mut self.proto_result)
                        .mono()
                        .read_only()
                        .w_fill()
                        .h(250);
                    if ui
                        .button(tr(
                            l,
                            "清除输入和结果",
                            "Clear input and result",
                            "入力と結果を消去",
                        ))
                        .ghost()
                        .disabled(busy)
                        .clicked()
                    {
                        use zeroize::Zeroize;
                        self.proto_input.zeroize();
                        self.proto_result.zeroize();
                        self.proto_origin.clear();
                        self.error.clear();
                    }
                });
            }
            Tool::System => {
                ui.card().children(|ui| {
                    ui.heading(tr(l,"本机概况","Device overview","デバイス概要"));
                    ui.text(tr(l,"仅按按钮读取系统、架构、可用逻辑 CPU 与物理内存；不读取主机名、序列号、地址、进程或环境变量。不开启后台监测或遥测。","Reads OS, architecture, available logical CPUs and physical RAM only on request. No hostname, serial, addresses, process list or environment. No background monitor or telemetry.","操作時のみ OS・アーキテクチャ・論理 CPU・物理メモリを取得。ホスト名・シリアル・アドレス・プロセス・環境変数は取得せず、監視や送信なし。")).muted();
                    if hit!(self,"system-read",ui.button(tr(l,"读取本机概况","Read device overview","概要を取得")).primary().disabled(busy)) {
                        self.summary.clear(); self.error.clear(); self.owner=Some(tool);
                        self.task=Some(Task::spawn(|c,_| { c.check()?; Ok(ResultJob::Summary(system::summary()?)) }));
                    }
                    if self.summary.is_empty() { ui.text(tr(l,"尚未读取","Not yet loaded","未取得")).muted(); }
                    else {
                        ui.textarea(&mut self.summary).mono().read_only().w_fill().h(170);
                        if ui.button(tr(l,"复制概况","Copy summary","概要をコピー")).outline().clicked() { ui.copy_text(&self.summary); }
                    }
                });
            }
            Tool::Ocr => {
                ui.card().children(|ui| {
                    ui.heading(tr(l,"图片文字识别","Image text recognition","画像文字認識"));
                    ui.text(tr(l,"本机 macOS Vision；静态 PNG/JPEG，16 MiB、6000 px / 2000万像素以内。一次选择一种系统识别语言（英语、简繁中文或日语）。无上传、无自动保存。其他系统的可选离线模型尚未接入。","Local macOS Vision; static PNG/JPEG, up to 16 MiB, 6000 px / 20M pixels. Select one system recognition language: English, Simplified/Traditional Chinese or Japanese. No upload or automatic storage. Optional offline models for other platforms are not integrated.","macOS Vision のローカル認識。PNG/JPEG、16 MiB・6000 px・2000万画素以内。英語・簡繁中国語・日本語から1言語を選択。送信・自動保存なし。他 OS は未対応。")).muted();
                    let available=ocr::available();
                    #[cfg(test)] let available=available || self.test_ocr_available;
                    let choices=[
                        (ocr::RecognitionLanguage::English,"English"),
                        (ocr::RecognitionLanguage::Simplified,"简体中文"),
                        (ocr::RecognitionLanguage::Traditional,"繁體中文"),
                        (ocr::RecognitionLanguage::Japanese,"日本語"),
                    ];
                    let mut selected=self.ocr_language;
                    if ui.select(&mut selected,&choices).changed() && !busy {self.ocr_language=selected;}

                    if !available {ui.text(tr(l,"本地 OCR helper 当前不可用。macOS 安装包提供；不会下载模型或调用云端。","Local OCR helper unavailable here. Provided with the macOS application bundle; no cloud fallback.","ローカル OCR helper が利用できません。macOS バンドルで提供。クラウドなし。")).muted();}
                    if hit!(self,"ocr-select",ui.button(tr(l,"选择图片并识别","Choose image and recognize","画像を選択して認識")).primary().disabled(busy || !available)) {
                        ui.show_file_dialog("cpui-ocr-select", cpui::FileDialog::open_file().filter("PNG / JPEG", &["png","jpeg","jpg"]));
                    }
                    if !busy && available && let Some([path])=ui.file_dialog_result("cpui-ocr-select") {
                        let path=path.clone();let language=self.ocr_language;self.ocr_name=path.file_name().unwrap_or_default().to_string_lossy().into_owned();self.ocr_result.clear();self.ocr_complete=false;self.error.clear();self.owner=Some(tool);
                        self.task=Some(Task::spawn(move|c,_|Ok(ResultJob::Ocr(ocr::recognize(&path,language,c)?))));
                    }
                    if !self.ocr_name.is_empty(){ui.text(&self.ocr_name).muted();}
                });
                ui.card().children(|ui| {
                    ui.heading(tr(l, "识别文字", "Recognized text", "認識テキスト"));
                    if self.ocr_complete && self.ocr_result.trim().is_empty() {
                        ui.text(tr(l, "未识别到文字", "No text recognized", "文字なし"))
                            .muted();
                    }
                    if ui
                        .button(tr(l, "复制文字", "Copy text", "テキストをコピー"))
                        .outline()
                        .disabled(self.ocr_result.is_empty())
                        .clicked()
                    {
                        ui.copy_text(&self.ocr_result);
                    }
                    ui.textarea(&mut self.ocr_result)
                        .w_fill()
                        .h(250)
                        .read_only();
                    if ui
                        .button(tr(l, "清空", "Clear", "消去"))
                        .ghost()
                        .disabled(busy)
                        .clicked()
                    {
                        use zeroize::Zeroize;
                        self.ocr_result.zeroize();
                        self.ocr_name.clear();
                        self.ocr_complete = false;
                        self.error.clear();
                    }
                });
            }
            Tool::Git => {
                ui.card().children(|ui|{
                    ui.heading(tr(l,"仓库元数据","Repository metadata","リポジトリ情報"));
                    ui.text(tr(l,"明确选择一个普通 Git 仓库根目录，仅本地读取 HEAD/分支/提交 ID。不执行 Git 或 hooks，不读配置、remote、历史或工作区内容，不写入、不联网。链接式 worktree 暂不支持。","Choose a normal Git repository root. Reads only local HEAD, branch and commit ID. No Git commands/hooks, config, remotes, history, working-tree contents, writes or network. Linked worktrees are not supported.","通常の Git ルートを選択。HEAD・ブランチ・コミット ID のみを読み取り。コマンド・hooks・設定・remote・履歴・作業ツリー・書き込み・通信なし。リンク式 worktree は未対応。")).muted();
                    if hit!(self,"git-select",ui.button(tr(l,"选择仓库并检查","Choose repository and inspect","リポジトリを選択して検査")).primary().disabled(busy)){ui.show_file_dialog("cpui-git-root",cpui::FileDialog::open_folder());}
                    if !busy&&let Some([path])=ui.file_dialog_result("cpui-git-root"){
                        let path=path.clone();self.git_name=path.file_name().unwrap_or_default().to_string_lossy().into_owned();self.git_result.clear();self.error.clear();self.owner=Some(tool);
                        self.task=Some(Task::spawn(move|c,_|Ok(ResultJob::Git(git::inspect(&path,c)?))));
                    }
                    if !self.git_name.is_empty(){ui.text(&self.git_name).muted();}
                    ui.textarea(&mut self.git_result).mono().read_only().w_fill().h(150);
                    if ui.button(tr(l,"复制概况","Copy overview","概要をコピー")).outline().disabled(self.git_result.is_empty()).clicked(){ui.copy_text(&self.git_result);}
                    if ui.button(tr(l,"清除","Clear","消去")).ghost().disabled(busy).clicked(){use zeroize::Zeroize;self.git_result.zeroize();self.git_name.clear();self.error.clear();}
                });
            }
            Tool::Runtime => {
                ui.card().children(|ui|{
                    ui.heading(tr(l,"选择并审阅","Choose and review","選択して確認"));
                    ui.text(tr(l,"只运行你信任的程序。独立临时目录、最小环境、30秒、合并输出512 KiB。不是安全沙箱：程序拥有当前用户权限，可能访问文件、联网或启动脱离进程。不会自动执行。","Run only trusted programs. Private scratch, minimal environment, 30 s, 512 KiB output. NOT a sandbox: programs retain user privileges and may access files/network or detach. Never auto-runs.","信頼できるプログラムのみ。専用一時領域・最小環境・30秒・出力512 KiB。安全サンドボックスではなく、ユーザー権限でファイル・通信・別プロセスが利用可能。自動実行なし。")).muted();
                    let supported=runtime::supported();
                    if !supported {ui.text(tr(l,"本平台运行尚未启用。","Execution disabled on this platform.","この OS での実行は無効。")).muted();}
                    if self.runtime_path.is_none()&&self.runtime_args.is_empty(){self.runtime_args="[]".into();}
                    if hit!(self,"runtime-select",ui.button(tr(l,"选择可执行文件","Choose executable","実行ファイルを選択")).outline().disabled(busy||!supported)){ui.show_file_dialog("cpui-runtime-select",cpui::FileDialog::open_file());}
                    if !busy&&let Some([path])=ui.file_dialog_result("cpui-runtime-select"){self.runtime_path=Some(path.clone());self.runtime_plan=None;}
                    if let Some(path)=&self.runtime_path{ui.text(path.to_string_lossy()).mono();}
                    ui.text(tr(l,"参数（JSON 字符串数组；不进行 shell 展开）","Literal arguments (JSON string array; no shell interpolation)","引数（JSON 文字列配列、シェル展開なし）")).muted();
                    ui.textarea(&mut self.runtime_args).mono().w_fill().h(90).max_length(16384);
                    if let Some(plan)=&self.runtime_plan && !self.runtime_path.as_ref().is_some_and(|p|plan.matches(p,&self.runtime_args)){self.runtime_plan=None;}
                    if hit!(self,"runtime-prepare",ui.button(tr(l,"冻结审阅","Prepare review","レビューを準備")).outline().disabled(busy||self.runtime_path.is_none()||!supported))&&let Some(path)=self.runtime_path.clone(){
                        let args=self.runtime_args.clone();self.runtime_plan=None;self.runtime_output.clear();self.error.clear();self.owner=Some(tool);
                        self.task=Some(Task::spawn(move|c,_|Ok(ResultJob::RuntimePlan(runtime::prepare(&path,&args,c)?))));
                    }
                    if let Some(plan)=&self.runtime_plan{
                        ui.separator();ui.text(tr(l,"已冻结的实际执行目标及参数","Frozen executable and literal arguments","確定済みの実行ファイルと引数")).muted();
                        ui.text(plan.executable.to_string_lossy()).mono();ui.text(format!("SHA-256: {}",plan.sha256)).text_sm();
                        ui.text(serde_json::to_string(&plan.arguments).unwrap_or_default()).mono();
                        if hit!(self,"runtime-run",ui.button(tr(l,"确认并运行","Confirm & run","確認して実行")).primary().disabled(busy)){
                            let plan=plan.clone();self.runtime_plan=None;self.runtime_output.clear();self.error.clear();self.owner=Some(tool);
                            self.task=Some(Task::spawn(move|c,p|Ok(ResultJob::RuntimeOutput(runtime::execute(plan,c,p)?))));
                        }
                    }
                });
                ui.card().children(|ui| {
                    ui.heading(tr(l, "本次输出", "Session output", "セッション出力"));
                    if ui
                        .button(tr(l, "复制输出", "Copy output", "出力をコピー"))
                        .outline()
                        .disabled(self.runtime_output.is_empty())
                        .clicked()
                    {
                        ui.copy_text(&self.runtime_output);
                    }
                    ui.textarea(&mut self.runtime_output)
                        .mono()
                        .read_only()
                        .w_fill()
                        .h(220);
                    if ui
                        .button(tr(l, "清除会话", "Clear session", "セッションを消去"))
                        .ghost()
                        .disabled(busy)
                        .clicked()
                    {
                        use zeroize::Zeroize;
                        self.runtime_args.zeroize();
                        self.runtime_args = "[]".into();
                        self.runtime_output.zeroize();
                        self.runtime_plan = None;
                        self.runtime_path = None;
                        self.error.clear();
                    }
                });
            }
            Tool::Screenshot => {
                ui.card().children(|ui|{
                    ui.heading(tr(l,"手动选择区域","Select a region manually","領域を手動選択"));
                    ui.text(tr(l,"仅点击按钮后打开 macOS 系统区域选择器，您亲自拖选。可能需要系统屏幕录制权限。结果在临时目录处理，关闭或取消不保留图片；不自动访问剪贴板、上传或保存。","Opens the macOS region selector only on click; you drag the region. macOS Screen Recording permission may be required. Private temporary processing; no clipboard, upload or automatic saving.","クリック時のみ macOS の領域選択を開き、領域をご自身で選択。画面収録の権限が必要な場合があります。一時処理のみ、クリップボード・送信・自動保存なし。")).muted();
                    let supported=screenshot::supported();
                    if !supported{ui.text(tr(l,"此平台的系统区域截取尚未启用。","Interactive capture is not yet enabled on this platform.","この OS の領域選択は未対応。")).muted();}
                    if hit!(self,"screenshot-select",ui.button(tr(l,"打开系统区域选择器","Open system region selector","システム領域選択を開く")).primary().disabled(busy||!supported)){
                        self.screenshot_discard=false;self.screenshot_result=None;self.screenshot_pending=None;self.screenshot_preview=None;self.screenshot_saved=false;self.error.clear();self.owner=Some(tool);
                        self.task=Some(Task::spawn(move|c,p|Ok(ResultJob::Screenshot(screenshot::capture(c,p)?))));
                    }
                });
                ui.card().children(|ui| {
                    ui.heading(tr(
                        l,
                        "本次截图",
                        "Current screenshot",
                        "現在のスクリーンショット",
                    ));
                    if let Some(result) = self.screenshot_result.clone() {
                        ui.text(format!(
                            "{} × {} px · {} bytes",
                            result.output_dimensions.0,
                            result.output_dimensions.1,
                            result.bytes.len()
                        ))
                        .muted();
                        if hit!(
                            self,
                            "screenshot-save",
                            ui.button(tr(l, "另存新 PNG", "Save new PNG", "新規 PNG を保存"))
                                .outline()
                                .disabled(busy)
                        ) {
                            self.screenshot_pending = Some(result.clone());
                            ui.show_file_dialog(
                                "cpui-screenshot-save",
                                cpui::FileDialog::save_file().file_name("MooTool-region.png"),
                            );
                        }
                        if self.screenshot_saved {
                            ui.text(tr(l, "已另存", "Saved new file", "保存済み"))
                                .muted();
                        }
                        if ui
                            .button(tr(
                                l,
                                "清除截图",
                                "Clear screenshot",
                                "スクリーンショットを消去",
                            ))
                            .ghost()
                            .disabled(busy)
                            .clicked()
                        {
                            self.screenshot_result = None;
                            self.screenshot_pending = None;
                            self.screenshot_preview = None;
                            self.screenshot_saved = false;
                        }
                        if let Some(bitmap) = &self.screenshot_preview {
                            let ratio =
                                (ui.available_width().max(80.) / result.preview.0 as f32).min(1.);
                            ui.image(bitmap)
                                .size(
                                    result.preview.0 as f32 * ratio,
                                    result.preview.1 as f32 * ratio,
                                )
                                .alt("Prepared screenshot preview");
                        }
                    } else {
                        ui.text(tr(
                            l,
                            "尚未选择区域。",
                            "No region selected.",
                            "領域が未選択。",
                        ))
                        .muted();
                    }
                    if !busy
                        && let Some([path]) = ui.file_dialog_result("cpui-screenshot-save")
                        && let Some(result) = self.screenshot_pending.take()
                    {
                        let path = path.clone();
                        self.owner = Some(tool);
                        self.task = Some(Task::spawn(move |c, _| {
                            c.check()?;
                            if !path
                                .extension()
                                .and_then(|v| v.to_str())
                                .is_some_and(|v| v.eq_ignore_ascii_case("png"))
                            {
                                return Err("Choose a PNG filename".into());
                            }
                            files::export_new(&path, &result.bytes)?;
                            Ok(ResultJob::ScreenshotSaved)
                        }));
                    }
                });
            }
            _ => {}
        }
        if busy && self.owner == Some(tool) {
            ui.text(tr(l, "处理中…", "Working…", "処理中…")).muted();
            if ui
                .button(tr(l, "取消", "Cancel", "取消"))
                .outline()
                .clicked()
                && let Some(task) = &self.task
            {
                task.cancel();
            }
        }
        if self.owner == Some(tool) && !self.error.is_empty() {
            let danger = ui.theme().danger;
            ui.text(&self.error).text_color(danger);
        }
    }
}

#[cfg(test)]
mod acceptance {
    use super::*;
    use cpui::{Context, FrameOutput, Offscreen, Theme};
    use std::{fs, path::Path, thread, time::Instant};
    struct Page {
        system: SystemUi,
        tool: Tool,
    }
    impl App for Page {
        fn ui(&mut self, ui: &mut Ui<'_>) {
            self.system.poll(ui);
            ui.scroll()
                .fill()
                .p(12)
                .gap(8)
                .children(|ui| self.system.show(ui, Language::English, self.tool));
        }
    }
    struct Driver {
        page: Page,
        ctx: Context,
        target: Offscreen,
    }
    impl Driver {
        fn new() -> Self {
            let mut d = Self {
                page: Page {
                    system: SystemUi::default(),
                    tool: Tool::Protobuf,
                },
                ctx: Context::new(Theme::dark()),
                target: Offscreen::new(1100., 1000., 1.).unwrap(),
            };
            d.frame();
            d.frame();
            d
        }
        fn frame(&mut self) -> FrameOutput {
            self.ctx.frame(&mut self.target, &mut self.page)
        }
        fn click(&mut self, tag: &str) -> FrameOutput {
            self.frame();
            self.frame();
            let r = self.page.system.test_rects[tag];
            assert!(
                r.w > 0.
                    && r.h > 0.
                    && r.x >= 0.
                    && r.y >= 0.
                    && r.x + r.w <= 1100.
                    && r.y + r.h <= 1000.,
                "Clipped {tag}: {r:?}"
            );
            self.ctx.input.pointer = Some((r.x + r.w / 2., r.y + r.h / 2.));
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
        fn choose(&mut self, tag: &str, path: PathBuf) {
            let (id, _) = self
                .click(tag)
                .file_dialog
                .expect("Native picker requested");
            self.ctx.input.file_dialog = Some((id, vec![path]));
            self.frame();
            self.frame();
        }
        fn finish(&mut self) {
            let deadline = Instant::now() + Duration::from_secs(10);
            while self.page.system.task.is_some() {
                assert!(Instant::now() < deadline);
                thread::sleep(Duration::from_millis(5));
                self.frame();
            }
            self.frame();
            self.frame();
        }
    }
    fn synthetic_region(root: &Path) -> images::ResultImage {
        let path = root.join("synthetic-region.png");
        let img = image::RgbaImage::from_fn(320, 180, |x, y| {
            let panel = (x / 80 + y / 60) % 2 == 0;
            image::Rgba([
                if panel { 22 } else { 43 },
                (75 + y / 3) as u8,
                (90 + x / 4) as u8,
                255,
            ])
        });
        img.save(&path).unwrap();
        screenshot::prepare_region(&path, Default::default(), Default::default()).unwrap()
    }
    fn set_screenshot(state: &mut SystemUi, result: images::ResultImage) {
        state.screenshot_preview =
            cpui::Bitmap::from_rgba(result.preview.0, result.preview.1, result.preview.2.clone());
        state.screenshot_result = Some(Arc::new(result));
    }
    #[test]
    fn host_protobuf_git_runtime_confirmation_and_synthetic_screenshot_export() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let mut d = Driver::new();
        d.page.system.proto_input = "08 96 01 12 03 61 62 63".into();
        d.click("proto-run");
        d.finish();
        assert!(d.page.system.proto_result.contains("unsigned 150"));
        let binary = root.join("wire.bin");
        fs::write(&binary, [8, 42]).unwrap();
        d.choose("proto-select", binary);
        d.finish();
        assert!(d.page.system.proto_result.contains("unsigned 42"));
        d.page.tool = Tool::System;
        d.frame();
        d.click("system-read");
        d.finish();
        assert!(d.page.system.summary.contains("Physical RAM:"));
        let repo = root.join("repo");
        fs::create_dir_all(repo.join(".git/refs/heads")).unwrap();
        fs::write(repo.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(
            repo.join(".git/refs/heads/main"),
            "1234567890abcdef1234567890abcdef12345678\n",
        )
        .unwrap();
        d.page.tool = Tool::Git;
        d.frame();
        d.choose("git-select", repo);
        d.finish();
        assert!(d.page.system.git_result.contains("Branch: main"));
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        {
            d.page.tool = Tool::Runtime;
            d.frame();
            d.choose("runtime-select", PathBuf::from("/bin/echo"));
            d.page.system.runtime_args = r#"["synthetic literal"]"#.into();
            d.click("runtime-prepare");
            d.finish();
            assert!(
                d.page.system.runtime_plan.is_some() && d.page.system.runtime_output.is_empty()
            );
            d.page.system.runtime_args = r#"["updated"]"#.into();
            d.frame();
            assert!(d.page.system.runtime_plan.is_none());
            d.click("runtime-prepare");
            d.finish();
            assert!(d.page.system.runtime_output.is_empty());
            d.click("runtime-run");
            d.finish();
            assert!(d.page.system.runtime_output.contains("updated"));
        }
        d.page.tool = Tool::Screenshot;
        set_screenshot(&mut d.page.system, synthetic_region(root));
        d.frame();
        // Deliberately never click the real system region selector in automation.
        let output = root.join("export.png");
        d.choose("screenshot-save", output.clone());
        d.finish();
        let bytes = fs::read(&output).unwrap();
        assert_eq!(image::load_from_memory(&bytes).unwrap().width(), 320);
        d.choose("screenshot-save", output.clone());
        d.finish();
        assert_eq!(fs::read(output).unwrap(), bytes);
        assert!(!d.page.system.error.is_empty());
    }
    #[test]
    fn p5_full_shell_three_languages_two_themes_two_widths() {
        let root = tempfile::tempdir().unwrap();
        let mut count = 0;
        let capture = std::env::var_os("MOOTOOL_CPUI_SYSTEM_CAPTURES").map(PathBuf::from);
        for (l, label) in [
            (Language::Chinese, "zh"),
            (Language::English, "en"),
            (Language::Japanese, "ja"),
        ] {
            for mode in ["light", "dark"] {
                for width in [820., 1120.] {
                    for (tool, tag) in [
                        (Tool::Protobuf, "proto-select"),
                        (Tool::System, "system-read"),
                        (Tool::Ocr, "ocr-select"),
                        (Tool::Git, "git-select"),
                        (Tool::Runtime, "runtime-select"),
                        (Tool::Screenshot, "screenshot-select"),
                    ] {
                        let store = Store::open(root.path().join(format!("case-{count}"))).unwrap();
                        let mut app = Moo::new(store, false);
                        app.tool = tool;
                        app.settings.language = l;
                        app.settings.mode = if mode == "dark" {
                            Mode::Dark
                        } else {
                            Mode::Light
                        };
                        match tool{
                        Tool::Protobuf=>{app.system.proto_input="08 96 01 12 03 61 62 63".into();app.system.proto_result=protobuf::inspect_text(&app.system.proto_input,protobuf::Encoding::Hex,&Default::default()).unwrap();app.system.proto_origin="Hex · synthetic sample".into();}
                        Tool::System=>app.system.summary="OS: macos 27.3 (synthetic)\nArchitecture: aarch64\nLogical CPUs available: 10\nPhysical RAM: 32.00 GiB".into(),
                        Tool::Ocr=>{app.system.test_ocr_available=true;app.system.ocr_name="synthetic.png".into();app.system.ocr_result="MooTool OCR\n本地识别 · Local text".into();app.system.ocr_complete=true;}
                        Tool::Git=>{app.system.git_name="synthetic-repo".into();app.system.git_result="Branch: main\nCommit: 1234567890abcdef1234567890abcdef12345678\nRead-only metadata; working tree not scanned.".into();}
                        Tool::Runtime=>{app.system.runtime_args=r#"["synthetic"]"#.into();app.system.runtime_output="Exit: 0 · 25 ms\n\nsynthetic".into();}
                        Tool::Screenshot=>set_screenshot(&mut app.system,synthetic_region(root.path())),
                        _=>{}
                    }
                        let (light, dark) = themes(&app.settings);
                        let mut ctx = Context::new(if mode == "dark" { dark } else { light });
                        let mut target = Offscreen::new(width, 600., 1.).unwrap();
                        ctx.frame(&mut target, &mut app);
                        ctx.frame(&mut target, &mut app);
                        let shot = target.snapshot();
                        assert_eq!((shot.width, shot.height), (width as u32, 600));
                        assert!(shot.pixels.iter().any(|&p| p != shot.pixels[0]));
                        let r = app.system.test_rects[tag];
                        // CPUI disabled buttons return a zero response rectangle;
                        // on a platform where execution/capture is disabled,
                        // verify the rendered view, not a nonexistent click target.
                        let enabled = match tool {
                            Tool::Runtime => runtime::supported(),
                            Tool::Screenshot => screenshot::supported(),
                            _ => true,
                        };
                        if enabled {
                            assert!(
                                r.w > 0.
                                    && r.h > 0.
                                    && r.x >= 0.
                                    && r.y >= 0.
                                    && r.x + r.w <= width
                                    && r.y + r.h <= 600.,
                                "{tool:?} {label} {mode} {width} {r:?}"
                            );
                        }
                        if let Some(dir) = &capture {
                            fs::create_dir_all(dir).unwrap();
                            let pixels = shot
                                .pixels
                                .iter()
                                .flat_map(|p| {
                                    [(p >> 16) as u8, (p >> 8) as u8, *p as u8, (p >> 24) as u8]
                                })
                                .collect::<Vec<_>>();
                            image::save_buffer(
                                dir.join(format!("{label}-{mode}-{}-{tool:?}.png", width as u32)),
                                &pixels,
                                shot.width,
                                shot.height,
                                image::ColorType::Rgba8,
                            )
                            .unwrap();
                        }
                        count += 1;
                    }
                }
            }
        }
        assert_eq!(count, 72);
    }
}

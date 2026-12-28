use super::*;
use crate::core::developer as dev;
use crate::services::{hosts, task::Task};
use zeroize::Zeroize;

pub(super) struct DeveloperUi {
    hosts: Work,
    hosts_plan: Option<hosts::Plan>,
    hosts_status: String,
    network: Work,
    ua: Work,
    config: Work,
    cron: Work,
    crypto: Work,
    dns_name: String,
    dns_task: Option<Task<String>>,
    dns_result: String,
    env_names: Vec<String>,
    env_selected: String,
    env_value: String,
    env_visible: bool,
    crypto_key: String,
    random_length: u32,
    qr_text: String,
    qr_svg: String,
    qr_bitmap: Option<cpui::Bitmap>,
    qr_error: String,
}
impl DeveloperUi {
    pub(super) fn new() -> Self {
        Self {
            hosts: Work::default(),
            hosts_plan: None,
            hosts_status: String::new(),
            network: Work::default(),
            ua: Work::default(),
            config: Work::default(),
            cron: Work::default(),
            crypto: Work::default(),
            dns_name: String::new(),
            dns_task: None,
            dns_result: String::new(),
            env_names: Vec::new(),
            env_selected: String::new(),
            env_value: String::new(),
            env_visible: false,
            crypto_key: String::new(),
            random_length: 32,
            qr_text: String::new(),
            qr_svg: String::new(),
            qr_bitmap: None,
            qr_error: String::new(),
        }
    }
    #[cfg(target_os = "macos")]
    pub(super) fn update_busy(&self) -> bool {
        self.dns_task.is_some()
    }
    pub(super) fn hide_environment(&mut self) {
        self.env_value.zeroize();
        self.env_value.clear();
        self.env_visible = false
    }
    pub(super) fn poll(&mut self, ui: &mut Ui<'_>) {
        if let Some(r) = self.dns_task.as_ref().and_then(Task::poll) {
            self.dns_task = None;
            self.dns_result = r.unwrap_or_else(|e| e);
        }
        if self.dns_task.is_some() {
            ui.request_repaint_after(Duration::from_millis(75))
        }
    }
    pub(super) fn show(
        &mut self,
        ui: &mut Ui<'_>,
        l: Language,
        tool: Tool,
        data_dir: &std::path::Path,
    ) {
        ui.title(tool.name(l));
        ui.text(tool.description(l)).muted();
        match tool {
            Tool::Host => self.hosts(ui, l, data_dir),
            Tool::Network => self.network(ui, l),
            Tool::Environment => self.environment(ui, l),
            Tool::UserAgent => {
                if button(ui, l, "解析", "Analyze", "解析") {
                    self.ua.apply(dev::ua_summary(&self.ua.input))
                }
                areas(ui, l, &mut self.ua);
            }
            Tool::Config => {
                ui.row().gap(8).children(|ui| {
                    if ui.button("JSON → TOML").primary().clicked() {
                        self.config.apply(dev::json_to_toml(&self.config.input))
                    }
                    if ui.button("TOML → JSON").outline().clicked() {
                        self.config.apply(dev::toml_to_json(&self.config.input))
                    }
                });
                ui.text(tr(
                    l,
                    "拒绝不能无损表达的 null、日期类型和超限数据。",
                    "Rejects lossy null/date types and oversized data.",
                    "null・日時など損失のある変換を拒否。",
                ))
                .muted()
                .text_sm();
                areas(ui, l, &mut self.config);
            }
            Tool::Cron => {
                ui.text(tr(
                    l,
                    "五字段 UTC；支持 *、范围、列表、步长，不执行计划。",
                    "Five fields, UTC; wildcard, range, list, step. Does not execute schedules.",
                    "UTC 5フィールド。実行なし。",
                ))
                .muted();
                if button(ui, l, "计算未来10次", "Next 10 occurrences", "次の10回") {
                    self.cron
                        .apply(dev::cron_next(&self.cron.input, Utc::now(), 10))
                }
                areas(ui, l, &mut self.cron);
            }
            Tool::Crypto => self.crypto(ui, l),
            _ => {}
        }
    }
    fn hosts(&mut self, ui: &mut Ui<'_>, l: Language, data_dir: &std::path::Path) {
        ui.text(tr(l,"先读取、编辑、审阅差异，再明确确认。保存私有原件与草稿；受保护文件仅提供手动应用，不请求提权。","Read, edit, review the exact diff, then confirm. A private original and proposed file are saved; protected files use manual application without elevation.","読取・編集・差分確認後に確定。原本と提案を保存し、保護ファイルは権限昇格なしの手動適用。")).muted();
        ui.row().gap(8).children(|ui| {
            if ui
                .button(tr(
                    l,
                    "读取系统 Hosts",
                    "Read system Hosts",
                    "システム Hosts を読取",
                ))
                .outline()
                .clicked()
            {
                self.hosts_plan = None;
                self.hosts_status.clear();
                match hosts::read_system() {
                    Ok(s) => {
                        self.hosts.input = s;
                        self.hosts.error.clear();
                        self.hosts.output.clear();
                    }
                    Err(e) => self.hosts.error = e,
                }
            }
            if button(ui, l, "验证草稿", "Validate draft", "下書き検証") {
                self.hosts_plan = None;
                self.hosts_status.clear();
                self.hosts.apply(dev::host_preview(&self.hosts.input))
            }
            if ui
                .button(tr(
                    l,
                    "审阅系统差异",
                    "Review system diff",
                    "システムとの差分",
                ))
                .outline()
                .clicked()
            {
                self.hosts_status.clear();
                match hosts::prepare(&self.hosts.input) {
                    Ok(plan) => {
                        self.hosts.output = plan.review.clone();
                        self.hosts.error.clear();
                        self.hosts_plan = Some(plan);
                    }
                    Err(e) => {
                        self.hosts.error = e;
                        self.hosts_plan = None;
                    }
                }
            }
        });
        areas(ui, l, &mut self.hosts);
        if self
            .hosts_plan
            .as_ref()
            .is_some_and(|p| !p.matches(&self.hosts.input))
        {
            self.hosts_plan = None;
            self.hosts_status = tr(
                l,
                "草稿已变化，请重新审阅。",
                "Draft changed. Review again.",
                "下書きが変更されました。再確認してください。",
            )
            .into();
        }
        if self.hosts_plan.is_some() {
            ui.text(tr(l,"确认会先保存备份，并在安全且当前权限允许时替换系统文件。否则保留手动应用文件。","Confirmation saves a backup and replaces the system file only if safe and current permissions allow it. Otherwise it retains a manual-application file.","確定するとバックアップを保存し、安全かつ権限がある場合のみ置換します。").to_string()).muted();
            ui.row().gap(8).children(|ui| {
                if ui.button(tr(l,"确认备份并应用","Confirm backup and apply","バックアップして適用を確定")).primary().clicked() && let Some(plan) = self.hosts_plan.take() {
                    match plan.confirm(data_dir) {
                        Ok(out) => { self.hosts.error.clear(); self.hosts_status = format!("{}\n{}\n{}", if out.applied { tr(l,"已应用","Applied","適用済み") } else { tr(l,"未确认自动应用，请检查系统文件","Automatic application not confirmed; inspect the system file","自動適用は未確認です。システムファイルを確認") }, out.detail, out.directory.display()); }
                        Err(e) => { self.hosts.error = e; self.hosts_status.clear(); }
                    }
                }
                if ui.button(tr(l,"取消","Cancel","キャンセル")).outline().clicked() { self.hosts_plan = None; }
            });
        }
        if !self.hosts_status.is_empty() {
            ui.text(&self.hosts_status).muted();
            if ui
                .button(tr(
                    l,
                    "复制结果及路径",
                    "Copy result and path",
                    "結果とパスをコピー",
                ))
                .outline()
                .clicked()
            {
                ui.copy_text(&self.hosts_status)
            }
        }
    }
    fn network(&mut self, ui: &mut Ui<'_>, l: Language) {
        ui.text(tr(
            l,
            "CIDR 完全本地；DNS 只在点击查询时通过系统解析器请求。",
            "CIDR is offline; DNS runs through the system resolver only when you click Lookup.",
            "CIDR はオフライン。DNS は明示照会のみ。",
        ))
        .muted();
        if ui.button("CIDR").primary().clicked() {
            self.network.apply(dev::cidr(&self.network.input))
        }
        areas(ui, l, &mut self.network);
        ui.separator();
        ui.heading("DNS");
        ui.row().w_fill().gap(8).children(|ui| {
            ui.text_input(&mut self.dns_name)
                .w_fill()
                .max_length(253)
                .placeholder("localhost");
            if ui
                .button(tr(l, "查询", "Lookup", "照会"))
                .outline()
                .disabled(self.dns_task.is_some())
                .clicked()
            {
                let name = self.dns_name.trim().to_owned();
                self.dns_result.clear();
                self.dns_task = Some(Task::spawn(move |c, _| dev::dns_lookup(&name, c)));
            }
            if let Some(task) = &self.dns_task
                && ui
                    .button(tr(l, "取消", "Cancel", "取消"))
                    .small()
                    .outline()
                    .clicked()
            {
                task.cancel()
            }
        });
        ui.textarea(&mut self.dns_result)
            .read_only()
            .mono()
            .w_fill()
            .h(85);
    }
    fn environment(&mut self, ui: &mut Ui<'_>, l: Language) {
        ui.text(tr(l,"只显示当前应用进程环境变量名，值默认隐藏。不要把敏感信息复制到不受信任的地方。","Shows current process variable names; values are hidden by default. Copy secrets only to trusted destinations.","現在プロセスの変数名のみ。既定で値は非表示。")).muted();
        if ui
            .button(tr(l, "加载变量名称", "Load variable names", "変数名を読込"))
            .outline()
            .clicked()
        {
            self.hide_environment();
            self.env_names = std::env::vars_os()
                .filter_map(|(name, _)| name.into_string().ok())
                .take(2048)
                .collect();
            self.env_names.sort();
            self.env_names.dedup();
            self.env_selected = self.env_names.first().cloned().unwrap_or_default();
        }
        if !self.env_names.is_empty() {
            let choices: Vec<_> = self
                .env_names
                .iter()
                .map(|name| (name.clone(), name.as_str()))
                .collect();
            if ui.select(&mut self.env_selected, &choices).changed() {
                self.hide_environment();
            }
            if !self.env_visible
                && ui
                    .button(tr(
                        l,
                        "明确显示此变量的值",
                        "Reveal this variable's value",
                        "この変数の値を明示表示",
                    ))
                    .outline()
                    .clicked()
            {
                self.env_value = std::env::var_os(&self.env_selected)
                    .map(|v| v.to_string_lossy().chars().take(4096).collect())
                    .unwrap_or_default();
                self.env_visible = true;
            }
            if self.env_visible {
                ui.textarea(&mut self.env_value)
                    .mono()
                    .read_only()
                    .w_fill()
                    .h(100);
                if ui
                    .button(tr(l, "隐藏", "Hide", "非表示"))
                    .outline()
                    .clicked()
                {
                    self.hide_environment()
                }
            } else {
                ui.text("••••••").muted();
            }
        }
    }
    fn crypto(&mut self, ui: &mut Ui<'_>, l: Language) {
        ui.card().children(|ui|{
            ui.heading("AES-256-GCM / HMAC-SHA256");
            ui.text(tr(l,"AES 使用随机32字节密钥，不是密码；随机nonce与认证标签绑定。内容仅在内存中。","AES uses a random 32-byte key, not a password; random nonce and authentication tag. Session memory only.","AES はパスワードではなく32バイト乱数鍵。メモリ内のみ。")).muted().text_sm();
            ui.row().gap(8).children(|ui|{
                ui.text_input(&mut self.crypto_key).password().w_fill().max_length(4096).placeholder(tr(l,"密钥","Key","鍵"));
                if ui.button(tr(l,"生成 AES 密钥","New AES key","AES 鍵生成")).outline().clicked(){
                    self.crypto_key.zeroize();self.crypto_key=dev::random_hex(32).unwrap_or_default();
                }
                if ui.button(tr(l,"复制密钥","Copy key","鍵をコピー")).outline().disabled(self.crypto_key.is_empty()).clicked(){ui.copy_text(&self.crypto_key)}
            });
            ui.row().gap(5).children(|ui|{
                if button(ui,l,"加密","Encrypt","暗号化"){self.crypto.apply(dev::aes_encrypt(&self.crypto_key,&self.crypto.input))}
                if ui.button(tr(l,"解密","Decrypt","復号")).outline().clicked(){self.crypto.apply(dev::aes_decrypt(&self.crypto_key,&self.crypto.input))}
                if ui.button("HMAC").outline().clicked(){self.crypto.apply(dev::hmac_sha256(&self.crypto_key,&self.crypto.input))}
                if ui.button(tr(l,"清除","Clear","消去")).ghost().clicked(){self.crypto_key.zeroize();self.crypto_key.clear();self.crypto.input.zeroize();self.crypto.output.zeroize();self.crypto.clear()}
            });
            areas(ui,l,&mut self.crypto);
            ui.row().gap(8).children(|ui|{
                let lengths=[16u32,24,32,64,128,256].map(|n|(n,n.to_string()));ui.select(&mut self.random_length,&lengths);
                if ui.button(tr(l,"随机密码","Random password","乱数パスワード")).outline().clicked(){self.crypto.apply(dev::random_password(self.random_length as usize))}
                if ui.button(tr(l,"随机 Hex","Random hex","乱数 Hex")).outline().clicked(){self.crypto.apply(dev::random_hex(self.random_length as usize))}
            });
        });
        ui.card().children(|ui|{
            ui.heading("QR");
            ui.text(tr(l,"本地生成，最多512 UTF-8字节。白底与四模块静区，不上传。","Local generation, max 512 UTF-8 bytes. White background and 4-module quiet zone. No upload.","ローカル生成。512 UTF-8 バイトまで。白地と4モジュール余白。")).muted().text_sm();
            ui.textarea(&mut self.qr_text).w_fill().h(85).max_length(512);
            if button(ui,l,"生成二维码","Generate QR","QR 生成"){
                match dev::qr(&self.qr_text){Ok((side,data,svg))=>{self.qr_bitmap=cpui::Bitmap::from_rgba(side,side,data);self.qr_svg=svg;self.qr_error.clear()},Err(e)=>{self.qr_bitmap=None;self.qr_svg.clear();self.qr_error=e}}
            }
            if let Some(bitmap)=&self.qr_bitmap{ui.image(bitmap).size(240,240).alt("Generated QR code");}
            if !self.qr_error.is_empty(){ui.text(&self.qr_error);}
            if ui.button(tr(l,"复制 SVG","Copy SVG","SVG コピー")).outline().disabled(self.qr_svg.is_empty()).clicked(){ui.copy_text(&self.qr_svg);}
        });
    }
}
fn button(
    ui: &mut Ui<'_>,
    l: Language,
    zh: &'static str,
    en: &'static str,
    ja: &'static str,
) -> bool {
    ui.button(tr(l, zh, en, ja)).primary().clicked()
}
fn areas(ui: &mut Ui<'_>, l: Language, w: &mut Work) {
    ui.heading(tr(l, "输入", "Input", "入力"));
    ui.textarea(&mut w.input)
        .mono()
        .w_fill()
        .h(145)
        .max_length(262144);
    ui.row().w_fill().items_center().gap(6).children(|ui| {
        ui.heading(tr(l, "结果", "Result", "結果"));
        ui.spacer();
        if ui
            .button(tr(l, "复制", "Copy", "コピー"))
            .outline()
            .disabled(w.output.is_empty())
            .clicked()
        {
            ui.copy_text(&w.output)
        }
    });
    if !w.error.is_empty() {
        ui.text(&w.error);
    }
    ui.textarea(&mut w.output)
        .mono()
        .read_only()
        .w_fill()
        .h(170);
}

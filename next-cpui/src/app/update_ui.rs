use super::*;
use crate::services::update;
enum ResultJob {
    Checked(Option<update::Verified>),
    Downloaded(update::Prepared),
}
pub(super) struct UpdateUi {
    task: Option<Task<ResultJob>>,
    available: Option<update::Verified>,
    prepared: Option<update::Prepared>,
    next: Instant,
    status: String,
    #[cfg(target_os = "macos")]
    confirm_restart: bool,
    #[cfg(target_os = "macos")]
    restart_requested: bool,
}
impl Default for UpdateUi {
    fn default() -> Self {
        Self {
            task: None,
            available: None,
            prepared: None,
            next: Instant::now() + Duration::from_secs(15),
            status: String::new(),
            #[cfg(target_os = "macos")]
            confirm_restart: false,
            #[cfg(target_os = "macos")]
            restart_requested: false,
        }
    }
}
impl UpdateUi {
    #[cfg(target_os = "macos")]
    pub fn take_restart_request(&mut self) -> Option<update::Prepared> {
        if !std::mem::take(&mut self.restart_requested)
            || self.task.is_some()
            || !update::configured()
        {
            return None;
        }
        self.prepared
            .as_ref()
            .filter(|p| p.package_validated)
            .cloned()
    }
    #[cfg(target_os = "macos")]
    pub fn restart_status(&mut self, status: String) {
        self.status = status;
    }
    pub fn cancel_if_active(&self) -> bool {
        if let Some(task) = &self.task {
            task.cancel();
            true
        } else {
            false
        }
    }
    fn check(&mut self, store: Store) {
        if self.task.is_some() || !update::configured() {
            return;
        }
        self.available = None;
        self.prepared = None;
        self.status.clear();
        self.next = Instant::now() + Duration::from_secs(24 * 3600);
        self.task = Some(Task::spawn(move |c, p| {
            update::check(store, c, p).map(ResultJob::Checked)
        }));
    }
    fn download(&mut self, store: Store) {
        if self.task.is_some() {
            return;
        }
        if let Some(v) = self.available.clone() {
            self.status.clear();
            self.task = Some(Task::spawn(move |c, p| {
                update::download(store, v, c, p).map(ResultJob::Downloaded)
            }));
        }
    }
    pub fn poll(&mut self, ui: &mut Ui<'_>, settings: &Settings, store: &Store, readonly: bool) {
        if let Some(result) = self.task.as_ref().and_then(Task::poll) {
            self.task = None;
            match result {
                Ok(ResultJob::Checked(Some(v))) => {
                    self.available = Some(v);
                    self.status = tr(
                        settings.language,
                        "发现已验签的新版本",
                        "Verified new release available",
                        "署名検証済みの更新があります",
                    )
                    .into();
                    if settings.silent_download_updates {
                        self.download(store.clone());
                    }
                }
                Ok(ResultJob::Checked(None)) => {
                    self.status = tr(
                        settings.language,
                        "当前已是最新受信版本",
                        "Current trusted version is up to date",
                        "最新の信頼済みバージョンです",
                    )
                    .into()
                }
                Ok(ResultJob::Downloaded(v)) => {
                    self.status=tr(settings.language,"安装包已完整验签、校验大小与 SHA-256；安装重启需要明确确认。","Package verified against the signed identity, size and SHA-256. Installation and restart require explicit confirmation.","署名、サイズ、SHA-256 を検証済み。更新と再起動には明示的な確認が必要です。").into();
                    self.prepared = Some(v);
                }
                Err(e) => self.status = e,
            }
        }
        if self.task.is_none()
            && update::configured()
            && !readonly
            && settings.auto_check_updates
            && Instant::now() >= self.next
        {
            self.check(store.clone());
        }
        if self.task.is_some() {
            ui.request_repaint_after(Duration::from_millis(125));
        } else if update::configured() && !readonly && settings.auto_check_updates {
            ui.request_repaint_after(self.next.saturating_duration_since(Instant::now()));
        }
    }
    pub fn show(
        &mut self,
        ui: &mut Ui<'_>,
        settings: &mut Settings,
        store: &Store,
        readonly: bool,
    ) {
        let l = settings.language;
        let configured = update::configured();
        ui.card().children(|ui|{
            ui.heading(tr(l,"独立签名更新","Independent signed updates","独立した署名付き更新"));
            ui.text(tr(l,"只信任专属 CPUI 的 Ed25519 根密钥与稳定通道；不接收其他产品版本。安装重启须明确确认。","Only the independent CPUI Ed25519 root and stable channel are trusted. Installation and restart require explicit confirmation.","CPUI 専用 Ed25519 と安定チャンネルのみ。インストールと再起動は明示的な確認が必要です。")).muted();
            if !configured{ui.badge(tr(l,"尚未配置生产信任根","Production trust root not configured","本番信頼ルート未構成"));ui.text(tr(l,"在配置独立公钥前，不会访问更新服务器。","The updater does not contact the server until the independent public key is provisioned.","専用公開鍵を構成するまでは通信しません。")).muted();}
            if !readonly{
                ui.checkbox(&mut settings.auto_check_updates,tr(l,"自动检查版本（信任根启用后）","Auto-check (once trust is enabled)","自動確認（信頼ルート有効化後）"));
                ui.checkbox(&mut settings.silent_download_updates,tr(l,"静默下载已验签安装包","Silently download verified packages","署名済みパッケージを自動取得"));
            }
            let busy=self.task.is_some();
            ui.row().gap(6).children(|ui|{
                if ui.button(tr(l,"检查新版","Check for updates","更新を確認")).primary().disabled(!configured||busy).clicked(){self.check(store.clone());}
                if busy&&ui.button(tr(l,"取消","Cancel","中止")).outline().clicked(){self.cancel_if_active();}
            });
            if let Some(task)=&self.task{ui.progress(task.progress() as f64/100.).w_fill();}
            if let Some(v)=&self.available{
                ui.heading(format!("v{} · {:.1} MiB",v.version(),v.size() as f64/(1024.*1024.)));
                ui.text(format!("{} · {:?}",v.name(),v.kind())).muted();
                if !v.notes().is_empty(){ui.scroll().h(96).w_fill().children(|ui|{ui.text(v.notes());});}
                if self.prepared.is_none()&&ui.button(tr(l,"下载已验签安装包","Download signed package","署名済みパッケージを取得")).outline().disabled(busy).clicked(){self.download(store.clone());}
            }
            if let Some(v)=&self.prepared{
                ui.text(format!("v{} · {}",v.verified.version(),v.path.display())).mono();
                if v.package_validated { ui.badge(tr(l,"macOS 包结构、身份与平台签名已复核","macOS package structure, identity and platform seal verified","macOS パッケージ構造と識別情報・署名を検証済み")); }
                if ui.button(tr(l,"复制已验证文件路径","Copy verified package path","検証済みパスをコピー")).outline().clicked(){ui.copy_text(v.path.display());}
                #[cfg(target_os="macos")]
                if configured&&v.package_validated&&!readonly&&!busy{
                    ui.text(tr(l,"支持用户目录中的正常安装与默认资料路径。其他安装方式请手动更新。","Automatic restart is supported for a normal installation in your home directory and the default profile. Other locations require manual installation.","ホーム内の通常インストールと既定プロファイルのみ対応。その他は手動更新してください。")).muted();
                    if !self.confirm_restart{
                        if ui.button(tr(l,"重启安装更新…","Restart to install…","再起動して更新…")).primary().clicked(){self.confirm_restart=true;}
                    }else{
                        ui.text(tr(l,"先保存随手记和 JSON 草稿，结束本地任务。未保存的临时工具内容将在退出时丢失。启动失败会恢复原应用和资料。","Save notes and JSON drafts and finish all jobs. Unsaved temporary tool content will be lost on quit. Failed startup restores the previous app and profile.","メモと JSON 下書きを保存し、処理を終了してください。未保存の一時データは終了時に失われます。起動失敗時は旧アプリと資料を復元します。")).muted();
                        ui.row().gap(6).children(|ui|{
                            if ui.button(tr(l,"确认重启安装","Confirm restart and install","更新の再起動を確認")).primary().clicked(){self.restart_requested=true;self.confirm_restart=false;}
                            if ui.button(tr(l,"取消","Cancel","中止")).outline().clicked(){self.confirm_restart=false;}
                        });
                    }
                }
                #[cfg(not(target_os="macos"))]
                ui.text(tr(l,"此安装格式请手动安装已验证的安装包，不自动替换。","This installation format requires a manual upgrade with the verified package.","この形式は検証済みパッケージを手動でインストールしてください。")).muted();
            }
            if !self.status.is_empty(){ui.text(&self.status).muted();}
        });
    }
}

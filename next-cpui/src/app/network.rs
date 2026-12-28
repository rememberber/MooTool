use super::*;
use crate::services::{
    credential,
    http::{self, HttpDraft, HttpResult, Prepared},
    task::Task,
};
use zeroize::{Zeroize, Zeroizing};

pub(super) struct HttpUi {
    draft: HttpDraft,
    curl: String,
    credential_alias: String,
    credential_secret: String,
    credential_task: Option<Task<()>>,
    delete_pending: Option<(credential::CredentialRef, String)>,
    credential_deleting: bool,
    prepared: Option<(HttpDraft, String, Prepared)>,
    task: Option<Task<HttpResult>>,
    result: Option<HttpResult>,
    message: String,
}
impl HttpUi {
    pub(super) fn new() -> Self {
        Self {
            draft: HttpDraft::fresh(),
            curl: String::new(),
            credential_alias: String::new(),
            credential_secret: String::new(),
            credential_task: None,
            delete_pending: None,
            credential_deleting: false,
            prepared: None,
            task: None,
            result: None,
            message: String::new(),
        }
    }
    #[cfg(target_os = "macos")]
    pub(super) fn update_busy(&self) -> bool {
        self.task.is_some() || self.credential_task.is_some() || self.delete_pending.is_some()
    }
    pub(super) fn cancel_if_active(&mut self) -> bool {
        if let Some(task) = &self.task {
            task.cancel();
            return true;
        }
        self.credential_task.is_some()
    }
    pub(super) fn poll(&mut self, ui: &mut Ui<'_>) {
        if let Some(result) = self.task.as_ref().and_then(Task::poll) {
            self.task = None;
            match result {
                Ok(r) => {
                    self.result = Some(r);
                    self.message.clear()
                }
                Err(e) => {
                    self.message = e;
                    self.result = None
                }
            }
        }
        if let Some(result) = self.credential_task.as_ref().and_then(Task::poll) {
            self.credential_task = None;
            self.message = match result {
                Ok(()) => {
                    if self.credential_deleting {
                        "Credential deleted.".into()
                    } else {
                        "Credential saved in OS secure storage.".into()
                    }
                }
                Err(e) => e,
            };
        }
        if self.task.is_some() || self.credential_task.is_some() {
            ui.request_repaint_after(Duration::from_millis(75))
        }
    }
    pub(super) fn show(&mut self, ui: &mut Ui<'_>, l: Language) {
        ui.title(Tool::Http.name(l));
        ui.text(tr(l,"仅明确点击发送时才联网。无自动跳转、重试、历史或 Cookie 日志；请求和响应仅保留在本次会话。","Network access only on explicit Send. No automatic redirects, retries, history or cookie logs; request/response remain in this session.","明示送信のみ通信。自動リダイレクト・再試行・履歴なし。通信内容はセッション内のみ。")).muted();
        ui.card().children(|ui|{
            ui.heading(tr(l,"请求","Request","リクエスト"));
            let mut method=self.draft.method.clone();
            let methods=["GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS"].map(|m|(m.to_owned(),m));
            ui.row().w_fill().items_center().gap(8).children(|ui|{
                ui.select(&mut method,&methods).w(112);
                ui.text_input(&mut self.draft.url).mono().w_fill().max_length(8192).placeholder("https://example.invalid/api");
            });
            self.draft.method=method;
            ui.checkbox(&mut self.draft.allow_plain_http,tr(l,"允许远程明文 HTTP（不要发送敏感信息）","Allow remote plaintext HTTP (do not send secrets)","平文 HTTP を許可（機密送信不可）"));
            ui.heading(tr(l,"查询参数 · name=value","Query parameters · name=value","クエリ · name=value"));
            ui.textarea(&mut self.draft.params).mono().w_fill().h(75).max_length(16384);
            ui.heading(tr(l,"请求头 · Name: Value","Headers · Name: Value","ヘッダー · Name: Value"));
            ui.textarea(&mut self.draft.headers).mono().w_fill().h(85).max_length(16384);
            ui.heading(tr(l,"正文 · 原始 UTF-8","Body · raw UTF-8","本文 · UTF-8"));
            ui.textarea(&mut self.draft.body).mono().w_fill().h(130).max_length(1048576);
            ui.heading(tr(l,"会话环境变量 · name=value","Session environment · name=value","環境変数 · name=value"));
            ui.text(tr(l,"用 ${name} 引用，仅内存；这里不要输入密钥。凭据请使用下方系统存储。","Use ${name}; values are in memory only. Do not enter secrets here; use secure storage below.","${name} で参照。メモリのみ。機密は下の安全なストレージへ。")).muted().text_sm();
            ui.textarea(&mut self.draft.environment).mono().w_fill().h(80).max_length(16384);
        });
        ui.card().children(|ui|{
            ui.heading(tr(l,"源站绑定 Bearer 凭据","Origin-bound Bearer credential","オリジン制限 Bearer 認証"));
            ui.text(tr(l,"别名与 HTTPS 源站绑定；只有发送时读取。系统存储失败不降级为明文。","Alias is bound to the HTTPS origin; read only when sending. No plaintext fallback.","別名と HTTPS オリジンを関連付け。送信時のみ読取。平文保存なし。")).muted().text_sm();
            if !credential::available(){ui.text(tr(l,"此平台暂未实现持久化安全存储；不能保存凭据。","Persistent secure storage is not supported on this platform yet.","この環境では永続的な安全保存は未対応。")).muted();}
            ui.text_input(&mut self.credential_alias).w_fill().max_length(64).placeholder(tr(l,"凭据别名（可选）","Credential alias (optional)","認証の別名（任意）"));
            ui.text_input(&mut self.credential_secret).password().w_fill().max_length(4096).placeholder(tr(l,"新 Bearer Token（显式保存）","New Bearer token (explicit save)","新規トークン（明示保存）"));
            let origin=http::prepare(&self.draft).ok().map(|p|p.origin());
            if let Some(origin)=&origin{ui.text(format!("Origin: {origin}")).text_sm();}
            if ui.button(tr(l,"保存 / 更新此源站凭据","Save / replace credential for this origin","このオリジンの認証を保存・更新")).outline().disabled(!credential::available()||self.credential_secret.is_empty()||self.credential_task.is_some()||self.task.is_some()).clicked(){
                match origin.as_deref().ok_or_else(||"Prepare a valid HTTPS URL first".into()).and_then(|o|credential::CredentialRef::new(o,&self.credential_alias)){
                    Ok(reference)=>{self.credential_deleting=false;let token=Zeroizing::new(std::mem::take(&mut self.credential_secret));self.credential_task=Some(Task::spawn(move|c,_|{c.check()?;credential::save(&reference,token)}));self.message.clear()}
                    Err(e)=>{self.message=e;self.credential_secret.zeroize();self.credential_secret.clear()}
                }
            }
        });
        ui.card().children(|ui| {
            if ui
                .button(tr(
                    l,
                    "删除指定源站凭据…",
                    "Delete this origin credential…",
                    "この認証を削除…",
                ))
                .outline()
                .disabled(
                    !credential::available()
                        || self.credential_alias.is_empty()
                        || self.credential_task.is_some()
                        || self.task.is_some(),
                )
                .clicked()
            {
                match http::prepare(&self.draft).and_then(|p| {
                    credential::CredentialRef::new(&p.origin(), &self.credential_alias)
                }) {
                    Ok(r) => {
                        self.delete_pending = Some((r, self.credential_alias.clone()));
                        self.message.clear()
                    }
                    Err(e) => self.message = e,
                }
            }
            if let Some((reference, alias)) = &self.delete_pending {
                ui.text(format!("{} · {}", reference.origin(), alias));
                let mut confirm = false;
                let mut cancel = false;
                ui.row().gap(8).children(|ui| {
                    confirm = ui
                        .button(tr(
                            l,
                            "确认删除凭据",
                            "Confirm credential deletion",
                            "削除を確認",
                        ))
                        .outline()
                        .clicked();
                    cancel = ui.button(tr(l, "取消", "Cancel", "取消")).ghost().clicked();
                });
                if cancel {
                    self.delete_pending = None;
                } else if confirm && let Some((r, _)) = self.delete_pending.take() {
                    self.credential_deleting = true;
                    self.credential_task = Some(Task::spawn(move |c, _| {
                        c.check()?;
                        credential::delete(&r)
                    }));
                }
            }
        });
        ui.card().children(|ui| {
            ui.heading(tr(
                l,
                "cURL 导入（纯解析）",
                "cURL import (parse only)",
                "cURL インポート（解析のみ）",
            ));
            ui.textarea(&mut self.curl)
                .mono()
                .w_fill()
                .h(90)
                .max_length(1048576)
                .placeholder("curl -X GET https://example.invalid/api");
            if ui
                .button(tr(
                    l,
                    "导入，不执行",
                    "Import without executing",
                    "実行せずにインポート",
                ))
                .outline()
                .disabled(self.task.is_some())
                .clicked()
            {
                match http::import_curl(&self.curl) {
                    Ok(d) => {
                        self.draft = d;
                        self.prepared = None;
                        self.credential_alias.clear();
                        self.curl.zeroize();
                        self.curl.clear();
                        self.message.clear()
                    }
                    Err(e) => self.message = e,
                }
            }
        });
        // Freeze the exact request at preview time; any change invalidates it.
        if self.prepared.as_ref().is_some_and(|(draft, alias, _)| {
            draft != &self.draft || alias != &self.credential_alias
        }) {
            self.prepared = None;
        }
        ui.row().gap(8).items_center().children(|ui|{
            if ui.button(tr(l,"检查并预览","Check and preview","検証・プレビュー")).outline().disabled(self.task.is_some()).clicked(){
                match http::prepare(&self.draft){
                    Ok(p)=>{
                        let alias=self.credential_alias.clone();
                        if !alias.is_empty()&&(credential::CredentialRef::new(&p.origin(),&alias).is_err()||!credential::available()){
                            self.prepared=None;self.message="Credential alias requires supported OS storage and an HTTPS origin.".into();
                        }else{self.prepared=Some((self.draft.clone(),alias,p));self.message.clear();}
                    },Err(e)=>{self.prepared=None;self.message=e;}
                }
            }
            if ui.button(tr(l,"发送已预览请求","Send previewed request","プレビュー済みリクエストを送信")).primary().disabled(self.prepared.is_none()||self.task.is_some()||self.credential_task.is_some()).clicked()
                && let Some((_,alias,request))=self.prepared.take(){
                self.result=None;self.message.clear();
                self.task=Some(Task::spawn(move|c,p|{
                    c.check()?;
                    let request=if alias.is_empty(){request}else{let r=credential::CredentialRef::new(&request.origin(),&alias)?;let token=credential::load(&r)?;request.with_bearer(r.origin(),&token)?};
                    http::execute(request,c,p)
                }));
            }
            if let Some(task)=&self.task{
                ui.text(format!("{}%",task.progress()));
                if ui.button(tr(l,"取消","Cancel","取消")).outline().clicked(){task.cancel();}
            }
        });
        if let Some((_, alias, preview)) = &self.prepared {
            ui.card().children(|ui| {
                ui.heading(tr(
                    l,
                    "请求预览 · 敏感值已隐藏",
                    "Request preview · values hidden",
                    "プレビュー · 値は非表示",
                ));
                ui.text(preview.preview()).muted();
                if !alias.is_empty() {
                    ui.text(tr(
                        l,
                        "发送时将读取绑定源站的 Bearer 凭据。",
                        "The origin-bound Bearer credential will be read on Send.",
                        "送信時にオリジン関連の認証を読み取ります。",
                    ));
                }
            });
        }
        if !self.message.is_empty() {
            ui.text(&self.message);
        }
        if let Some(result) = &mut self.result {
            ui.card().children(|ui| {
                ui.heading(format!(
                    "HTTP {} · {} B · {} ms",
                    result.status, result.bytes, result.elapsed_ms
                ));
                ui.text(tr(
                    l,
                    "响应内容仅供本次会话查看。",
                    "Response contents are session-only.",
                    "レスポンスはセッション内のみ。",
                ))
                .muted();
                ui.textarea(&mut result.headers)
                    .mono()
                    .w_fill()
                    .h(100)
                    .read_only();
                ui.textarea(&mut result.body)
                    .mono()
                    .w_fill()
                    .h(250)
                    .read_only();
                if ui
                    .button(tr(l, "复制响应正文", "Copy response body", "本文をコピー"))
                    .outline()
                    .clicked()
                {
                    ui.copy_text(&result.body)
                }
            });
        }
    }
}

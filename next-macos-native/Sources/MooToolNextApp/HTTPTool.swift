import AppKit
import SwiftUI
import MooToolNextCore

struct HTTPTool: View {
    @Bindable var draft: ToolDraft
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @State private var requestTab: HTTPRequestTab = .params
    @State private var responseTab: HTTPResponseTab = .body
    @State private var pretty = true
    @State private var formattedResponse = ""
    @State private var formattedSource = ""
    @State private var sheet: RequestSheet?
    @State private var prepared: PreparedHTTP?
    @State private var libraryOpen = true
    @State private var workspaceWidth: CGFloat = 850
    @State private var collectionSearch = ""
    @State private var forgetLegacy = false
    @State private var confirmCurlCopy = false
    private enum RequestSheet: String, Identifiable { case curl, library, save, credential, preview; var id: String { rawValue } }
    private struct PreparedHTTP {
        let snapshot: DraftRecord
        let request: URLRequest
        let origin: NativeHTTPOrigin
        let proxy: NetworkProxySettings
        let revision: Int
        let restoreGeneration: Int
    }
    private func tr(_ zh: String, _ en: String, _ ja: String) -> String {
        switch language { case .zhCN: zh; case .enUS: en; case .jaJP: ja }
    }
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    private func locf(_ key: String, _ arguments: CVarArg...) -> String {
        String(format: AppLocalization.string(key, language: language), arguments: arguments)
    }
    private func option<Value>(_ keyPath: WritableKeyPath<HTTPOptions, Value>) -> Binding<Value> {
        Binding(get: { (draft.http ?? HTTPOptions())[keyPath: keyPath] }, set: { value in var options = draft.http ?? HTTPOptions(); options[keyPath: keyPath] = value; draft.http = options })
    }
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Picker(loc("http.method"), selection: $draft.mode) {
                    ForEach(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"], id: \.self) { Text($0) }
                }.labelsHidden().frame(width: 88)
                TextField("https://example.invalid/api", text: $draft.option)
                    .textFieldStyle(.roundedBorder).onSubmit(prepareRequest)
                    .accessibilityIdentifier("http.url")
                if let alias = draft.http?.credentialAlias, !alias.isEmpty {
                    Image(systemName: "key").foregroundStyle(.secondary).help(tr("已选凭据别名", "Credential alias selected", "資格情報エイリアスを選択済み"))
                }
                if draft.busy { ProgressView().controlSize(.small) }
            }.padding(.horizontal, NativeVisualStyle.workspaceInset).frame(height: NativeVisualStyle.toolbarHeight).disabled(draft.busy)
            Divider()
            GeometryReader { geometry in
                let wide = geometry.size.width >= 930
                Group {
                    if wide && libraryOpen {
                        SystemPersistedSplit(toolID: "http", paneIndex: 1, defaultLeading: 205, minLeading: 175, maxLeading: 300, minTrailing: 650) {
                            collectionPane.disabled(draft.busy)
                        } trailing: {
                            httpEditors
                        }
                    } else { httpEditors }
                }.onChange(of: geometry.size.width, initial: true) { _, width in workspaceWidth = width }
            }
            Divider()
            HStack(spacing: 7) {
                Image(systemName: draft.error == nil ? "checkmark.circle" : "exclamationmark.circle").foregroundStyle(draft.error == nil ? Color.secondary : .red)
                Text(draft.error ?? (draft.status.isEmpty ? tr("待审阅请求", "Ready to review request", "リクエスト確認可能") : draft.status))
                    .foregroundStyle(draft.error == nil ? Color.secondary : .red).lineLimit(2).textSelection(.enabled)
                Spacer(minLength: 4)
                Text(tr("请求/响应仅本次会话", "Request/response stay in session", "リクエスト・応答はセッション内")).foregroundStyle(.secondary).lineLimit(1)
            }.font(NativeVisualStyle.auxiliary).padding(.horizontal, NativeVisualStyle.workspaceInset).frame(minHeight: NativeVisualStyle.statusHeight)
        }
        .background(Color(nsColor: .textBackgroundColor))
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    if workspaceWidth >= 930 { libraryOpen.toggle() } else { sheet = .library }
                } label: { Label(loc("http.collection"), systemImage: "sidebar.left") }
                    .help(loc("http.openCollection")).disabled(draft.busy)
            }
            ToolbarItem(placement: .primaryAction) {
                if draft.busy {
                    Button { draft.httpTask?.cancel() } label: { Label(loc("http.cancelRequest"), systemImage: "stop.circle") }.jsonAcceptanceControl("http.cancel")
                } else {
                    Button { prepareRequest() } label: { Label(tr("审阅请求", "Review request", "リクエストを確認"), systemImage: "paperplane.fill") }
                        .buttonStyle(.borderedProminent).keyboardShortcut(.return, modifiers: .command)
                        .disabled(draft.option.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).jsonAcceptanceControl("http.review")
                }
            }
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Toggle(tr("跟随同源 GET/HEAD 跳转", "Follow same-origin GET/HEAD redirects", "同一オリジン GET/HEAD のリダイレクト"), isOn: option(\.followRedirects))
                    Toggle(tr("允许远程明文 HTTP（禁用敏感头）", "Allow remote plaintext HTTP (no sensitive headers)", "リモート平文HTTPを許可（機密ヘッダーなし）"),
                           isOn: Binding(get: { draft.http?.allowPlainHTTP ?? false }, set: { v in var o = draft.http ?? HTTPOptions(); o.allowPlainHTTP = v; draft.http = o }))
                    Toggle(tr("本次会话记录脱敏状态历史", "Record redacted status history for this session", "このセッションの状態のみ記録"),
                           isOn: Binding(get: { draft.http?.recordMetadataHistory ?? false }, set: { v in var o = draft.http ?? HTTPOptions(); o.recordMetadataHistory = v; draft.http = o }))
                    Picker(loc("http.timeout"), selection: option(\.timeout)) {
                        ForEach(Array(Set([5.0, 10, 30, 60, 120, draft.http?.timeout ?? 30])).sorted(), id: \.self) { Text("\($0.formatted()) s").tag($0) }
                    }
                    Divider()
                    Button(tr("HTTPS 安全凭据", "HTTPS credentials", "HTTPS 資格情報"), systemImage: "key") { sheet = .credential }
                    Button(loc("http.importCurl"), systemImage: "square.and.arrow.down") { sheet = .curl }
                    Button(loc("http.copyCurl"), systemImage: "doc.on.doc") { confirmCurlCopy = true }
                    Button(loc("http.saveToCollection"), systemImage: "folder.badge.plus") { sheet = .save }
                    Button(loc("http.openCollection"), systemImage: "folder") { sheet = .library }
                    Button(loc("http.newRequest"), systemImage: "plus") { prepared = nil; draft.apply(DraftRecord()); draft.mode = "GET" }
                    if store.hasLegacyHTTPDraft {
                        Divider()
                        Button(tr("忘记旧版持久化草稿", "Forget legacy persisted draft", "旧保存下書きを消去"), role: .destructive) { forgetLegacy = true }
                    }
                } label: { Label(loc("http.menuHelp"), systemImage: "ellipsis.circle") }
                    .disabled(draft.busy)
            }
        }
        .onAppear { if draft.mode.isEmpty { draft.mode = "GET" } }
        .task(id: draft.output) {
            let output = draft.output
            guard output.utf8.count <= 1024 * 1024 else { formattedResponse = ""; formattedSource = ""; return }
            let formatted = await Task.detached { (try? TextServices.json(output)) ?? output }.value
            guard !Task.isCancelled else { return }; formattedResponse = formatted; formattedSource = output
        }
        .sheet(item: $sheet, onDismiss: { prepared = nil }) { item in
            switch item {
            case .curl: CurlImportSheet { imported in draft.apply(imported); requestTab = imported.input.isEmpty ? .params : .body; draft.status = loc("http.status.importedCurl") }.environment(\.appLanguage, language)
            case .library: HTTPRequestLibrary { draft.apply($0) }.environment(store).environment(\.appLanguage, language)
            case .save: SaveHTTPRequestSheet(draft: draft.record).environment(store).environment(\.appLanguage, language)
            case .credential: HTTPCredentialSheet(url: draft.option, selectedAlias: draft.http?.credentialAlias ?? "") { alias in
                var options = draft.http ?? HTTPOptions(); options.credentialAlias = alias; draft.http = options
            }.environment(\.appLanguage, language)
            case .preview:
                if let prepared { previewSheet(prepared) }
            }
        }
        .confirmationDialog(tr("复制 cURL 可能含请求秘密；不导出系统存储的凭据或跳转选项。", "Copy literal cURL? It may contain request secrets. Stored credentials and redirect options are not exported.", "cURL は機密値を含む可能性があります。保存資格情報とリダイレクト設定は出力しません。"), isPresented: $confirmCurlCopy) {
            Button(loc("http.copyCurl")) {
                do { FilePanels.copy(try CurlCommand.export(draft.record, language: language)); draft.status = loc("http.status.copiedCurl") } catch { draft.error = error.localizedDescription }
            }
            Button(loc("common.cancel"), role: .cancel) {}
        }
        .confirmationDialog(tr("停止保留旧实验版自动保存的HTTP草稿？当前正文仍在内存，已有集合和历史不受影响。", "Forget the old automatically persisted HTTP draft? The current session, saved collections and existing history are retained.", "旧版の保存下書きを消去しますか？現在のセッション・コレクション・履歴は保持します。"), isPresented: $forgetLegacy) {
            Button(tr("忘记旧草稿", "Forget old draft", "旧下書きを消去"), role: .destructive) { store.forgetLegacyHTTPDraft() }
            Button(loc("common.cancel"), role: .cancel) {}
        }
    }
    private var collectionPane: some View {
        VStack(alignment: .leading, spacing: 0) {
            TextField(loc("http.library.search"), text: $collectionSearch)
                .textFieldStyle(.roundedBorder).padding(9)
            let items = store.httpRequests.filter { item in collectionSearch.isEmpty ||
                [item.name, item.collection, HTTPPrivacy.safeURL(item.draft.option, originOnly: true)].contains { $0.localizedCaseInsensitiveContains(collectionSearch) } }
            List {
                ForEach(Array(Set(items.map(\.collection))).sorted(), id: \.self) { group in
                    Section(group) {
                        ForEach(items.filter { $0.collection == group }.sorted { $0.modified > $1.modified }) { item in
                            Button {
                                prepared = nil; draft.apply(item.draft)
                            } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(item.name).lineLimit(1)
                                    Text(item.draft.mode + " " + HTTPPrivacy.safeURL(item.draft.option, originOnly: true))
                                        .font(.caption2.monospaced()).foregroundStyle(.secondary).lineLimit(1)
                                }
                            }.buttonStyle(.plain).jsonAcceptanceControl("http.collection." + item.id.uuidString)
                        }
                    }
                }
            }.listStyle(.sidebar)
            HStack { Button { sheet = .save } label: { Label(loc("http.saveRequest"), systemImage: "plus") }; Spacer() }
                .buttonStyle(.borderless).padding(9)
        }.background(Color(nsColor: .controlBackgroundColor))
    }
    private var httpEditors: some View {
        GeometryReader { geometry in
            if geometry.size.width >= 630 {
                SystemPersistedSplit(toolID: "http", defaultLeading: 420, minLeading: 270, maxLeading: 900) {
                    requestPane.disabled(draft.busy)
                } trailing: { responsePane }
            } else {
                VSplitView { requestPane.disabled(draft.busy).frame(minHeight: 220); responsePane.frame(minHeight: 180) }
            }
        }
    }
    private func previewSheet(_ value: PreparedHTTP) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(tr("确认发送 HTTP 请求", "Confirm HTTP request", "HTTP リクエストを送信")).font(.title2.bold())
            Text(value.snapshot.mode + "  " + (value.request.url?.absoluteString ?? "")).font(.system(.body, design: .monospaced)).textSelection(.enabled)
            Text((try? HTTPPrivacy.summary(value.request)) ?? "").foregroundStyle(.secondary).textSelection(.enabled)
            if let alias = value.snapshot.http?.credentialAlias, !alias.isEmpty {
                Label(tr("将从钥匙串读取此 HTTPS 源站的选定别名", "Read the selected exact HTTPS-origin Keychain alias", "同一HTTPSオリジンの資格情報を読取"), systemImage: "lock.shield")
                Text(alias).font(.caption)
            }
            if value.proxy.enabled && !value.origin.literalLoopback {
                Text(tr("代理：", "Proxy: ", "プロキシ：") + value.proxy.host + ":" + String(value.proxy.port))
            } else { Text(tr("直接连接（回环请求不走代理）", "Direct connection (loopback bypasses proxy)", "直接接続（ループバックはプロキシなし）")).foregroundStyle(.secondary) }
            if value.origin.scheme == "http" && !value.origin.literalLoopback {
                Label(tr("明文 HTTP：请求内容在传输中可被读取，确认不包含隐私或秘密。", "Plain HTTP: request data is readable in transit. Confirm it contains no private data or secrets.", "平文HTTP：機密情報を含まないことを確認してください。"), systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange)
            }
            Text(tr("此请求已冻结。不会自动重试；仅在启用时跟随最多五次同源 GET/HEAD 跳转。响应不会自动保存。", "The request is frozen. No automatic retries. Up to five exact-origin GET/HEAD redirects only when enabled. Responses are not automatically saved.", "リクエストは固定済み。再試行なし、明示時のみ同一オリジンGET/HEADリダイレクト。応答は自動保存されません。")).font(.caption).foregroundStyle(.secondary)
            HStack {
                Button(loc("common.cancel")) { sheet = nil; prepared = nil }.keyboardShortcut(.cancelAction)
                Spacer()
                Button(loc("tool.send")) { sendConfirmed(value) }.buttonStyle(.borderedProminent).jsonAcceptanceControl("http.confirm")
            }
        }.padding(24).frame(minWidth: 500, idealWidth: 560)
    }
    private var requestPane: some View {
        VStack(spacing: 10) {
            HStack { Text(AppLocalization.string("http.request", language: language)).font(.headline); Spacer(); Button(AppLocalization.string("http.importCurlShort", language: language)) { sheet = .curl }.controlSize(.small) }
            Picker(loc("http.requestSections"), selection: $requestTab) { ForEach(HTTPRequestTab.allCases) { tab in Text(tab.title(language: language)).tag(tab) } }.pickerStyle(.segmented).labelsHidden()
            Group {
                switch requestTab {
                case .params: HTTPFieldsEditor(fields: option(\.params), descriptionKey: "http.params.description", keyHintKey: "http.params.name")
                case .cookies: HTTPFieldsEditor(fields: option(\.cookies), descriptionKey: "http.cookies.description", keyHintKey: "http.cookies.name", sensitiveValues: true)
                case .headers: EditorPane(title: loc("http.headers.editorTitle"), text: $draft.secondary)
                case .body:
                    VStack(spacing: 10) {
                        Picker(loc("http.bodyKindLabel"), selection: option(\.bodyKind)) { ForEach(HTTPBodyKind.allCases, id: \.self) { Text($0.title(language: language)).tag($0) } }
                        if ["GET", "HEAD"].contains(draft.mode) { Text(locf("http.getNoBody", draft.mode)).font(.caption).foregroundStyle(.secondary) }
                        Group {
                            switch draft.http?.bodyKind ?? .raw {
                            case .none: ContentUnavailableView(loc("http.body.none.title"), systemImage: "doc", description: Text(loc("http.body.none.description")))
                            case .form: HTTPFieldsEditor(fields: option(\.form), descriptionKey: "http.form.description", keyHintKey: "http.form.name")
                            case .multipart: HTTPMultipartEditor(parts: option(\.multipart))
                            case .raw, .json: EditorPane(title: loc("http.body.editorTitle"), text: $draft.input, syntax: draft.http?.bodyKind == .json)
                            }
                        }.disabled(["GET", "HEAD"].contains(draft.mode))
                    }
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }.padding(10)
    }
    private var responsePane: some View {
        VStack(spacing: 10) {
            HStack {
                Text(AppLocalization.string("http.response", language: language)).font(.headline); Spacer()
                if let result = draft.httpResult {
                    Text("\(result.status)").font(.system(.caption, design: .monospaced).bold()).foregroundStyle(result.status >= 400 ? Color.red : result.status >= 300 ? .orange : .green)
                    Text("\(Int(result.elapsed * 1000)) ms · \(ByteCountFormatter.string(fromByteCount: Int64(result.bytes), countStyle: .file))").font(.caption).foregroundStyle(.secondary)
                }
            }.frame(height: 22)
            HStack(spacing: 8) {
                Picker(loc("http.responseSections"), selection: $responseTab) { ForEach(HTTPResponseTab.allCases) { tab in Text(tab.title(language: language)).tag(tab) } }.pickerStyle(.segmented).labelsHidden()
                if responseTab == .body { Toggle(isOn: $pretty) { Image(systemName: "text.alignleft") }.toggleStyle(.button).help(AppLocalization.string("http.prettyJson", language: language)) }
            }
            let full = responseText
            let preview = String(full.prefix(1_048_576))
            VStack(spacing: 0) {
                HStack {
                    Text(responseTab.title(language: language)).font(NativeVisualStyle.panelTitle)
                    if full.utf8.count > preview.utf8.count { Text(tr("预览已截断", "Preview truncated", "プレビューを省略")).font(.caption).foregroundStyle(.secondary) }
                    Spacer()
                    Text(ByteCountFormatter.string(fromByteCount: Int64(full.utf8.count), countStyle: .file)).font(.caption2.monospaced()).foregroundStyle(.secondary)
                    NativeToolbarButton(title: loc("editor.copy"), symbol: "doc.on.doc") { FilePanels.copy(full) }.disabled(full.isEmpty)
                    NativeToolbarButton(title: loc("editor.export"), symbol: "square.and.arrow.up") { FilePanels.saveText(full) }.disabled(full.isEmpty)
                }.padding(.horizontal, 12).frame(height: NativeVisualStyle.paneHeaderHeight)
                Divider()
                CodeEditor(text: .constant(preview), editable: false, syntax: responseTab == .body && full.utf8.count <= 1024 * 1024)
            }.background(Color(nsColor: .textBackgroundColor))
            if let result = draft.httpResult { Text(HTTPPrivacy.safeURL(result.url, originOnly: true)).font(.system(size: 10, design: .monospaced)).foregroundStyle(.secondary).lineLimit(1) }
        }.padding(10)
    }
    private var responseText: String {
        switch responseTab {
        case .headers: return draft.httpResult?.headers ?? ""
        case .cookies: return draft.httpResult?.cookies ?? ""
        case .body: return pretty && formattedSource == draft.output ? formattedResponse : draft.output
        }
    }
    private func prepareRequest() {
        guard !draft.busy else { return }
        let snapshot = draft.record, revision = draft.editorRevision, generation = store.editorRestoreGeneration
        let proxy = NetworkProxySettings.configured(defaults: nativeDefaults), lang = language
        let id = UUID(); draft.httpOperationID = id; draft.busy = true; draft.error = nil
        draft.status = tr("正在冻结请求预览", "Preparing frozen request preview", "リクエストのプレビューを準備中")
        draft.httpTask = Task {
            defer { if draft.httpOperationID == id { draft.busy = false; draft.httpTask = nil; draft.httpOperationID = nil } }
            do {
                let request = try await Task.detached { try NetworkServices.request(snapshot, language: lang) }.value
                try Task.checkCancellation()
                let origin = try HTTPPrivacy.checkTransport(request, allowPlainHTTP: snapshot.http?.allowPlainHTTP == true)
                guard snapshot.http?.credentialAlias?.isEmpty != false || origin.scheme == "https" else { throw ToolError("Stored credentials require HTTPS.") }
                guard draft.httpOperationID == id, draft.record == snapshot, draft.editorRevision == revision,
                      store.editorRestoreGeneration == generation else { return }
                prepared = PreparedHTTP(snapshot: snapshot, request: request, origin: origin, proxy: proxy, revision: revision, restoreGeneration: generation)
                draft.status = tr("请审阅请求", "Review the request", "リクエストを確認してください")
                sheet = .preview
            } catch { if draft.httpOperationID == id { if Task.isCancelled { draft.status = loc("http.status.cancelled") } else { draft.error = error.localizedDescription } } }
        }
    }
    private func sendConfirmed(_ value: PreparedHTTP) {
        guard !draft.busy, draft.record == value.snapshot, draft.editorRevision == value.revision,
              store.editorRestoreGeneration == value.restoreGeneration else {
            sheet = nil; prepared = nil; draft.error = tr("请求已变化，请重新审阅。", "Request changed; review it again.", "リクエストが変更されました。再確認してください。"); return
        }
        sheet = nil; prepared = nil
        let id = UUID(); draft.httpOperationID = id; draft.busy = true; draft.error = nil
        draft.status = loc("http.status.requesting")
        let lang = language
        draft.httpTask = Task {
            defer { if draft.httpOperationID == id { draft.busy = false; draft.httpTask = nil; draft.httpOperationID = nil } }
            do {
                let (request, proxy) = try await Task.detached {
                    let credentials = KeychainNativeCredentials()
                    let request = try HTTPPrivacy.authorize(value.request, alias: value.snapshot.http?.credentialAlias, credentials: credentials)
                    let proxy = value.origin.literalLoopback ? NetworkProxySettings() : try value.proxy.resolvingCredentials(credentials)
                    return (request, proxy)
                }.value
                try Task.checkCancellation()
                let response = try await NetworkServices.send(request, followRedirects: value.snapshot.http?.followRedirects ?? false,
                    allowPlainHTTP: value.snapshot.http?.allowPlainHTTP == true, proxy: proxy, language: lang)
                try Task.checkCancellation()
                guard draft.httpOperationID == id, draft.editorRevision == value.revision,
                      store.editorRestoreGeneration == value.restoreGeneration else { return }
                draft.status = "HTTP \(response.status) · \(Int(response.elapsed * 1000)) ms · \(response.bytes) bytes"
                draft.output = response.body; draft.httpResult = response.metadata
                var completed = value.snapshot; completed.httpResult = response.metadata
                store.record("http", snapshot: completed)
            } catch {
                if draft.httpOperationID == id {
                    if Task.isCancelled || error is CancellationError { draft.status = loc("http.status.cancelled") }
                    else { draft.error = error.localizedDescription }
                }
            }
        }
    }

}

struct HTTPMultipartEditor: View {
    @Binding var parts: [HTTPMultipartPart]
    @Environment(\.appLanguage) private var language
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    private func locf(_ key: String, _ arguments: CVarArg...) -> String {
        String(format: AppLocalization.string(key, language: language), arguments: arguments)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(loc("http.multipart.description")).font(.caption).foregroundStyle(.secondary)
            ScrollView {
                LazyVStack(spacing: 8) {
                    ForEach($parts) { $part in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 7) {
                                Toggle(loc("http.enabled"), isOn: $part.enabled).labelsHidden().toggleStyle(.checkbox)
                                TextField(loc("http.multipart.fieldName"), text: $part.name).accessibilityLabel(loc("http.multipart.fieldName"))
                                Picker(loc("http.multipart.type"), selection: $part.isFile) { Text(loc("http.multipart.typeText")).tag(false); Text(loc("http.multipart.typeFile")).tag(true) }.labelsHidden().frame(width: 72)
                                Button { parts.removeAll { $0.id == part.id } } label: { Image(systemName: "minus.circle") }.buttonStyle(.borderless)
                            }
                            if part.isFile {
                                HStack {
                                    Text(part.filePath.isEmpty ? loc("http.multipart.noFile") : (part.filePath as NSString).lastPathComponent).lineLimit(1).foregroundStyle(part.filePath.isEmpty ? .secondary : .primary)
                                    Spacer()
                                    Button(loc("http.multipart.chooseFile")) { chooseFile(for: $part) }
                                }.font(.system(size: 12, design: .monospaced))
                            } else {
                                TextField(loc("http.multipart.textValue"), text: $part.value).textFieldStyle(.roundedBorder).font(.system(size: 12, design: .monospaced))
                            }
                        }.padding(8).background(.quaternary.opacity(0.25), in: RoundedRectangle(cornerRadius: 8))
                    }
                }.padding(1)
            }
            HStack {
                Button { parts.append(HTTPMultipartPart()) } label: { Label(loc("http.multipart.addField"), systemImage: "plus") }.disabled(parts.count >= 1000)
                Spacer()
                Text(locf("http.activeCount", HTTPMultipartBuilder.active(parts).count)).foregroundStyle(.secondary)
            }.font(.caption)
        }.padding(10).background(Color(nsColor: .textBackgroundColor))
    }
    private func chooseFile(for part: Binding<HTTPMultipartPart>) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.begin { response in
            guard response == .OK, let url = panel.url else { return }
            part.wrappedValue.filePath = url.path
            part.wrappedValue.isFile = true
        }
    }
}

struct HTTPFieldsEditor: View {
    @Binding var fields: [HTTPField]
    let descriptionKey: String
    let keyHintKey: String
    var sensitiveValues = false
    @State private var revealValues = false
    @Environment(\.appLanguage) private var language
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    private func locf(_ key: String, _ arguments: CVarArg...) -> String {
        String(format: AppLocalization.string(key, language: language), arguments: arguments)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(loc(descriptionKey)).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Spacer()
                if sensitiveValues {
                    Button { revealValues.toggle() } label: { Image(systemName: revealValues ? "eye.slash" : "eye") }.buttonStyle(.borderless)
                }
            }
            ScrollView {
                LazyVStack(spacing: 8) {
                    ForEach($fields) { $field in
                        HStack(spacing: 7) {
                            Toggle(loc("http.enabled"), isOn: $field.enabled).labelsHidden().toggleStyle(.checkbox)
                            TextField(loc(keyHintKey), text: $field.name).accessibilityLabel(loc(keyHintKey))
                            if sensitiveValues && !revealValues { SecureField(loc("http.value"), text: $field.value).accessibilityLabel(loc("http.value")) }
                            else { TextField(loc("http.value"), text: $field.value).accessibilityLabel(loc("http.value")) }
                            Button { fields.removeAll { $0.id == field.id } } label: { Image(systemName: "minus.circle") }.buttonStyle(.borderless).help(loc("http.deleteRow"))
                        }.textFieldStyle(.roundedBorder).font(.system(size: 12, design: .monospaced))
                    }
                }.padding(1)
            }
            HStack { Button { fields.append(HTTPField()) } label: { Label(loc("http.addRow"), systemImage: "plus") }.disabled(fields.count >= 1000); Spacer(); Text(locf("http.activeCount", HTTPFields.active(fields).count)).foregroundStyle(.secondary) }.font(.caption)
        }.padding(10).background(Color(nsColor: .textBackgroundColor))
    }
}

private struct CurlImportSheet: View {
    let onImport: (DraftRecord) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.appLanguage) private var language
    @State private var command = ""
    @State private var error: String?
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(loc("http.importCurl")).font(.title2.bold())
            Text(loc("http.curlImport.help")).foregroundStyle(.secondary)
            EditorPane(title: loc("http.curlEditor"), text: $command)
            if let error { Text(error).font(.caption).foregroundStyle(.red).textSelection(.enabled) }
            HStack { Button(loc("common.cancel")) { dismiss() }.keyboardShortcut(.cancelAction); Spacer(); Button(loc("tool.import")) { do { let value = try CurlCommand.parse(command, language: language); onImport(value); dismiss() } catch { self.error = error.localizedDescription } }.buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction).disabled(command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
        }.padding(24).frame(width: 660, height: 460)
    }
}

private struct SaveHTTPRequestSheet: View {
    let draft: DraftRecord
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.appLanguage) private var language
    @State private var name = ""
    @State private var collection = ""
    @State private var replaceID: UUID?
    @State private var includeValues = false
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    private var existing: SavedHTTPRequest? { store.httpRequests.first { $0.name == name.trimmingCharacters(in: .whitespacesAndNewlines) && $0.collection == normalizedCollection } }
    private var normalizedCollection: String { collection.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? loc("http.collection.default") : collection.trimmingCharacters(in: .whitespacesAndNewlines) }
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(loc("http.save.title")).font(.title2.bold())
            TextField(loc("http.save.name"), text: $name)
            HStack { TextField(loc("http.save.collection"), text: $collection); Menu { ForEach(Array(Set(store.httpRequests.map(\.collection))).sorted(), id: \.self) { value in Button(value) { collection = value } } } label: { Image(systemName: "folder") } }
            Toggle(language == .zhCN ? "同时保存非认证参数值和正文（可能包含私密内容）" : language == .jaJP ? "認証以外の値と本文も保存（機密を含む場合あり）" : "Also save non-auth values and body (may contain private data)", isOn: $includeValues)
            Text(language == .zhCN ? "默认仅保存请求模板；不保存凭据、Cookie、附件路径和响应。旧收藏不会被自动修改。" : language == .jaJP ? "既定ではテンプレートのみ。資格情報、Cookie、添付パス、応答は保存しません。" : "By default save a request template only; no credentials, cookies, attachment paths or response. Existing collections are unchanged.").font(.caption).foregroundStyle(.secondary)
            HStack { Button(loc("common.cancel")) { dismiss() }.keyboardShortcut(.cancelAction); Spacer(); Button(existing == nil ? loc("tool.save") : loc("http.save.replaceButton")) { if let existing { replaceID = existing.id } else { save() } }.buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction).disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
        }.textFieldStyle(.roundedBorder).padding(24).frame(width: 420)
        .onAppear {
            if collection.isEmpty { collection = loc("http.collection.default") }
            if name.isEmpty { name = URL(string: draft.option)?.host ?? loc("http.untitled") }
        }
        .confirmationDialog(loc("http.replace.confirm"), isPresented: Binding(get: { replaceID != nil }, set: { if !$0 { replaceID = nil } }), presenting: replaceID) { id in Button(loc("common.replace"), role: .destructive) { save(replacing: id) } }
    }
    private func save(replacing id: UUID? = nil) {
        var value = SavedHTTPRequest(name: name.trimmingCharacters(in: .whitespacesAndNewlines), collection: normalizedCollection, draft: HTTPPrivacy.collectionTemplate(draft, includeValues: includeValues))
        if let id, let index = store.httpRequests.firstIndex(where: { $0.id == id }) { value.id = id; store.httpRequests[index] = value }
        else { store.httpRequests.append(value) }
        store.saveNow(); dismiss()
    }
}

private struct HTTPRequestLibrary: View {
    let onOpen: (DraftRecord) -> Void
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.appLanguage) private var language
    @State private var search = ""
    @State private var deleting: UUID?
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    private var matches: [SavedHTTPRequest] { store.httpRequests.filter { search.isEmpty || [$0.name, $0.collection, $0.draft.option].contains { $0.localizedCaseInsensitiveContains(search) } } }
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack { Text(loc("http.collection")).font(.title2.bold()); Spacer(); Button(loc("common.done")) { dismiss() }.keyboardShortcut(.cancelAction) }
            TextField(loc("http.library.search"), text: $search).textFieldStyle(.roundedBorder)
            List {
                ForEach(Array(Set(matches.map(\.collection))).sorted(), id: \.self) { collection in
                    Section(collection) {
                        ForEach(matches.filter { $0.collection == collection }.sorted { $0.modified > $1.modified }) { item in
                            HStack(spacing: 12) {
                                Text(item.draft.mode.isEmpty ? "GET" : item.draft.mode).font(.system(.caption, design: .monospaced).bold()).foregroundStyle(.tint).frame(width: 54)
                                VStack(alignment: .leading, spacing: 4) { Text(item.name).fontWeight(.medium); Text(HTTPPrivacy.safeURL(item.draft.option, originOnly: true)).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                                Spacer()
                                Button(loc("http.library.open")) { onOpen(item.draft); dismiss() }
                                Button { deleting = item.id } label: { Image(systemName: "trash") }.help(loc("http.library.deleteHelp"))
                            }.padding(.vertical, 5)
                        }
                    }
                }
            }.overlay { if matches.isEmpty { ContentUnavailableView(loc("http.library.emptyTitle"), systemImage: "folder", description: Text(search.isEmpty ? loc("http.library.empty") : loc("http.library.emptySearch"))) } }
        }.padding(22).frame(width: 700, height: 480)
        .confirmationDialog(loc("http.library.deleteConfirm"), isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { id in Button(loc("common.delete"), role: .destructive) { store.httpRequests.removeAll { $0.id == id }; store.saveNow(); deleting = nil } }
    }
}

private struct HTTPCredentialSheet: View {
    let url: String
    let selectedAlias: String
    let onSelect: (String?) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.appLanguage) private var language
    @State private var alias = ""
    @State private var token = ""
    @State private var notice = ""
    @State private var busy = false
    @State private var confirmDelete = false
    private func tr(_ zh: String, _ en: String, _ ja: String) -> String { switch language { case .zhCN: zh; case .enUS: en; case .jaJP: ja } }
    private var origin: NativeHTTPOrigin? {
        guard let uri = URL(string: url), let origin = try? NativeHTTPOrigin(uri), origin.scheme == "https" else { return nil }
        return origin
    }
    private var validAlias: Bool { !alias.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && origin != nil }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(tr("HTTPS 安全凭据", "HTTPS credentials", "HTTPS 資格情報")).font(.title2.bold())
            Text(origin?.value ?? tr("请先输入有效 HTTPS URL", "Enter a valid HTTPS URL first", "有効な HTTPS URL を入力してください")).foregroundStyle(.secondary)
            TextField(tr("别名", "Alias", "エイリアス"), text: $alias)
            SecureField(tr("新 Bearer token（明确保存）", "New Bearer token (explicit save)", "新しい Bearer token（明示保存）"), text: $token)
            Text(tr("仅保存到此产品的系统钥匙串条目，绑定精确 HTTPS 源站和别名；不会保存明文或查找其它条目。", "Stored only in the product's exact HTTPS-origin and alias Keychain item; no plaintext fallback or search of other items.", "同一HTTPSオリジンとエイリアスに対応するシステム資格情報のみ保存。平文や他項目へのフォールバックなし。")).font(.caption).foregroundStyle(.secondary)
            if !notice.isEmpty { Text(notice).font(.caption).textSelection(.enabled) }
            HStack {
                Button(tr("清除选用别名", "Clear selection", "選択解除")) { onSelect(nil); dismiss() }
                Button(tr("删除该钥匙串条目", "Delete this item", "この項目を削除"), role: .destructive) { confirmDelete = true }.disabled(!validAlias || busy)
                Spacer()
                Button(tr("使用别名", "Use alias", "エイリアスを使用")) { onSelect(alias.trimmingCharacters(in: .whitespacesAndNewlines)); dismiss() }.disabled(!validAlias || busy)
                Button(tr("保存 / 更新", "Save / update", "保存 / 更新")) { save() }.buttonStyle(.borderedProminent).disabled(!validAlias || token.isEmpty || busy)
            }.controlSize(.small)
        }.textFieldStyle(.roundedBorder).padding(24).frame(width: 560)
        .onAppear { alias = selectedAlias }
        .confirmationDialog(tr("确认删除所选 HTTPS 源站的此唯一凭据？", "Delete the single credential for this exact HTTPS origin and alias?", "このオリジンの資格情報を削除しますか？"), isPresented: $confirmDelete) {
            Button(tr("删除", "Delete", "削除"), role: .destructive) { delete() }
        }
    }
    private func save() {
        guard let origin else { return }
        let name = alias.trimmingCharacters(in: .whitespacesAndNewlines), value = token
        token = ""; busy = true
        Task {
            defer { busy = false }
            do {
                try await Task.detached {
                    let ref = try NativeCredentialReference.bearer(origin: origin, alias: name)
                    guard value.utf8.count <= 4096, !value.isEmpty, value.unicodeScalars.allSatisfy({ $0.value >= 33 && $0.value <= 126 }) else { throw ToolError("Invalid Bearer token.") }
                    try KeychainNativeCredentials().save(value, for: ref)
                }.value
                onSelect(name); dismiss()
            } catch { notice = error.localizedDescription }
        }
    }
    private func delete() {
        guard let origin else { return }; let name = alias.trimmingCharacters(in: .whitespacesAndNewlines); busy = true
        Task {
            defer { busy = false }
            do {
                try await Task.detached { try KeychainNativeCredentials().delete(NativeCredentialReference.bearer(origin: origin, alias: name)) }.value
                if selectedAlias == name { onSelect(nil) }; dismiss()
            } catch { notice = error.localizedDescription }
        }
    }
}

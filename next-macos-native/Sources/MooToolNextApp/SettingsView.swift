import SwiftUI
import MooToolNextCore

private enum SettingsCategory: String, CaseIterable, Identifiable {
    case sidebar, appearance, navigation, editor, shortcuts, proxy, vault, backup, migration, updates, about
    var id: String { rawValue }
    func title(language: AppLanguage) -> String {
        switch self {
        case .navigation: switch language { case .zhCN: "工作区"; case .enUS: "Workspaces"; case .jaJP: "ワークスペース" }
        case .editor: switch language { case .zhCN: "编辑器"; case .enUS: "Editor"; case .jaJP: "エディター" }
        case .updates: switch language { case .zhCN: "软件更新"; case .enUS: "Software Update"; case .jaJP: "ソフトウェアアップデート" }
        default: AppLocalization.string("settings.category.\(rawValue)", language: language)
        }
    }
    var symbol: String {
        switch self {
        case .sidebar: return "gearshape"
        case .navigation: return "sidebar.left"
        case .editor: return "text.alignleft"
        case .updates: return "arrow.triangle.2.circlepath"
        case .proxy: return "network"
        case .appearance: return "paintbrush"
        case .vault: return "arrow.triangle.branch"
        case .migration: return "arrow.down.doc"
        case .backup: return "externaldrive"
        case .shortcuts: return "command"
        case .about: return "info.circle"
        }
    }
}

struct SettingsView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @AppStorage("appearance", store: nativeDefaults) private var appearance = "system"
    @AppStorage("editorSize", store: nativeDefaults) private var editorSize = 13.0
    @AppStorage("wrapLines", store: nativeDefaults) private var wrapLines = true
    @AppStorage("vaultAutoCommit", store: nativeDefaults) private var vaultAutoCommit = true
    @AppStorage("vaultAutoCommitIdleSeconds", store: nativeDefaults) private var vaultAutoCommitIdleSeconds = 30
    @AppStorage("vaultAutoCommitInactiveSeconds", store: nativeDefaults) private var vaultAutoCommitInactiveSeconds = 120
    @AppStorage("vaultAutoPullMinutes", store: nativeDefaults) private var vaultAutoPullMinutes = 0
    @AppStorage("network.proxyEnabled", store: nativeDefaults) private var proxyEnabled = false
    @AppStorage("network.proxyHost", store: nativeDefaults) private var proxyHost = ""
    @AppStorage("network.proxyPort", store: nativeDefaults) private var proxyPort = 8080
    @AppStorage("network.proxyUsername", store: nativeDefaults) private var proxyUsername = ""
    @State private var proxyPassword = ""
    @State private var proxyCredentialBusy = false
    @State private var proxyCredentialNotice = ""
    @State private var confirmLegacyProxyMigration = false
    @State private var confirmProxyDelete = false
    @AppStorage("general.trayEnabled", store: nativeDefaults) private var trayEnabled = true
    @AppStorage("general.closeBehavior", store: nativeDefaults) private var closeBehavior = "ask"
    @AppStorage("general.autoDownloadUpdates", store: nativeDefaults) private var autoDownloadUpdates = true
    @AppStorage("general.autoCheckUpdates", store: nativeDefaults) private var autoCheckUpdates = true
    @AppStorage("general.language", store: nativeDefaults) private var languageCode = "zh-CN"
    @AppStorage("shortcuts.search", store: nativeDefaults) private var shortcutSearch = "CommandOrControl+K"
    @AppStorage("shortcuts.settings", store: nativeDefaults) private var shortcutSettings = "CommandOrControl+,"
    @State private var category: SettingsCategory = .sidebar
    @State private var query = ""
    @State private var pendingBackup: WorkspaceSnapshot?
    @State private var confirmRestore = false
    @State private var forgetLegacyID: String?
    @State private var confirmForgetLegacy = false
    @State private var legacyNotice = ""
    @State private var backupBusy = false
    @State private var customGroupsOpen = false
    @State private var navigationToolsOpen = false
    @State private var migrationOpen = false

    private func saveProxyCredential(migrating: Bool) {
        let host = proxyHost, port = proxyPort, username = proxyUsername
        let value = migrating ? nativeDefaults.string(forKey: NetworkProxySettings.legacyPasswordKey) : proxyPassword
        guard let value else { proxyCredentialNotice = t("没有旧密码","No legacy password","旧パスワードなし"); return }
        proxyPassword = ""; proxyCredentialBusy = true
        Task {
            defer { proxyCredentialBusy = false }
            do {
                try await Task.detached {
                    let reference = try NativeCredentialReference.proxy(host: host, port: port, username: username)
                    try KeychainNativeCredentials().save(value, for: reference)
                }.value
                if migrating { nativeDefaults.removeObject(forKey: NetworkProxySettings.legacyPasswordKey) }
                proxyCredentialNotice = t("已保存至钥匙串","Saved in Keychain","キーチェーンに保存しました")
            } catch { proxyCredentialNotice = error.localizedDescription }
        }
    }
    private func deleteProxyCredential() {
        let host = proxyHost, port = proxyPort, username = proxyUsername
        proxyCredentialBusy = true
        Task {
            defer { proxyCredentialBusy = false }
            do {
                try await Task.detached {
                    try KeychainNativeCredentials().delete(NativeCredentialReference.proxy(host: host, port: port, username: username))
                }.value
                proxyCredentialNotice = t("该条目已删除","Credential deleted","資格情報を削除しました")
            } catch { proxyCredentialNotice = error.localizedDescription }
        }
    }
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    private func locf(_ key: String, _ arguments: CVarArg...) -> String {
        String(format: AppLocalization.string(key, language: language), arguments: arguments)
    }

    private func t(_ zh:String,_ en:String,_ ja:String)->String {
        switch language { case .zhCN: zh; case .enUS: en; case .jaJP: ja }
    }
    private func matches(_ item:SettingsCategory)->Bool {
        if query.isEmpty { return true }
        let keywords:[SettingsCategory:String] = [
            .sidebar:"language locale startup window tray close 语言 启动 窗口 言語 起動",
            .navigation:"sidebar favorites groups pinned recent width workspace 侧栏 收藏 分组 常用 最近 サイドバー",
            .editor:"font size wrap lines text note 字号 字体 换行 随手记 文字 フォント",
            .appearance:"light dark theme system 外观 主题 深色 浅色 テーマ",
            .shortcuts:"keyboard command shortcut 快捷键 キーボード",
            .proxy:"network proxy HTTP host port username password 网络 代理 プロキシ",
            .vault:"git repository vault sync 文档 Git 同步 リポジトリ",
            .backup:"data privacy backup restore export import 备份 数据 隐私 復元",
            .migration:"classic electron import migration 迁移 导入 移行",
            .updates:"update version download signing 更新 下载 签名 アップデート",
            .about:"project version license github 关于 版本 开源"
        ]
        return (item.title(language:language)+" "+(keywords[item] ?? "")).localizedCaseInsensitiveContains(query)
    }
    private func settingsRows(_ categories:[SettingsCategory]) -> some View {
        ForEach(categories.filter(matches)){ item in
            Label {
                Text(sidebarTitle(item)).lineLimit(1)
            } icon: {
                if item==category { Image(systemName:item.symbol) }
                else { Image(systemName:item.symbol).foregroundStyle(.tint) }
            }.tag(item).help(item.title(language:language))
        }
    }
    private func sidebarTitle(_ item:SettingsCategory)->String {
        switch item {
        case .updates:return t("更新","Updates","更新")
        case .vault:return t("文档库 Git","Document Git","文書 Git")
        case .backup:return t("备份","Backup","バックアップ")
        case .migration:return t("数据迁移","Migration","データ移行")
        case .proxy:return t("HTTP 代理","HTTP Proxy","HTTP プロキシ")
        default:return item.title(language:language)
        }
    }
    var body: some View {
        NavigationSplitView {
            List(selection:$category) {
                Section(t("应用","App","アプリ")) { settingsRows([.sidebar,.appearance,.navigation,.editor,.shortcuts]) }
                Section(t("数据与服务","Data & Services","データとサービス")) { settingsRows([.proxy,.vault,.backup,.migration]) }
                Section(t("软件","Software","ソフトウェア")) { settingsRows([.updates,.about]) }
            }.listStyle(.sidebar)
                .navigationSplitViewColumnWidth(min:165,ideal:196,max:250)
                .searchable(text:$query,placement:.sidebar,prompt:t("搜索设置","Search Settings","設定を検索"))
                .onChange(of:query) { _,_ in
                    guard !query.isEmpty, !matches(category), let first=SettingsCategory.allCases.first(where:matches) else { return }
                    category=first
                }
        } detail: {
            Group {
                if !query.isEmpty && !SettingsCategory.allCases.contains(where:matches) {
                    ContentUnavailableView.search(text:query)
                } else {
                    Form { detail }.formStyle(.grouped).frame(minWidth:360)
                        .navigationTitle(category.title(language:language))
                }
            }
        }
        .navigationSplitViewStyle(.balanced)
        .frame(minWidth:580,idealWidth:760,minHeight:470,idealHeight:600)
        .sheet(isPresented: $customGroupsOpen) { CustomGroupsSettings().environment(store).environment(\.appLanguage, language) }
        .sheet(isPresented: $navigationToolsOpen) { NavigationToolVisibilitySettings().environment(store).environment(\.appLanguage, language) }
        .sheet(isPresented: $migrationOpen) { MigrationSettingsPanel().environment(store).environment(\.appLanguage, language) }
        .confirmationDialog(t("确认当前代理主机、端口和用户名与旧密码对应？成功保存后移除旧明文。","Confirm the current proxy host, port and username match the legacy password. Remove plaintext only after successful storage.","現在のプロキシ識別情報が旧パスワードと一致しますか？保存成功後のみ平文を削除します。"), isPresented: $confirmLegacyProxyMigration) {
            Button(t("迁移","Migrate","移行")) { saveProxyCredential(migrating: true) }
            Button(loc("common.cancel"), role: .cancel) {}
        }
        .confirmationDialog(t("删除当前代理身份的唯一钥匙串条目？","Delete the single Keychain item for the current proxy identity?","現在のプロキシ資格情報を削除しますか？"), isPresented: $confirmProxyDelete) {
            Button(t("删除","Delete","削除"), role: .destructive) { deleteProxyCredential() }
            Button(loc("common.cancel"), role: .cancel) {}
        }
        .confirmationDialog(t("忘记该工具的旧版私密草稿和历史？","Forget this tool's legacy private draft and history?","このツールの旧版の非公開下書きと履歴を消去しますか？"), isPresented: $confirmForgetLegacy) {
            Button(t("忘记","Forget","消去"),role:.destructive){
                if let id=forgetLegacyID {
                    legacyNotice=store.forgetLegacyPrivateDraft(id) ?
                        t("已从当前工作区移除旧记录。","Legacy records removed from this workspace.","このワークスペースの旧記録を削除しました。") :
                        t("未能保存移除操作，旧记录仍保留。","Could not save the change; legacy records retained.","変更を保存できず、旧記録を保持しました。")
                }
                forgetLegacyID=nil
            }
            Button(loc("common.cancel"),role:.cancel){forgetLegacyID=nil}
        } message: {
            Text(t("不会修改原始文件、已导出的备份或已保存的文档，也不会删除当前界面中的编辑内容。","Original files, previous exports, saved documents and the current editor are unaffected.","元ファイル、以前のバックアップ、保存済み文書、現在の編集内容には影響しません。"))
        }
        .confirmationDialog(loc("settings.restore.title"), isPresented: $confirmRestore) {
            Button(loc("settings.restore.confirm")) {
                guard let value = pendingBackup else { return }
                do {
                    if store.persistenceBlocked { throw ToolError(loc("settings.error.workspaceBlocked")) }
                    let backup = store.repository.directory.appendingPathComponent("before-restore-\(UUID().uuidString).json")
                    try FileManager.default.createDirectory(at: store.repository.directory, withIntermediateDirectories: true)
                    try store.repository.backup(store.snapshot(), language: language).write(to: backup, options: .atomic)
                    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: backup.path)
                    let restored = try store.repository.installBackup(value, language: language)
                    store.restore(restored); store.saveNow(); pendingBackup = nil
                } catch { FilePanels.error(error) }
            }
        } message: {
            Text(locf(
                "settings.restore.message",
                pendingBackup?.documents.count ?? 0,
                pendingBackup?.noteAttachments?.count ?? 0,
                pendingBackup?.history.count ?? 0
            ))
        }
    }

    @ViewBuilder private var detail: some View {
        switch category {
        case .sidebar:
            Section(t("语言","Language","言語")) {
                Picker(loc("settings.language"), selection:$languageCode) {
                    Text("简体中文").tag("zh-CN"); Text("English").tag("en-US"); Text("日本語").tag("ja-JP")
                }
            }
            Section(t("桌面行为","Desktop behavior","デスクトップ動作")) {
                Toggle(loc("settings.trayEnabled"),isOn:$trayEnabled)
                    .onChange(of:trayEnabled) { _,_ in NotificationCenter.default.post(name:.menuBarTrayRefresh,object:nil) }
                Text(loc("settings.hint.tray")).font(.caption).foregroundStyle(.secondary)
                Picker(loc("settings.closeWindow"),selection:$closeBehavior) {
                    Text(loc("settings.close.ask")).tag("ask")
                    Text(loc("settings.close.hide")).tag("hide")
                    Text(loc("settings.close.quit")).tag("quit")
                }
                Text(t("选择关闭主窗口后继续在菜单栏运行，或退出应用。","Choose whether closing the main window keeps the app in the menu bar or quits it.","メインウインドウを閉じたとき、メニューバーに残すか終了するかを選択します。")).font(.caption).foregroundStyle(.secondary)
            }
        case .navigation:
            Section(t("侧边栏","Sidebar","サイドバー")) {
                LabeledContent(loc("settings.hiddenNavTools"),value:settingsCount(store.hiddenNavigationToolIds.count,emptyKey:"settings.none"))
                Button(loc("settings.manageHiddenNav")) { navigationToolsOpen=true }
                Toggle(loc("workbench.sidebar.iconsOnly"),isOn:Binding(get:{store.hideNavigationTitles},set:{store.hideNavigationTitles=$0;store.scheduleSave()}))
                LabeledContent(loc("settings.sidebarWidth"),value:"\(Int(store.sidebarWidth)) pt")
                Text(loc("settings.hint.sidebarWidth")).font(.caption).foregroundStyle(.secondary)
            }
            Section(t("工具库与工作区","Tool Library & Workspace","ツールライブラリとワークスペース")) {
                LabeledContent(loc("settings.customGroups"),value:settingsCount(store.customGroups.count,emptyKey:"settings.notConfigured"))
                Button(loc("settings.manageCustomGroups")) { customGroupsOpen=true }
                Toggle(loc("settings.showGroupSeparators"),isOn:Binding(get:{store.showNavigationSeparators},set:{store.showNavigationSeparators=$0;store.scheduleSave()}))
                Toggle(loc("settings.showRecent"),isOn:Binding(get:{store.showRecent},set:{store.showRecent=$0;store.scheduleSave()}))
            }
        case .updates:
            Section(t("检查与下载","Check & Download","確認とダウンロード")) {
                Toggle(loc("settings.autoCheckUpdates"),isOn:$autoCheckUpdates)
                Toggle(loc("settings.autoDownloadPref"),isOn:$autoDownloadUpdates)
                Text(t("目前仅检查发布页，独立签名下载将在后续版本加入。","Currently checks the release page only. Independently signed downloads are planned.","現在はリリースページの確認のみ。署名付きダウンロードは今後追加予定。"))
                    .font(.caption).foregroundStyle(.secondary)
                Button(loc("app.menu.checkUpdate")) { UpdateChecker.runManual() }
            }
        case .proxy:
            Section(SettingsCategory.proxy.title(language: language)) {
                Toggle(AppLocalization.string("settings.proxyEnabled", language: language), isOn: $proxyEnabled)
                TextField(AppLocalization.string("settings.host", language: language), text: $proxyHost).disabled(!proxyEnabled)
                Stepper(value: $proxyPort, in: 1...65535) { Text("\(AppLocalization.string("settings.port", language: language))：\(proxyPort)") }.disabled(!proxyEnabled)
                TextField(AppLocalization.string("settings.usernameOptional", language: language), text: $proxyUsername).disabled(!proxyEnabled)
                SecureField(t("新密码（不会自动保存）","New password (not autosaved)","新しいパスワード（自動保存なし）"), text: $proxyPassword).disabled(!proxyEnabled || proxyCredentialBusy)
                HStack {
                    Button(t("保存至钥匙串","Save to Keychain","キーチェーンに保存")) { saveProxyCredential(migrating: false) }
                        .disabled(!proxyEnabled || proxyUsername.isEmpty || proxyHost.isEmpty || proxyCredentialBusy)
                    Button(t("删除此代理凭据","Delete this proxy credential","この資格情報を削除"), role: .destructive) { confirmProxyDelete = true }
                        .disabled(!proxyEnabled || proxyUsername.isEmpty || proxyHost.isEmpty || proxyCredentialBusy)
                }
                if nativeDefaults.object(forKey: NetworkProxySettings.legacyPasswordKey) != nil {
                    Text(t("检测到旧版明文密码。不会自动读取并发送，请确认代理身份后迁移或更换。","A legacy plaintext password exists. It is not automatically used; confirm the proxy identity before migrating or replacing it.","旧版の平文パスワードが存在します。自動では使用せず、プロキシの識別を確認してください。")).font(.caption).foregroundStyle(.orange)
                    Button(t("确认迁移旧密码到钥匙串","Migrate legacy password to Keychain","旧パスワードをキーチェーンに移行")) { confirmLegacyProxyMigration = true }
                        .disabled(proxyHost.isEmpty || proxyUsername.isEmpty || proxyCredentialBusy)
                }
                if !proxyCredentialNotice.isEmpty { Text(proxyCredentialNotice).font(.caption).textSelection(.enabled) }
                Text(t("密码绑定代理主机、端口和用户名，保存成功才可使用；没有匹配条目则拒绝连接，不直接绕过代理。","Passwords are bound to proxy host, port and username. Missing matching credentials block the connection, without direct fallback.","パスワードはホスト、ポート、ユーザー名に結び付けられ、一致する資格情報がなければ接続を拒否します。")).font(.caption).foregroundStyle(.secondary)
                Text(loc("settings.hint.proxy")).font(.caption).foregroundStyle(.secondary)
            }
        case .appearance:
            Section(SettingsCategory.appearance.title(language: language)) {
                Picker(AppLocalization.string("settings.theme", language: language), selection: $appearance) {
                    Text(AppLocalization.string("settings.theme.system", language: language)).tag("system")
                    Text(AppLocalization.string("settings.theme.light", language: language)).tag("light")
                    Text(AppLocalization.string("settings.theme.dark", language: language)).tag("dark")
                }.pickerStyle(.segmented)
            }
        case .editor:
            Section(t("文本外观","Text appearance","テキストの外観")) {
                LabeledContent(loc("settings.editorFontSize")) {
                    HStack { Slider(value:$editorSize,in:11...22,step:1); Text("\(Int(editorSize)) pt").monospacedDigit() }
                }
                Toggle(loc("settings.wrapLines"),isOn:$wrapLines)
            }
        case .vault:
            Section(SettingsCategory.vault.title(language: language)) {
                Toggle(AppLocalization.string("settings.vaultAutoCommit", language: language), isOn: $vaultAutoCommit)
                Stepper(value: $vaultAutoCommitIdleSeconds, in: 5...3600, step: 5) {
                    Text(locf("settings.vault.idleCommit", vaultAutoCommitIdleSeconds))
                }.disabled(!vaultAutoCommit)
                Stepper(value: $vaultAutoCommitInactiveSeconds, in: 5...3600, step: 5) {
                    Text(locf("settings.vault.inactiveCommit", vaultAutoCommitInactiveSeconds))
                }.disabled(!vaultAutoCommit)
                Stepper(value: $vaultAutoPullMinutes, in: 0...1440, step: 5) {
                    Text(vaultAutoPullMinutes == 0 ? loc("settings.vault.autoPullOff") : locf("settings.vault.autoPullEvery", vaultAutoPullMinutes))
                }
                Text(loc("settings.hint.vaultGit")).font(.caption).foregroundStyle(.secondary)
            }
        case .migration:
            Section(SettingsCategory.migration.title(language: language)) {
                Button(AppLocalization.string("settings.importElectron", language: language)) { migrationOpen = true }
                Text(loc("settings.hint.migration")).font(.caption).foregroundStyle(.secondary)
            }
        case .shortcuts:
            Section(SettingsCategory.shortcuts.title(language: language)) {
                shortcutRow(AppLocalization.string("settings.shortcut.search", language: language), ElectronShortcutFormat.display(shortcutSearch))
                shortcutRow(AppLocalization.string("settings.shortcut.settings", language: language), ElectronShortcutFormat.display(shortcutSettings))
                shortcutRow(AppLocalization.string("settings.shortcut.saveVault", language: language), "⌘S")
                shortcutRow(AppLocalization.string("settings.shortcut.formatJson", language: language), "⌘↩")
                shortcutRow(AppLocalization.string("settings.shortcut.compareDiff", language: language), "⌘↩")
                shortcutRow(AppLocalization.string("settings.shortcut.formatTool", language: language), "⌘⇧F")
                shortcutRow(AppLocalization.string("settings.shortcut.findReplace", language: language), "⌘F")
                Text(loc("settings.hint.shortcuts")).font(.caption).foregroundStyle(.secondary)
            }
        case .backup:
            Section(SettingsCategory.backup.title(language: language)) {
                LabeledContent(AppLocalization.string("settings.productLine", language: language), value: "MooTool Next macOS Native")
                Text(store.repository.directory.path).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                HStack {
                    Button(AppLocalization.string("settings.showInFinder", language: language)) { try? FileManager.default.createDirectory(at: store.repository.directory, withIntermediateDirectories: true); NSWorkspace.shared.open(store.repository.directory) }
                    Button(AppLocalization.string("settings.exportBackup", language: language)) {
                        let snapshot = store.snapshotForBackup(), repository = store.repository; backupBusy = true
                        Task {
                            defer { backupBusy = false }
                            do {
                                let lang = language
                                let data = try await Task.detached { try repository.backup(snapshot, language: lang) }.value
                                FilePanels.save(data, name: "MooTool-Next-Native-backup.json")
                            } catch { FilePanels.error(error) }
                        }
                    }
                    Button(AppLocalization.string("settings.importBackup", language: language)) {
                        FilePanels.open(types: [.json]) { urls in
                            backupBusy = true
                            Task {
                                defer { backupBusy = false }
                                do {
                                    let lang = language
                                    pendingBackup = try await Task.detached {
                                        try WorkspaceRepository.readSnapshot(at: urls[0], language: lang)
                                    }.value
                                    confirmRestore = true
                                }
                                catch { FilePanels.error(error) }
                            }
                        }
                    }
                }.disabled(backupBusy)
                if backupBusy { ProgressView().controlSize(.small) }
                Text(loc("settings.hint.backup")).font(.caption).foregroundStyle(.secondary)
            }
            Section(t("私密临时工作区","Private temporary workspaces","非公開の一時ワークスペース")) {
                Text(t("网络诊断、硬件报告、翻译、二维码、图片和 PDF 的临时输入与结果默认仅驻留本次会话。旧实验版留存的内容不自动载入，也不随便携备份导出；明确保存的翻译历史除外。","Temporary network, hardware, translation, QR, image, PDF and crypto input/results stay in this session. Legacy experimental drafts are not reopened or exported in portable backups; intentionally saved translation history is included.","ネットワーク、ハードウェア、翻訳、QR、画像、PDF、暗号化の一時入力と結果はセッション内のみ。旧版の下書きは再表示・バックアップされません。明示的に保存した翻訳履歴は除きます。")).font(.caption).foregroundStyle(.secondary)
                ForEach(["net","hardware","translation","qrCode","image","pdf","crypto"],id:\.self){id in
                    if store.hasLegacyPrivateDraft(id) {
                        LabeledContent(Catalog.localizedTool(id,language:language).title) {
                            Button(t("忘记旧记录…","Forget legacy records…","旧記録を消去…")) {forgetLegacyID=id;confirmForgetLegacy=true}
                                .disabled(store.persistenceBlocked || backupBusy)
                        }
                    }
                }
                if !legacyNotice.isEmpty {Text(legacyNotice).font(.caption).foregroundStyle(.secondary)}
            }
        case .about:
            Section(SettingsCategory.about.title(language: language)) {
                LabeledContent(AppLocalization.string("settings.version", language: language), value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "Development")
                LabeledContent(AppLocalization.string("settings.tech", language: language), value: "SwiftUI · AppKit · macOS 14+")
                Link(AppLocalization.string("settings.viewProject", language: language), destination: URL(string: "https://github.com/rememberber/MooTool")!)
                Button(AppLocalization.string("app.menu.checkUpdate", language: language)) { UpdateChecker.runManual() }
                Text(loc("settings.hint.about")).font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private func shortcutRow(_ title: String, _ keys: String) -> some View {
        LabeledContent(title) { Text(keys).font(.body.monospaced()).foregroundStyle(.secondary) }
    }

    private func settingsCount(_ count: Int, emptyKey: String) -> String {
        if count == 0 { return AppLocalization.string(emptyKey, language: language) }
        switch language {
        case .enUS: return "\(count) item\(count == 1 ? "" : "s")"
        default:
            let unit = AppLocalization.string("settings.countUnit", language: language)
            return unit.isEmpty ? "\(count)" : "\(count) \(unit)"
        }
    }
}

import SwiftUI
import MooToolNextCore
import PDFKit

@main
struct MooToolNextApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @State private var store = AppStore(directory: nativeWorkspaceDirectory, trial: nativeTrialContext)
    @AppStorage("appearance", store: nativeDefaults) private var appearance = "system"
    @AppStorage("general.language", store: nativeDefaults) private var languageCode = "zh-CN"
    private var language: AppLanguage { AppLanguage.normalized(languageCode) }
    var scheme: ColorScheme? { appearance == "dark" ? .dark : appearance == "light" ? .light : nil }
    var body: some Scene {
        Window("MooTool Next Native", id: "main") {
            Group {
                if store.preparingUpdate { NativeRestartPreparingView(language:language) }
                else if store.persistenceBlocked || store.restoringWorkspace {WorkspaceUnavailableView(language:language,restoring:store.restoringWorkspace,retained:store.retainedRestoredOriginal,updateRecovery:store.updateRecoveryReports)}
                else if store.trialMode { Workbench().disabled(true).allowsHitTesting(false).overlay(alignment:.bottom) { NativeTrialPaintProbe { delegate.trialPainted(store: store) }.frame(width: 3,height: 3).padding(6) }.overlay(alignment:.top) { Text(language == .zhCN ? "正在验证更新，原资料保留" : language == .jaJP ? "更新を検証中・元データを保持" : "Verifying update · original data retained").font(.caption).padding(8).background(.regularMaterial,in:Capsule()).padding(8).allowsHitTesting(false) } }
                else if CommandLine.arguments.contains("--benchmark-startup") {
                    Workbench().overlay(alignment:.bottom) {
                        NativeTrialPaintProbe { delegate.benchmarkPainted(store:store) }.frame(width:3,height:3).padding(6).allowsHitTesting(false)
                    }
                }
                else {Workbench()}
            }.environment(store).environment(\.appLanguage, language).environment(\.locale, language.locale).preferredColorScheme(scheme)
                .background(MainWindowAccessor { delegate.attachMainWindow($0) })
                .onAppear {
                    delegate.attachStore(store)
                    if !store.persistenceBlocked && !store.trialMode{store.startVaultFilesystemWatcher();UpdateChecker.startMaintenance(store:store);UpdateChecker.runAutomaticIfEnabled(store:store)}
                    if store.trialMode && store.persistenceBlocked { exit(4) }
                }
        }
        .defaultSize(width: 1200, height: 800).windowStyle(.titleBar).windowToolbarStyle(.unified)
        .commands {
            CommandGroup(replacing: .appInfo) {
                Button(AppLocalization.string("app.menu.about", language: language)) {
                    guard !store.trialMode else { return }; NSApplication.shared.orderFrontStandardAboutPanel(options: [.applicationName: Product.name, .applicationVersion: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "Development", .credits: NSAttributedString(string: "MooTool · macOS 原生工具箱\n作者：Zhou Bo · MIT License")])
                }
            }
            CommandGroup(after: .newItem) { Button(AppLocalization.string("app.menu.searchTools", language: language)) { store.searchPresented = true }.keyboardShortcut("k").disabled(store.persistenceBlocked || store.restoringWorkspace || store.trialMode || store.preparingUpdate) }
            CommandGroup(replacing: .help) {
                Button(AppLocalization.string("app.menu.checkUpdate", language: language)) { UpdateChecker.runManual(store:store) }.disabled(store.persistenceBlocked || store.restoringWorkspace || store.trialMode || store.preparingUpdate)
            }
            CommandMenu(AppLocalization.string("app.menu.tools", language: language)) {
                ForEach(Catalog.localizedTools(language)) { tool in Button(tool.title) { store.select(tool.id) }.disabled(store.persistenceBlocked || store.restoringWorkspace || store.trialMode || store.preparingUpdate) }
            }
        }
        WindowGroup(AppLocalization.string("app.menu.tools", language: language), id: "tool", for: String.self) { $id in
            Group {
                if store.preparingUpdate{NativeRestartPreparingView(language:language)}
                else if store.persistenceBlocked || store.restoringWorkspace || store.trialMode{WorkspaceUnavailableView(language:language,restoring:store.restoringWorkspace,retained:store.retainedRestoredOriginal,updateRecovery:store.updateRecoveryReports)}
                else{ToolRouter(id:id ?? "json")}
            }.environment(store).environment(\.appLanguage, language).environment(\.locale, language.locale).preferredColorScheme(scheme)
                .navigationTitle(Catalog.localizedTool(id ?? "json", language: language).title)
                .frame(minWidth: 680, minHeight: 500)
        }.defaultSize(width: 1000, height: 730)
        Settings {
            Group {
                if store.preparingUpdate{NativeRestartPreparingView(language:language)}
                else if store.persistenceBlocked || store.restoringWorkspace || store.trialMode{WorkspaceUnavailableView(language:language,restoring:store.restoringWorkspace,retained:store.retainedRestoredOriginal,updateRecovery:store.updateRecoveryReports)}
                else{SettingsView()}
            }.environment(store).environment(\.appLanguage, language).environment(\.locale, language.locale).preferredColorScheme(scheme)
        }
    }
}

private struct NativeRestartPreparingView:View{
    let language:AppLanguage
    var body:some View{
        VStack(spacing:12){
            ProgressView().controlSize(.large)
            Text(language == .zhCN ? "正在验证重启更新" : language == .jaJP ? "再起動更新を検証中" : "Verifying restart update").font(.title2.weight(.semibold))
            Text(language == .zhCN ? "原应用与资料保留，此时暂不可编辑。" : language == .jaJP ? "元のアプリとデータを保持します。編集中断中です。" : "Original app and data are retained. Editing is temporarily paused.").foregroundStyle(.secondary)
        }.frame(maxWidth:.infinity,maxHeight:.infinity).padding(32)
    }
}

private struct WorkspaceUnavailableView:View {
    let language:AppLanguage
    var restoring=false
    var retained:URL?
    var updateRecovery:[NativeUpdateRecoveryReport]=[]
    private func tr(_ zh:String,_ en:String,_ ja:String)->String{switch language{case .zhCN:return zh;case .jaJP:return ja;default:return en}}
    var body:some View{
        VStack(spacing:12){
            if restoring {
                ProgressView().controlSize(.large)
                Text(tr("正在验证恢复候选","Verifying restore candidate","復元候補を検証中")).font(.title2.weight(.semibold))
                Text(tr("正在准备独立资料副本，原工作区保留不变。","Preparing an independent profile; the original remains intact.","独立した候補を準備中です。元データは変更しません。")).foregroundStyle(.secondary)
            }else if let retained{
                Image(systemName:"checkmark.shield").font(.system(size:44)).foregroundStyle(.secondary)
                Text(tr("资料恢复已准备完成","Restore ready to reopen","復元準備が完了しました")).font(.title2.weight(.semibold))
                Text(tr("原工作区完整保留在独立目录。退出此实例并重新打开 MooTool Native，即可使用恢复后的资料。","The entire previous workspace is retained separately. Quit this instance and reopen MooTool Native to use the restored profile.","旧ワークスペースは別の場所に保持されています。このインスタンスを終了してから MooTool Native を開き直してください。")).multilineTextAlignment(.center).foregroundStyle(.secondary).frame(maxWidth:440)
                Text(retained.path).font(.caption).textSelection(.enabled).lineLimit(3)
                Button(tr("退出此实例","Quit this instance","このインスタンスを終了")){NSApp.terminate(nil)}.buttonStyle(.borderedProminent)
            }else if !updateRecovery.isEmpty{
                Image(systemName:"lock.shield").font(.system(size:44)).foregroundStyle(.secondary)
                Text(tr("更新恢复待处理","Update recovery required","更新の復旧が必要")).font(.title2.weight(.semibold))
                Text(tr("未确认的事务已停止。旧应用、新应用和两份资料均保留；身份未能确认前不要移动、删除或覆盖它们。","An unconfirmed update is paused. Both app and profile copies are retained; do not move, delete or overwrite them until their identities are verified.","未確認の更新を停止しました。両方のアプリとデータを保持しています。識別が確認できるまでは移動、削除、上書きしないでください。")).multilineTextAlignment(.center).foregroundStyle(.secondary).frame(maxWidth:500)
                ScrollView{
                    VStack(alignment:.leading,spacing:6){
                        ForEach(updateRecovery,id:\.transaction){report in
                            ForEach(Array(report.paths.enumerated()),id:\.offset){index,path in
                                Text((index == 0 ? tr("当前应用","Active app","現在のアプリ") : index == 1 ? tr("保留应用","Retained app","保持したアプリ") : index == 2 ? tr("当前资料","Active profile","現在のデータ") : tr("保留资料","Retained profile","保持したデータ"))+": "+path.path).font(.caption).textSelection(.enabled)
                            }
                        }
                    }.frame(maxWidth:.infinity,alignment:.leading)
                }.frame(maxWidth:560,maxHeight:140)
                Button(tr("退出，保留全部副本","Quit, keep all copies","終了して全副本を保持")){NSApp.terminate(nil)}.buttonStyle(.borderedProminent)
            }else{
                Image(systemName:"lock.shield").font(.system(size:44)).foregroundStyle(.secondary)
                Text(tr("工作区暂不可用","Workspace unavailable","ワークスペースを使用できません")).font(.title2.weight(.semibold))
                Text(tr("工作区可能正由另一实例使用，或文件身份已变化。为保护原资料，此实例已暂停工作区读写。请关闭其他实例或解决资料问题后重新打开。","Another instance may own the workspace, or its file identity has changed. To protect existing data, this instance will not open or write workspace contents. Close the other instance or resolve the issue, then reopen.","別のインスタンスが使用中、またはファイル識別情報が変更されました。既存データを保護するため読み書きしません。他のインスタンスを終了するか、問題を解決してから開き直してください。")).multilineTextAlignment(.center).foregroundStyle(.secondary).frame(maxWidth:440)
                Button(tr("退出此实例","Quit this instance","このインスタンスを終了")){NSApp.terminate(nil)}.buttonStyle(.borderedProminent)
            }
        }.padding(32).frame(minWidth:480,minHeight:320)
    }
}

@MainActor final class AppDelegate: NSObject, NSApplicationDelegate {
    weak var store: AppStore?
    weak var mainWindow: NSWindow?
    var isQuitting = false
    private let menuTray = MenuBarTray()
    private var trialWatch: Task<Void,Never>?
    private var benchmarkReported = false
    func benchmarkPainted(store:AppStore) {
        guard CommandLine.arguments.contains("--benchmark-startup"),
              ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] != nil,
              !store.persistenceBlocked,!store.trialMode,!benchmarkReported else{return}
        benchmarkReported=true
        print("NATIVE_FIRST_PAINT");fflush(stdout)
        Task{@MainActor in
            try? await Task.sleep(for:.seconds(5))
            if let suite=Product.preferenceSuiteName(){nativeDefaults.removePersistentDomain(forName:suite)}
            exit(0)
        }
    }
    func attachStore(_ store: AppStore) {
        self.store = store
        if !store.persistenceBlocked && !store.trialMode && !CommandLine.arguments.contains(where:{$0.hasPrefix("--verify-") || $0=="--benchmark-startup" || $0=="--release-matrix"}){menuTray.attach(store:store)}
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        if nativeTrialContext != nil { NSApp.setActivationPolicy(.regular); NSApp.activate(ignoringOtherApps:true); return }
        let verifying=["--verify-bundle","--verify-lease-conflict","--verify-lease-available","--verify-restore-workspace","--verify-restore-reopened","--benchmark-startup","--release-matrix"].contains{CommandLine.arguments.contains($0)}
        NSApp.setActivationPolicy(verifying ? .accessory : .regular)
        if let url = AppResources.bundle.url(forResource: "AppIcon", withExtension: "icns") { NSApp.applicationIconImage = NSImage(contentsOf: url) }
        if !verifying{NSApp.activate(ignoringOtherApps: true)}
        if CommandLine.arguments.contains("--benchmark-startup"){
            Task{@MainActor in
                try? await Task.sleep(for:.seconds(12))
                if !benchmarkReported{fputs("Benchmark did not paint an ordered window.\n",stderr);exit(2)}
            }
            return
        }
        if ["--verify-lease-conflict","--verify-lease-available","--verify-restore-workspace","--verify-restore-reopened"].contains(where:{CommandLine.arguments.contains($0)}){
            Task{@MainActor in
                do{
                    try await Task.sleep(for:.milliseconds(650))
                    let directory=nativeWorkspaceDirectory,parent=directory.deletingLastPathComponent()
                    guard (parent.path.hasPrefix("/private/tmp/mootool-native-lease.") || parent.path.hasPrefix("/tmp/mootool-native-lease.")),directory.lastPathComponent=="workspace",
                          try Data(contentsOf:parent.appendingPathComponent("fixture-marker"))==Data("Native synthetic lease only".utf8),
                          let store else{throw ToolError("Lease verification requires isolated marker and store.")}
                    if CommandLine.arguments.contains("--verify-lease-conflict"){
                        guard store.persistenceBlocked,store.documents.isEmpty,store.error?.contains("Workspace is already open")==true else{throw ToolError("Competing workspace was opened or wrong protection reason.")}
                        var leaseDenied=false
                        do{try store.requireWorkspaceWrite()}catch{leaseDenied=true}
                        guard leaseDenied else{throw ToolError("Competing mutation permitted")}
                        var denied=false
                        do{_ = try store.createVaultDocument("quickNote",name:"SYNTHETIC DENIED",parent:nil)}catch{denied=true}
                        guard denied else{throw ToolError("Competing document creation permitted.")}
                        store.saveNow()
                        print("PASS: real competing AppStore blocked, document creation denied, save inhibited")
                    }else if CommandLine.arguments.contains("--verify-restore-workspace"){
                        guard !store.persistenceBlocked,store.selected=="json" else{throw ToolError("Original fixture unavailable.")}
                        var incoming=WorkspaceSnapshot();incoming.selectedTool="quickNote"
                        incoming.documents=[SavedDocument(toolID:"quickNote",title:"Restored synthetic note",content:"Synthetic restored content")]
                        let retained=try await store.restoreWorkspace(incoming,language:.enUS)
                        guard store.persistenceBlocked,store.retainedRestoredOriginal==retained,try WorkspaceRepository(directory:directory).load().selectedTool=="quickNote",
                              try WorkspaceRepository(directory:retained).load().selectedTool=="json",
                              try Data(contentsOf:retained.appendingPathComponent("unexported.txt"))==Data("Original retained fixture".utf8)
                        else{throw ToolError("Restore did not preserve original and freeze replaced app.")}
                        store.saveNow()
                        print("PASS: real AppStore prepares and atomically commits restored fixture, retains complete original, blocks stale writes")
                    }else if CommandLine.arguments.contains("--verify-restore-reopened"){
                        guard !store.persistenceBlocked,store.selected=="quickNote",store.documents.contains(where:{$0.title=="Restored synthetic note" && $0.content=="Synthetic restored content"})else{throw ToolError("Restored fixture failed to reopen.")}
                        try store.requireWorkspaceWrite()
                        print("PASS: real fresh AppStore reopens restored document")
                    }else{
                        guard !store.persistenceBlocked,store.selected=="json" else{throw ToolError("Released workspace failed to load.")}
                        try store.requireWorkspaceWrite()
                        print("PASS: real AppStore reopened original fixture after lease release")
                    }
                    exit(0)
                }catch{fputs("Lease verification failed: \(error)\n",stderr);exit(1)}
            };return
        }
        if CommandLine.arguments.contains("--verify-bundle") {
            guard Bundle.main.bundleIdentifier == Product.bundleID,
                  AppResources.bundle.bundleURL.path.hasPrefix(Bundle.main.bundleURL.path),
                  AppResources.bundle.url(forResource: "Brand", withExtension: "png") != nil,
                  JSONEngine.resources.bundleURL.path.hasPrefix(Bundle.main.bundleURL.path + "/"),
                  JSONEngine.workerURL.path.hasPrefix(Bundle.main.bundleURL.path + "/") else {
                fputs("Installed bundle identity/resources failed.\n", stderr); exit(1)
            }
            Task {
                do {
                    let result = try await JSONEngine.execute(JSONEngineRequest("compress", input: "{ \"standalone\": true }"))
                    guard result.value == "{\"standalone\":true}" else { throw ToolError("Bundled JSON helper returned an unexpected result.") }
                    var note = JSONEngineRequest("quickReplace", input: "a\nb"); note.path = "linesToComma"
                    guard try await JSONEngine.execute(note).value == "a,b" else { throw ToolError("Bundled note helper returned an unexpected result.") }
                    for type in [ReformatType.nginx, .java, .xml, .html] {
                        guard try await ReformatEngine.format(type.sample, type: type).contains("\n") else {
                            throw ToolError("Bundled \(type.title) formatter returned an unexpected result.")
                        }
                    }
                    let diff = try TextDiffEngine.compare("one\ntwo\n", "one\nthree\n")
                    guard diff.unified.contains("+three") && diff.changed == 1 else { throw ToolError("Bundled text diff returned an unexpected result.") }
                    guard let path = ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] else { throw ToolError("Bundle verification requires isolated test data.") }
                    let repository = WorkspaceRepository(directory: URL(fileURLWithPath: path))
                    let payload = try NoteImagePayload(data: NativeAttachmentAcceptance.fixture())
                    try repository.attachmentRepository.write(payload)
                    var snapshot = WorkspaceSnapshot(); snapshot.noteAttachments = [payload.attachment]
                    snapshot.documents = [SavedDocument(toolID: "quickNote", title: "独立附件.md", content: payload.attachment.markdown)]
                    let backup = try WorkspaceRepository.decode(repository.backup(snapshot))
                    let restored = WorkspaceRepository(directory: repository.directory.appendingPathComponent("restored-bundle-test"))
                    _ = try restored.installBackup(backup)
                    guard try restored.attachmentRepository.thumbnail(payload.attachment).width > 0 else { throw ToolError("Restored attachment cannot be decoded.") }
                    let image=try NativeMediaAcceptance.textFixture()
                    let recognized=try await PDFWorker.recognizeText(image,language:.english)
                    guard recognized.uppercased().contains("MOOTOOL LOCAL")else{throw ToolError("Bundled Vision OCR unexpectedly failed.")}
                    let qr=try LocalMedia.generateQR("MooTool isolated bundle",level:"M")
                    guard try await PDFWorker.recognizeQR(qr)==["MooTool isolated bundle"]else{throw ToolError("Bundled QR worker unexpectedly failed.")}
                    let pdf=try NativePDFAcceptance.fixture("bundle")
                    let compressed=try await PDFWorker.compress(pdf,request:.init(profile:.screenJPEG))
                    guard compressed.data.count<pdf.count,PDFDocument(data:compressed.data)?.page(at:0)?.string==PDFDocument(data:pdf)?.page(at:0)?.string else{throw ToolError("Bundled PDF worker failed preservation.")}
                    let sm2=try CryptoServices.sm2GenerateKeyPair(language:.enUS)
                    let sm2Cipher=try CryptoServices.sm2Encrypt("isolated synthetic native",publicKeyBase64:sm2.publicKey,language:.enUS)
                    guard try CryptoServices.sm2Decrypt(sm2Cipher,privateKeyBase64:sm2.privateKey,language:.enUS)=="isolated synthetic native" else{throw ToolError("Bundled SM2 failed round trip.")}
                    let sm2Signature=try CryptoServices.sm2Sign("isolated synthetic native",privateKeyBase64:sm2.privateKey,language:.enUS)
                    guard try CryptoServices.sm2Verify("isolated synthetic native",signatureBase64:sm2Signature,publicKeyBase64:sm2.publicKey,language:.enUS)==AppLocalization.string("crypto.verify.pass", language:.enUS) else{throw ToolError("Bundled SM2 signature failed.")}
                    print("PASS: native SM2 secure random and verified signature")
                    print("PASS: standalone bundle identity, embedded resources, JSON helper, four formatters, text diff, note quick replacement, attachment backup/restore and image decoding; actual Vision OCR, QR and PDF compression helper"); exit(0)
                } catch { fputs("Installed bundle verification failed: \(error)\n", stderr); exit(1) }
            }
            return
        }
        if CommandLine.arguments.contains("--smoke-test") { Task {
            try? await Task.sleep(for: .milliseconds(500))
            if let store { await NativeSmoke.run(store: store) } else { fputs("Main window was not initialized.\n", stderr); exit(2) }
        } }
        if CommandLine.arguments.contains("--verify-workspace") { Task {
            try? await Task.sleep(for: .milliseconds(500))
            if let store { NativeSmoke.verifyRestart(store: store) } else { exit(2) }
        } }
    }
    func trialPainted(store: AppStore) {
        guard trialWatch == nil, store.trialMode, !store.persistenceBlocked, let context = nativeTrialContext else { return }
        trialWatch = Task { @MainActor in
            do {
                try context.signalPainted()
                let deadline = ProcessInfo.processInfo.systemUptime + 30
                while ProcessInfo.processInfo.systemUptime < deadline {
                    switch try context.decision() {
                    case .waiting: try await Task.sleep(for:.milliseconds(100))
                    case .accepted: exit(0)
                    case .failed: exit(4)
                    }
                }
            } catch {}
            exit(4)
        }
    }
    func applicationDidBecomeActive(_ notification: Notification) { if store?.trialMode != true { store?.setVaultCheckpointWindowActive(true) } }
    func applicationDidResignActive(_ notification: Notification) { if store?.trialMode != true { store?.setVaultCheckpointWindowActive(false) } }
    func applicationWillTerminate(_ notification: Notification) { store?.saveNow() }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { sender.windows.first { $0.canBecomeMain && $0.frame.width > 500 }?.makeKeyAndOrderFront(nil) }; return true
    }
}

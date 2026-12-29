import AppKit
import MooToolNextCore

@MainActor
enum UpdateChecker {
    private static var isTestRun:Bool{
        ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] != nil ||
            CommandLine.arguments.contains(where:{$0.hasPrefix("--verify-") || $0=="--smoke-test" || $0==Product.trialArgument})
    }
    private static var busy=false
    private static var automaticStarted=false
    private static var maintenanceStarted=false
    private static var ready:(NativeSignedUpdate.Verified,NativeDownloadedUpdate)?
    private static var language:AppLanguage{AppLanguage.normalized(nativeDefaults.string(forKey:"general.language"))}
    private static func tr(_ zh:String,_ en:String,_ ja:String)->String{switch language{case .zhCN:return zh;case .jaJP:return ja;default:return en}}
    private static var architecture:NativeSignedUpdate.Arch{
        #if arch(arm64)
        return .arm64
        #else
        return .x86_64
        #endif
    }
    static func currentVersion()->String{
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "Development"
    }
    private static func enabled(_ key:String)->Bool{nativeDefaults.object(forKey:key) as? Bool ?? true}
    static func startMaintenance(store:AppStore){
        guard !isTestRun,NativeSignedUpdate.configured,!maintenanceStarted else{return}
        maintenanceStarted=true
        Task { @MainActor [weak store] in
            while let store, !Task.isCancelled {
                do{
                    let lease=try store.updateLease()
                    let permit=try store.workspaceMutationPermit()
                    _=try await Task.detached(priority:.utility){
                        try permit()
                        return try NativeUpdateMaintenance.retireConfirmed(lease:lease)
                    }.value
                }catch{}
                do{try await Task.sleep(for:.seconds(86400))}catch{return}
            }
        }
    }
    static func runAutomaticIfEnabled(store:AppStore){
        guard !isTestRun,NativeSignedUpdate.configured,!automaticStarted,!busy,
              enabled("general.autoCheckUpdates") else{return}
        automaticStarted=true
        Task{await check(store:store,manual:false)}
    }
    static func runManual(store:AppStore){
        guard !isTestRun,!store.trialMode,!store.preparingUpdate else{return}
        guard NativeSignedUpdate.configured else{showUnconfigured();return}
        if busy{inform(tr("正在检查或下载更新","Checking or downloading updates","更新確認・ダウンロード中"),tr("请稍后再次检查。","Check again shortly.","しばらくしてから再確認してください。"));return}
        Task{await check(store:store,manual:true)}
    }
    private static func check(store:AppStore,manual:Bool)async{
        guard !busy,!isTestRun,NativeSignedUpdate.configured else{return}
        busy=true;defer{busy=false}
        do{
            let lease=try store.updateLease()
            let installed=try NativeSignedUpdate.Version(currentVersion())
            let verified=try await NativeUpdateTransport.checkProduction(lease:lease,installed:installed,arch:architecture)
            guard verified.version>installed else{
                ready=nil
                if manual{inform(tr("已是当前版本","Up to date","最新バージョンです"),installed.text)}
                return
            }
            if let existing=ready,existing.0.version==verified.version,existing.0.asset==verified.asset {
                if manual{await offerRestart(store:store,verified:verified,downloaded:existing.1)}
                return
            }
            ready=nil
            if !manual && !enabled("general.autoDownloadUpdates"){return}
            if manual && !enabled("general.autoDownloadUpdates"){
                guard confirm(tr("发现新版本","Update available","新しいバージョンがあります"),
                              "(verified.version.text) · (verified.asset.size / 1024 / 1024) MiB\n\n"+verified.manifest.notes,
                              tr("校验并下载","Verify and download","検証してダウンロード")) else{return}
            }
            let downloaded=try await NativeUpdateTransport.downloadProduction(verified.rawEnvelope,lease:lease,installed:installed,arch:architecture)
            ready=(verified,downloaded)
            if manual{await offerRestart(store:store,verified:verified,downloaded:downloaded)}
        }catch{
            if manual{inform(tr("更新检查或下载未完成","Update check or download did not finish","更新確認またはダウンロード未完了"),tr("没有安装任何文件；请检查网络或在官方发布页手动下载。","Nothing was installed. Check the connection or download from the official release page.","インストールは行っていません。通信を確認するか公式リリースから取得してください。"))}
        }
    }
    private static func offerRestart(store:AppStore,verified:NativeSignedUpdate.Verified,downloaded:NativeDownloadedUpdate)async{
        guard confirm(tr("已验证新版本 (verified.version.text)","Verified update (verified.version.text)","検証済み更新 (verified.version.text)"),
                      tr("已完成独立签名和包散列校验。确认后保存工作区、准备完整资料副本并重启；新应用试运行失败时恢复原应用和资料。可写安装路径才支持自动替换。","Independent signature and package hashes were verified. Confirm to save the workspace, prepare a complete profile copy and restart. A failed trial restores the original app and profile. Automatic replacement requires a writable installation.","専用署名とファイルハッシュを検証済みです。承認すると作業場を保存し、データの完全な副本を準備して再起動します。試行に失敗した場合は元のアプリとデータを復元します。書き込み可能な環境でのみ自動置換できます。"),
                      tr("保存并重启更新","Save and restart to update","保存して再起動")) else{return}
        do{
            let lease=try store.freezeForConfirmedRestart()
            let preparation=try await Task.detached(priority:.userInitiated){try NativeUpdateParentPreparation.prepare(verified:verified,downloaded:downloaded,lease:lease)}.value
            try await Task.detached(priority:.userInitiated){try preparation.commitConfirmedRestart()}.value
            // The old helper has acknowledged the explicit commit and will
            // wait for this exact process birth to exit. No writes are allowed.
            NSApp.terminate(nil)
        }catch{
            store.resumeAfterFailedRestart()
            inform(tr("无法自动重启安装","Cannot restart-install automatically","再起動インストールを実行できません"),tr("未确认的安装不执行；原应用和资料保持不变。您可关闭正在执行的任务后重试，或从官方发布页手动安装。","No unconfirmed installation will run; the original app and data are kept. Finish running tasks and retry, or install manually from the official release page.","未確認のインストールは実行しません。元のアプリとデータを保持します。作業終了後に再試行するか公式リリースから手動で取得してください。"))
        }
    }
    private static func confirm(_ title:String,_ body:String,_ action:String)->Bool{
        let alert=NSAlert();alert.alertStyle = .informational;alert.messageText=title;alert.informativeText=body
        alert.addButton(withTitle:action);alert.addButton(withTitle:tr("稍后","Later","後で"))
        return alert.runModal() == .alertFirstButtonReturn
    }
    private static func inform(_ title:String,_ body:String){
        let alert=NSAlert();alert.alertStyle = .informational;alert.messageText=title;alert.informativeText=body
        alert.addButton(withTitle:tr("关闭","Close","閉じる"));alert.runModal()
    }
    private static func showUnconfigured(){
        if confirm(tr("受信更新暂未启用","Trusted updates not yet enabled","署名付き更新はまだ有効ではありません"),
                   tr("独立 Native 签名信任根尚未配置。不会自动访问发布页或下载未验签安装包。","The independent Native signing root is not configured. Unverified packages are never downloaded automatically.","Native 専用の信頼ルートは未設定です。未検証のパッケージを自動取得しません。"),
                   tr("打开项目发布页","Open project releases","リリースページを開く")){
            NSWorkspace.shared.open(GitHubUpdateService.releasesPage)
        }
    }
}

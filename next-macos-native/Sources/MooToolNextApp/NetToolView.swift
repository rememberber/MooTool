import SwiftUI
import MooToolNextCore

struct NetToolView: View {
    @Bindable var draft: ToolDraft
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @State private var pingHost = "127.0.0.1"
    @State private var ipRange = ""
    @State private var portHost = "127.0.0.1"
    @State private var portSpec = ""
    @State private var resolveHost = "localhost"
    @State private var whoisHost = ""
    @State private var dnsHost = ""
    @State private var ipv4 = "192.0.2.1"
    @State private var longValue = ""
    @State private var pending: Pending?
    @State private var confirm = false
    @State private var forget = false

    private enum Action {
        case ping(String), range(String), ports(String,String), resolve(String), whois(String), dig(String)
        case flush, localAddresses, ifconfig, netstat
    }
    private struct Pending { let action: Action; let review: String }
    private func loc(_ key:String)->String { AppLocalization.string(key,language:language) }
    private func tr(_ zh:String,_ en:String,_ ja:String)->String { switch language { case .zhCN: zh; case .enUS: en; case .jaJP: ja } }
    var body: some View {
        VStack(spacing:0) {
            GeometryReader { geometry in
                if geometry.size.width >= 660 {
                    SystemPersistedSplit(toolID:"net",defaultLeading:340,minLeading:290,maxLeading:500,minTrailing:300) {
                        controls.disabled(draft.busy)
                    } trailing: { outputPane }
                } else {
                    VSplitView { controls.disabled(draft.busy).frame(minHeight:220); outputPane.frame(minHeight:170) }
                }
            }
            Divider()
            HStack {
                Image(systemName:draft.error == nil ? "checkmark.circle" : "exclamationmark.circle").foregroundStyle(draft.error == nil ? Color.secondary : .red)
                Text(draft.error ?? (draft.status.isEmpty ? tr("等待明确操作","Awaiting explicit action","明示操作待ち") : draft.status)).lineLimit(2).textSelection(.enabled)
                Spacer()
                Text(tr("结果仅本次会话","Results stay in session","このセッションのみ")).foregroundStyle(.secondary)
            }.font(NativeVisualStyle.auxiliary).padding(.horizontal,NativeVisualStyle.workspaceInset).frame(minHeight:NativeVisualStyle.statusHeight)
        }.background(Color(nsColor:.textBackgroundColor))
            .toolbar {
                if draft.busy {
                    ToolbarItem(placement:.primaryAction) { Button { draft.systemTask?.cancel() } label: { Label(loc("tool.stop"),systemImage:"stop.circle") }.jsonAcceptanceControl("net.cancel") }
                }
                ToolbarItem(placement:.primaryAction) {
                    Menu {
                        Button(loc("editor.copy"),systemImage:"doc.on.doc") { FilePanels.copy(draft.output) }.disabled(draft.output.isEmpty)
                        Button(loc("editor.export"),systemImage:"square.and.arrow.up") { FilePanels.saveText(draft.output) }.disabled(draft.output.isEmpty)
                        if store.hasLegacyPrivateDraft("net") { Button(tr("忘记旧版保存结果","Forget legacy saved result","旧保存結果を消去"),role:.destructive) { forget=true } }
                    } label: { Label(tr("网络工具","Network tools","ネットワークツール"),systemImage:"ellipsis.circle") }
                }
            }
            .confirmationDialog(tr("确认此网络或系统操作","Confirm network or system action","ネットワーク・システム操作を確認"),isPresented:$confirm,presenting:pending) { operation in
                Button(tr("执行所审阅操作","Run reviewed action","確認した操作を実行")) { execute(operation.action); pending=nil }
                Button(loc("common.cancel"),role:.cancel) { pending=nil }
            } message: { operation in Text(operation.review) }
            .confirmationDialog(tr("忘记旧版自动保存的诊断结果？当前会话和旧历史不受影响。","Forget the old automatically saved diagnostic result? Current session and older history are retained.","旧版の保存結果を消去しますか？現在のセッション・履歴は保持します。"),isPresented:$forget) {
                Button(tr("忘记","Forget","消去"),role:.destructive) { store.forgetLegacyPrivateDraft("net") }
            }
    }
    private var controls:some View {
        Form {
            Section(loc("net.ipv4Long")) {
                TextField(loc("net.ipv4"),text:$ipv4).accessibilityIdentifier("network.ipv4")
                HStack {
                    Button(loc("net.convertToLong")) { convertFromIPv4() }.jsonAcceptanceControl("net.ipv4ToLong")
                    Button(loc("net.convertToIPv4")) { convertFromLong() }
                }
                TextField(loc("net.long"),text:$longValue)
            }
            Section(loc("net.section.resolve")) {
                TextField(loc("net.resolveHost"),text:$resolveHost)
                Button(loc("net.resolveAction")) { review(.resolve(resolveHost)) }
                TextField(loc("net.dnsQuery"),text:$dnsHost)
                Button(loc("net.digQuery")) { review(.dig(dnsHost)) }
                TextField(loc("net.whois"),text:$whoisHost)
                Button(loc("net.whoisQuery")) { review(.whois(whoisHost)) }
            }
            Section(loc("net.ping")) {
                TextField(loc("net.host"),text:$pingHost)
                Button(loc("net.ping")) { review(.ping(pingHost)) }.jsonAcceptanceControl("net.ping")
            }
            Section(loc("net.portScan")) {
                TextField(loc("net.portScanTargetPlaceholder"),text:$portHost)
                TextField(loc("net.portScanPortsPlaceholder"),text:$portSpec)
                Button(loc("net.scan")) { review(.ports(portHost,portSpec)) }
                Text(tr("仅授权的私有/回环 IPv4，限制并发；不会自动扫描。","Authorized private/loopback IPv4 only, bounded concurrency; never scans automatically.","許可済みプライベート・ループバックIPv4のみ。自動スキャンなし。")).font(.caption).foregroundStyle(.secondary)
            }
            Section(loc("net.ipRangeScan")) {
                TextField(loc("net.ipRangePlaceholder"),text:$ipRange)
                Button(loc("net.scan")) { review(.range(ipRange)) }
                Text(loc("net.ipRangeHint")).font(.caption).foregroundStyle(.secondary)
            }
            Section(loc("net.section.local")) {
                Button(loc("net.localAddresses")) { execute(.localAddresses) }
                Button(loc("net.ifconfig")) { execute(.ifconfig) }
                Button(loc("net.netstat")) { execute(.netstat) }
                Button(loc("net.flushDns"),role:.destructive) { review(.flush) }
                Text(tr("本机地址/接口结果可能包含设备信息。只有明确点击时读取，不自动保存。","Local addresses and interfaces can expose device information. Read explicitly; never automatically save.","ローカル機器情報を含む場合があります。明示時のみ読取、自動保存なし。")).font(.caption).foregroundStyle(.secondary)
            }
        }.formStyle(.grouped)
    }
    private var outputPane:some View {
        VStack(spacing:0) {
            HStack {
                Text(loc("net.output")).font(NativeVisualStyle.panelTitle)
                Spacer()
                if draft.busy { ProgressView().controlSize(.small) }
            }.padding(.horizontal,12).frame(height:NativeVisualStyle.paneHeaderHeight)
            Divider()
            CodeEditor(text:.constant(draft.output),editable:false)
        }
    }
    private func review(_ action:Action) {
        guard !draft.busy else{return}
        do {
            let frozen:Action
            let subject:String
            switch action {
            case .ping(let host): let h=try NetworkDiagnostics.checkedTarget(host,language:language);frozen = .ping(h);subject="Ping: "+h
            case .resolve(let host): let h=try NetworkDiagnostics.checkedTarget(host,language:language);frozen = .resolve(h);subject="DNS: "+h
            case .whois(let host): let h=try NetworkDiagnostics.checkedTarget(host,language:language);frozen = .whois(h);subject="Whois: "+h
            case .dig(let host): let h=try NetworkDiagnostics.checkedTarget(host,language:language);frozen = .dig(h);subject="DNS: "+h
            case .ports(let host,let spec):
                let h=try NetworkDiagnostics.privateIPv4Target(host,language:language)
                let ports=try NetworkDiagnostics.parsePortSpec(spec,language:language)
                frozen = .ports(h,spec);subject=h+" · "+String(ports.count)+" TCP ports"
            case .range(let range):
                let values=try NetworkDiagnostics.parseIPv4Range(range,language:language)
                _=try values.map {try NetworkDiagnostics.privateIPv4Target($0,language:language)}
                frozen = .range(range);subject=(values.first ?? "")+" – "+(values.last ?? "")
            case .flush:
                frozen = .flush;subject=tr("刷新本机 DNS 缓存并请求 mDNSResponder 重载；不会提升权限。","Flush local DNS cache and request mDNSResponder reload; no elevation.","ローカルDNSキャッシュを消去し、再読込を要求します。権限昇格なし。")
            default:return
            }
            let warning = tr("仅在你拥有权限的设备或网络执行；目标可能收到网络数据，结果不会自动保存。","Only run on targets you are authorized to inspect. The target may receive network data; results are not automatically saved.","許可された対象のみ操作してください。通信が発生する場合があり、結果は自動保存されません。")
            pending=Pending(action:frozen,review:subject+"\n\n"+warning);confirm=true
        }catch{draft.error=error.localizedDescription}
    }
    private func execute(_ action:Action) {
        guard !draft.busy else{return}
        let id=UUID(),revision=draft.editorRevision,generation=store.editorRestoreGeneration,lang=language
        draft.busy=true;draft.error=nil;draft.systemOperationID=id
        draft.systemTask=Task {
            defer { if draft.systemOperationID==id { draft.busy=false;draft.systemOperationID=nil;draft.systemTask=nil } }
            do {
                let output:String
                switch action {
                case .ping(let host):output=try await ProcessRunner.run(executable:host.contains(":") ? "/sbin/ping6":"/sbin/ping",arguments:["-c","4",host],timeout:12,requireSuccess:true,language:lang)
                case .range(let range):output=try await NetworkDiagnostics.scanIPv4Range(range,language:lang)
                case .ports(let host,let spec):output=try await NetworkDiagnostics.scanPorts(host:host,portSpec:spec,language:lang)
                case .resolve(let host):output=try await ProcessRunner.run(executable:"/usr/bin/dscacheutil",arguments:["-q","host","-a","name",host],timeout:8,requireSuccess:true,language:lang)
                case .whois(let host):output=try await ProcessRunner.run(executable:"/usr/bin/whois",arguments:[host],timeout:15,requireSuccess:true,language:lang)
                case .dig(let host):output=try await ProcessRunner.run(executable:"/usr/bin/dig",arguments:["+time=3","+tries=1",host],timeout:8,requireSuccess:true,language:lang)
                case .flush:
                    let flushed=try await ProcessRunner.run(executable:"/usr/bin/dscacheutil",arguments:["-flushcache"],timeout:5,requireSuccess:true,language:lang)
                    try Task.checkCancellation()
                    do { output=flushed+"\n"+(try await ProcessRunner.run(executable:"/usr/bin/killall",arguments:["-HUP","mDNSResponder"],timeout:5,requireSuccess:true,language:lang)) }
                    catch { throw ToolError("Local cache flush returned success; responder reload failed or was not permitted.") }
                case .localAddresses:output=await Task.detached {NetworkDiagnostics.localAddresses(language:lang)}.value
                case .ifconfig:output=try await ProcessRunner.run(executable:"/sbin/ifconfig",arguments:[],requireSuccess:true,language:lang)
                case .netstat:output=try await ProcessRunner.run(executable:"/usr/sbin/netstat",arguments:["-nat"],requireSuccess:true,language:lang)
                }
                try Task.checkCancellation()
                guard draft.systemOperationID==id,draft.editorRevision==revision,store.editorRestoreGeneration==generation else{return}
                draft.output=output;draft.status=loc("tool.status.done")
            }catch{
                guard draft.systemOperationID==id else{return}
                if Task.isCancelled || error is CancellationError {draft.status=loc("http.status.cancelled")}
                else{draft.error=error.localizedDescription}
            }
        }
    }
    private func convertFromIPv4(){do{longValue=String(try NetworkDiagnostics.ipv4ToLong(ipv4,language:language));draft.error=nil}catch{draft.error=error.localizedDescription}}
    private func convertFromLong(){do{ipv4=try NetworkDiagnostics.longToIPv4(longValue,language:language);draft.error=nil}catch{draft.error=error.localizedDescription}}
}

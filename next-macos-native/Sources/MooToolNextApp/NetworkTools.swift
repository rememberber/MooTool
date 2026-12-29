import SwiftUI
import MooToolNextCore

/// Code runner and read-only local machine capabilities. Neither runs merely
/// because the user selects the route.
struct SystemTool: View {
    let id:String
    @Bindable var draft:ToolDraft
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @State private var forget=false
    @State private var confirmRuntime=false
    @State private var runtimeReview:RuntimeReview?
    private struct RuntimeReview{let revision:UInt64,environment:String,navigation:UInt64,generation:Int}
    private func reviewRuntime(){
        let environment=store.draft("variables").input
        guard draft.input.utf8.count<=1024*1024,environment.utf8.count<=64*1024 else{
            draft.error=tr("代码或变量超出执行上限（1 MiB / 64 KiB）。","Source or variables exceed the execution limit (1 MiB / 64 KiB).","コードまたは変数が上限（1 MiB / 64 KiB）を超えています。");return
        }
        runtimeReview=RuntimeReview(revision:draft.operationRevision,environment:environment,navigation:store.navigationRevision,generation:store.editorRestoreGeneration)
        confirmRuntime=true
    }
    private func loc(_ key:String)->String {AppLocalization.string(key,language:language)}
    private func tr(_ zh:String,_ en:String,_ ja:String)->String {switch language{case .zhCN: zh;case .enUS: en;case .jaJP: ja}}
    var body:some View {
        VStack(spacing:0){
            if id=="java" {
                GeometryReader { geometry in
                    if geometry.size.width>=640 {
                        SystemPersistedSplit(toolID:"java",defaultLeading:420,minLeading:280,maxLeading:900,minTrailing:270) {
                            EditorPane(title:loc("tool.input"),text:$draft.input).disabled(draft.busy)
                        } trailing:{EditorPane(title:loc("tool.output"),text:$draft.output,editable:false)}
                    } else {VSplitView {EditorPane(title:loc("tool.input"),text:$draft.input).disabled(draft.busy);EditorPane(title:loc("tool.output"),text:$draft.output,editable:false)}}
                }
            } else {
                if draft.output.isEmpty {
                    ContentUnavailableView(tr("等待刷新本机信息","Ready to view system capabilities","システム情報の更新待ち"),systemImage:"desktopcomputer",description:Text(tr("只有明确刷新才读取。报告不含设备名称、序列号或硬件 UUID。","Read only on explicit refresh. Reports omit device name, serial and hardware UUID.","明示的に更新した場合のみ読取。機器名、シリアル、ハードウェアUUIDは表示しません。")))
                } else {CodeEditor(text:.constant(draft.output),editable:false)}
            }
            Divider()
            HStack{
                Image(systemName:draft.error==nil ? "checkmark.circle":"exclamationmark.circle").foregroundStyle(draft.error==nil ? Color.secondary:.red)
                Text(draft.error ?? (draft.status.isEmpty ? loc("tool.ready"):draft.status)).lineLimit(2).textSelection(.enabled)
                Spacer()
                if draft.busy {ProgressView().controlSize(.small)}
                if id != "java" {Text(tr("报告不自动保存","Report not saved automatically","レポート自動保存なし")).foregroundStyle(.secondary)}
            }.font(NativeVisualStyle.auxiliary).padding(.horizontal,NativeVisualStyle.workspaceInset).frame(minHeight:NativeVisualStyle.statusHeight)
        }.background(Color(nsColor:.textBackgroundColor))
            .toolbar {
                if id=="java" {
                    ToolbarItem(placement:.primaryAction) {
                        Picker(loc("codeRun.language"),selection:$draft.mode){ForEach(["Python","JavaScript","Swift","Java","Groovy"],id:\.self){Text($0)}}.labelsHidden().disabled(draft.busy)
                    }
                    ToolbarItem(placement:.primaryAction) {
                        Button(action:reviewRuntime, label:{Label(loc("tool.runCode"),systemImage:"play.fill")}).disabled(draft.busy).jsonAcceptanceControl("runtime.review")
                    }
                    ToolbarItem(placement:.primaryAction){
                        Button {draft.input=example} label:{Label(loc("tool.example"),systemImage:"doc.text")}.disabled(draft.busy)
                    }
                } else {
                    ToolbarItem(placement:.primaryAction) {Button {run(detailed:false)} label:{Label(loc("tool.refreshSystemInfo"),systemImage:"arrow.clockwise")}.disabled(draft.busy).jsonAcceptanceControl("hardware.refresh")}
                    ToolbarItem(placement:.primaryAction) {Button {run(detailed:true)} label:{Label(loc("hardware.detailedReport"),systemImage:"list.bullet.rectangle")}.disabled(draft.busy)}
                    ToolbarItem(placement:.primaryAction) {
                        Menu {
                            Button(loc("editor.copy"),systemImage:"doc.on.doc"){FilePanels.copy(draft.output)}.disabled(draft.output.isEmpty)
                            Button(loc("editor.export"),systemImage:"square.and.arrow.up"){FilePanels.saveText(draft.output)}.disabled(draft.output.isEmpty)
                            if store.hasLegacyPrivateDraft("hardware"){Button(tr("忘记旧保存报告","Forget legacy report","旧レポートを消去"),role:.destructive){forget=true}}
                        } label:{Label(tr("报告操作","Report actions","レポート操作"),systemImage:"ellipsis.circle")}
                    }
                }
                if draft.busy {
                    ToolbarItem(placement:.primaryAction){Button {draft.systemTask?.cancel()} label:{Label(loc("tool.stop"),systemImage:"stop.circle")}}
                }
            }
            .confirmationDialog(tr("忘记旧版自动保存的系统报告？","Forget the old automatically saved system report?","旧版の自動保存レポートを消去しますか？"),isPresented:$forget){
                Button(tr("忘记","Forget","消去"),role:.destructive){store.forgetLegacyPrivateDraft("hardware")}
            }
            .sheet(isPresented:$confirmRuntime,onDismiss:{runtimeReview=nil}){
                VStack(alignment:.leading,spacing:14){
                    Label(tr("执行本地代码？","Run local code?","ローカルコードを実行しますか？"),systemImage:"exclamationmark.shield").font(.title2.weight(.semibold))
                    Text(tr("仅运行可信代码。外部解释器并非安全沙箱，仍可访问当前账户允许的文件和网络。","Run only trusted code. This interpreter is not a security sandbox and can access files and networks allowed to your account.","信頼できるコードのみ実行してください。サンドボックスではなく、許可されたファイルとネットワークにアクセスできます。"))
                    Text(tr("临时工作目录 · 20 秒超时 · 2 MiB 输出上限 · 明确配置的变量","Temporary working directory · 20-second timeout · 2 MiB output cap · explicitly configured variables","一時作業フォルダ · 20秒制限 · 出力2 MiB · 明示的な変数")).font(.caption).foregroundStyle(.secondary)
                    HStack{
                        Spacer()
                        Button(tr("取消","Cancel","取消")){runtimeReview=nil;confirmRuntime=false}.keyboardShortcut(.cancelAction).jsonAcceptanceControl("runtime.cancel")
                        Button(tr("确认执行","Run trusted code","信頼するコードを実行")){
                            guard let review=runtimeReview,review.revision==draft.operationRevision,store.selected==id,
                                  review.navigation==store.navigationRevision,review.generation==store.editorRestoreGeneration,
                                  review.environment==store.draft("variables").input else{
                                runtimeReview=nil;confirmRuntime=false;draft.error=tr("内容或环境已变化，请重新审阅。","Content or environment changed; review again.","内容または環境が変更されました。再確認してください。");return
                            }
                            runtimeReview=nil;confirmRuntime=false;run(detailed:false)
                        }.buttonStyle(.borderedProminent).jsonAcceptanceControl("runtime.confirm")
                    }
                }.padding(24).frame(width:440)
            }
            .onAppear {if id=="java",draft.mode.isEmpty{draft.mode="Python"}}
    }
    private var example:String{
        switch draft.mode {
        case "JavaScript":return "console.log('Hello, MooTool!');\nconsole.log(process.version);"
        case "Swift":return "import Foundation\nprint(\"Hello, MooTool!\")\nprint(Date())"
        case "Java":return "class Main { public static void main(String[] args) { System.out.println(\"Hello, MooTool!\"); } }"
        case "Groovy":return "println 'Hello, MooTool!'"
        default:return "import sys\nprint('Hello, MooTool!')\nprint(sys.version)"
        }
    }
    private func run(detailed:Bool){
        guard !draft.busy else{return}
        let operationID=UUID(),mode=draft.mode,input=draft.input,lang=language,tool=id,revision=draft.editorRevision,generation=store.editorRestoreGeneration
        let userEnvironment=tool=="java" ? store.draft("variables").input : ""
        let operationRevision=draft.operationRevision
        if tool=="java" && (input.utf8.count>1024*1024 || userEnvironment.utf8.count>64*1024){
            draft.error=tr("代码或环境变量超出本地执行上限（代码1 MiB，变量64 KiB）。","Source or user variables exceed the local execution limit (1 MiB source, 64 KiB variables).","コードまたはユーザー変数が上限（コード1 MiB、変数64 KiB）を超えています。");return
        }
        draft.systemOperationID=operationID;draft.busy=true;draft.error=nil
        draft.systemTask=Task {
            defer{if draft.systemOperationID==operationID{draft.systemOperationID=nil;draft.systemTask=nil;draft.busy=false}}
            do{
                let output:String
                if tool=="java"{
                    let runtimes=["Python":("python3","py"),"JavaScript":("node","js"),"Swift":("swift","swift"),"Java":("java","java"),"Groovy":("groovy","groovy")]
                    guard let runtime=runtimes[mode] else{throw ToolError(AppLocalization.string("codeRun.error.pickRuntime",language:lang))}
                    let directory=FileManager.default.temporaryDirectory.appendingPathComponent(Product.id+"-"+UUID().uuidString)
                    try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
                    defer{try? FileManager.default.removeItem(at:directory)}
                    let file=directory.appendingPathComponent("Main."+runtime.1)
                    try input.write(to:file,atomically:true,encoding:.utf8)
                    var env:[String:String]=[:]
                    for line in userEnvironment.components(separatedBy:.newlines){
                        let line=line.trimmingCharacters(in:.whitespaces)
                        if line.isEmpty||line.hasPrefix("#"){continue}
                        guard let separator=line.firstIndex(of:"=") else{throw ToolError(AppLocalization.string("codeRun.error.envLine",language:lang))}
                        let key=String(line[..<separator])
                        guard key.range(of:#"^[A-Za-z_][A-Za-z0-9_]*$"#,options:.regularExpression) != nil else{
                            throw ToolError(String(format:AppLocalization.string("codeRun.error.envKey",language:lang),key))
                        }
                        env[key]=String(line[line.index(after:separator)...])
                    }
                    output=try await ProcessRunner.run(executable:"/usr/bin/env",arguments:[runtime.0,file.path],environment:env,timeout:20,language:lang)
                }else{
                    let basic=await Task.detached{HardwareDiagnostics.basic(language:lang)}.value
                    if detailed{
                        let raw=try await ProcessRunner.run(executable:"/usr/sbin/system_profiler",arguments:["-json","SPHardwareDataType","SPDisplaysDataType"],timeout:30,requireSuccess:true,language:lang)
                        output=basic+"\n\n"+(try HardwareDiagnostics.sanitizedProfiler(raw,language:lang))
                    }else{output=basic}
                }
                try Task.checkCancellation()
                guard draft.systemOperationID==operationID,draft.editorRevision==revision,store.editorRestoreGeneration==generation else{return}
                if tool=="java" && (draft.operationRevision != operationRevision || store.draft("variables").input != userEnvironment){return}
                draft.output=output;draft.status=loc("tool.status.done")
                if tool=="java"{store.record(tool)}
            }catch{
                guard draft.systemOperationID==operationID else{return}
                if Task.isCancelled||error is CancellationError{draft.status=loc("http.status.cancelled")}else{draft.error=error.localizedDescription}
            }
        }
    }
}

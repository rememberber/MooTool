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
                        Button {run(detailed:false)} label:{Label(loc("tool.runCode"),systemImage:"play.fill")}.disabled(draft.busy)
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
                    output=try await ProcessRunner.run(executable:"/usr/bin/env",arguments:[runtime.0,file.path],environment:env)
                }else{
                    let basic=await Task.detached{HardwareDiagnostics.basic(language:lang)}.value
                    if detailed{
                        let raw=try await ProcessRunner.run(executable:"/usr/sbin/system_profiler",arguments:["-json","SPHardwareDataType","SPDisplaysDataType"],timeout:30,requireSuccess:true,language:lang)
                        output=basic+"\n\n"+(try HardwareDiagnostics.sanitizedProfiler(raw,language:lang))
                    }else{output=basic}
                }
                try Task.checkCancellation()
                guard draft.systemOperationID==operationID,draft.editorRevision==revision,store.editorRestoreGeneration==generation else{return}
                draft.output=output;draft.status=loc("tool.status.done")
                if tool=="java"{store.record(tool)}
            }catch{
                guard draft.systemOperationID==operationID else{return}
                if Task.isCancelled||error is CancellationError{draft.status=loc("http.status.cancelled")}else{draft.error=error.localizedDescription}
            }
        }
    }
}

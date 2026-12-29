import SwiftUI
import AppKit
import UniformTypeIdentifiers
import MooToolNextCore

/// Private scratch session: paths, prepared bytes, errors and extracted text
/// never enter the persistent ToolDraft or history. No auto-reopening old PDFs.
struct PDFTool: View {
    @Bindable var draft: ToolDraft
    @Environment(\.appLanguage) private var language
    @State private var mode = "compress"
    @State private var sources: [URL] = []
    @State private var results: [Prepared] = []
    @State private var profile: LocalPDFCompression.Profile = .screenImages
    @State private var useTarget = false
    @State private var targetMB = "5"
    @State private var useCustom = false
    @State private var customQuality = "85"
    @State private var customDPI = "180"
    @State private var busy = false
    @State private var completed = 0
    @State private var task: Task<Void,Never>?
    @State private var generation = UUID()
    @State private var feedback = ""
    private struct Prepared: Identifiable, Sendable {
        let id = UUID()
        let name: String
        let original: Int
        let output: Int
        let target: Int?
        let rounds: Int
        let profile: LocalPDFCompression.Profile?
        let parameters: LocalPDFCompression.Parameters?
        let data: Data?
        let error: String?
    }
    private func t(_ zh:String,_ en:String,_ ja:String)->String {
        switch language {case .zhCN:return zh;case .jaJP:return ja;default:return en}
    }
    private func profileName(_ p:LocalPDFCompression.Profile)->String {
        switch p {
        case .repackage:return t("无损重包","Repackage","再パッケージ")
        case .jpegImages:return t("轻度","Light","軽度")
        case .screenImages:return t("标准","Standard","標準")
        case .screenJPEG:return t("高强度","Strong","強")
        }
    }
    private func size(_ bytes:Int)->String {String(format:"%.2f MB",Double(bytes)/1_000_000)}
    var body: some View {
        VStack(spacing:0) {
            Picker("",selection:$mode) {
                Text(t("本地压缩","Compress locally","ローカル圧縮")).tag("compress")
                Text(t("合并、拆分与提取","Merge, split & extract","結合・分割・抽出")).tag("organize")
            }.pickerStyle(.segmented).labelsHidden().fixedSize().padding(10).disabled(busy)
            Divider()
            if mode=="compress" {compression}
            else {PDFOrganizationPanel(draft:draft)}
        }
        .toolbar {
            if mode=="compress" {
                ToolbarItemGroup {
                    Button(action:select) {Label(t("添加 PDF","Add PDFs","PDF を追加"),systemImage:"plus")}
                        .disabled(busy)
                    if busy {
                        Button {task?.cancel()} label:{Label(t("取消","Cancel","キャンセル"),systemImage:"xmark.circle")}
                    } else {
                        Button(action:prepare){Label(t("准备压缩","Prepare","圧縮準備"),systemImage:"arrow.down.right.and.arrow.up.left")}
                            .disabled(sources.isEmpty)
                    }
                    Button(action:saveBatch){Label(t("另存结果","Save results","結果を保存"),systemImage:"square.and.arrow.down")}
                        .disabled(busy || results.allSatisfy{$0.data==nil}).jsonAcceptanceControl(!busy && !results.isEmpty ? "pdf.saveBatch" : "pdf.batch.unavailable")
                }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for:.nativePDFTestOrganize)){_ in if NativePDFAcceptance.enabled && !busy {mode="organize"}}
        .onDisappear {generation=UUID();task?.cancel();task=nil;busy=false;sources=[];results=[]}
    }
    private var compression: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:14) {
                Text(t("全程本地处理","All processing stays on your Mac","すべて Mac 上で処理"))
                    .font(.title3.bold())
                Text(t("只读取您明确选择的文件。普通 PDF 保留可选择文本及矢量内容；复杂结构可能保持原样。目标大小不保证达成。","Only explicitly selected files are read. Plain PDFs retain selectable text and vector content; complex documents may remain unchanged. A target is not guaranteed.","明示的に選んだ PDF のみを読み取ります。通常の PDF は選択可能なテキストとベクターを保持し、複雑な文書は変更しない場合があります。目標サイズは保証されません。"))
                    .font(.callout).foregroundStyle(.secondary)
                GroupBox(t("压缩设置","Compression settings","圧縮設定")) {
                    VStack(alignment:.leading,spacing:10) {
                        Toggle(t("指定每份文件的目标大小","Target size per document","文書ごとの目標サイズ"),isOn:$useTarget)
                        if useTarget {
                            HStack {TextField("5",text:$targetMB).frame(width:100);Text("MB").foregroundStyle(.secondary)}
                        } else {
                            Picker(t("强度","Profile","圧縮レベル"),selection:$profile) {
                                ForEach(LocalPDFCompression.Profile.allCases,id:\.self){p in Text(profileName(p)).tag(p)}
                            }.pickerStyle(.menu).disabled(useCustom)
                            Toggle(t("自定义图片参数","Custom image settings","画像設定を指定"),isOn:$useCustom)
                            if useCustom {
                                HStack {
                                    Text("JPEG 1–100").foregroundStyle(.secondary)
                                    TextField("85",text:$customQuality).frame(width:65)
                                    Text("DPI 72–600").foregroundStyle(.secondary)
                                    TextField("180",text:$customDPI).frame(width:65)
                                }
                                Text(t("DPI 是系统重采样目标，不保证每张图片的实际 DPI；不支持的结构原样保留。","DPI is a system resampling target, not a guaranteed value for every image. Unsupported structures are unchanged.","DPI はシステムの再サンプリング目標値です。画像ごとの実際の DPI は保証されず、非対応構造は保持します。")).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        Text(t("以高质量优先尝试系统图片压缩，不栅格化整页。","Tries high-quality system image compression first, never full-page rasterization.","高品質のシステム画像圧縮を優先し、ページ全体はラスタライズしません。"))
                            .font(.caption).foregroundStyle(.secondary)
                    }.padding(6).disabled(busy)
                }
                HStack {
                    Button(action:select){Label(t("选择 PDF…","Choose PDFs…","PDF を選択…"),systemImage:"plus")}.disabled(busy).jsonAcceptanceControl("pdf.choose")
                    Button(action:prepare){Label(t("开始","Prepare compression","圧縮準備"),systemImage:"arrow.down.right.and.arrow.up.left")}
                        .buttonStyle(.borderedProminent).disabled(busy || sources.isEmpty).jsonAcceptanceControl("pdf.prepare")
                    Spacer()
                    if !sources.isEmpty && !busy {Button(t("清空","Clear","消去")){sources=[];results=[];feedback=""}}
                }
                if busy {ProgressView(value:Double(completed),total:Double(max(1,sources.count)));Text("\(completed) / \(sources.count)").font(.caption)}
                if !feedback.isEmpty {Text(feedback).font(.callout).foregroundStyle(.secondary).textSelection(.enabled).jsonAcceptanceControl("pdf.export.feedback")}
                if sources.isEmpty {
                    ContentUnavailableView(t("尚未选择 PDF","No PDFs selected","PDF が未選択"),systemImage:"doc.richtext",description:Text(t("选择文件后再开始，不会自动读入旧会话。","Select files to begin. Previous sessions are never reopened automatically.","ファイルを選んで開始。以前のセッションは自動で開きません。"))).frame(minHeight:190)
                } else {
                    ForEach(Array(sources.enumerated()),id:\.offset){i,url in
                        HStack {
                            Image(systemName:"doc.richtext").foregroundStyle(.secondary)
                            Text(url.lastPathComponent).lineLimit(2)
                            Spacer()
                            if !busy {Button {sources.remove(at:i);results=[]} label:{Image(systemName:"minus.circle")}.buttonStyle(.borderless)}
                        }.padding(.vertical,3)
                    }
                }
                if !results.isEmpty {
                    Divider()
                    Text(t("已生成结果","Prepared results","生成した結果")).font(.headline).jsonAcceptanceControl(!busy ? "pdf.result.ready" : "pdf.result.pending")
                    Text(t("重新修改设置不会改变已生成结果。仅另存减小的 PDF，不覆盖原件。","Changing settings does not alter these prepared results. Save smaller PDFs only, without overwriting originals.","設定変更は生成済み結果に反映されません。縮小済み PDF のみ、上書きせずに保存します。")).font(.caption).foregroundStyle(.secondary)
                    ForEach(results){result in
                        VStack(alignment:.leading,spacing:4) {
                            HStack {Text(result.name).fontWeight(.medium);Spacer()
                                if let data=result.data {Button(t("另存…","Save as…","別名で保存…")){saveOne(result.name,data:data)}.disabled(busy)}
                            }
                            if let error=result.error {Text(error).foregroundStyle(.red).font(.caption)}
                            else {
                                Text("\(size(result.original)) → \(size(result.output)) · \(result.rounds) \(t("轮","rounds","回"))").monospacedDigit()
                                if let target=result.target {Text("\(size(target)) · "+(result.output<=target ? t("达到目标","Target met","目標達成"):t("未达到目标","Target not met","目標未達"))).foregroundStyle(result.output<=target ? .green:.secondary).font(.caption)}
                                if let p=result.profile {Text(profileName(p)).font(.caption).foregroundStyle(.secondary)}
                                if let p=result.parameters {Text("JPEG \(p.quality) · \(p.dpi) DPI "+t("目标","target","目標")).font(.caption).foregroundStyle(.secondary)}
                                if result.data==nil {Text(t("无减小，保留原件","No reduction; original retained","減少なし、原本を保持")).font(.caption).foregroundStyle(.secondary)}
                            }
                        }.padding(.vertical,6)
                    }
                    Button(action:saveBatch){Label(t("另存减小的全部 PDF…","Save all reduced PDFs…","縮小した PDF を保存…"),systemImage:"folder")}
                        .disabled(busy || results.allSatisfy{$0.data==nil}).jsonAcceptanceControl("pdf.saveBatch.bottom")
                }
            }.frame(maxWidth:680,alignment:.leading).padding(20).frame(maxWidth:.infinity)
        }.dropDestination(for:URL.self){urls,_ in guard !busy else{return false};append(urls);return true}
    }
    private func select(){if NativePDFAcceptance.enabled {append(NativePDFAcceptance.sources)} else {FilePanels.open(types:[.pdf],multiple:true){append($0)}}}
    private func append(_ urls:[URL]) {
        guard !busy else{return}
        let combined=Array(Set(sources+urls)).sorted{$0.lastPathComponent<$1.lastPathComponent}
        guard combined.count<=20 else {feedback=t("最多选择 20 份 PDF。","Choose at most 20 PDFs.","最大20件の PDF を選択してください。");return}
        sources=combined;results=[];feedback=""
    }
    private func prepare() {
        guard !busy,!sources.isEmpty else{return}
        var target:Int?
        if useTarget {
            guard let mb=Double(targetMB),mb.isFinite,mb>0,mb<=128 else {feedback=t("请输入有效的目标大小。","Enter a valid target size.","有効な目標サイズを入力してください。");return}
            target=max(1,Int(mb*1_000_000))
        }
        var parameters:LocalPDFCompression.Parameters?
        if !useTarget && useCustom {
            guard let quality=Int(customQuality),let dpi=Int(customDPI),(1...100).contains(quality),(72...600).contains(dpi) else {
                feedback=t("请输入有效的 JPEG 质量和 DPI。","Enter valid JPEG quality and DPI.","有効な JPEG 品質と DPI を入力してください。");return
            }
            parameters = .init(quality:quality,dpi:dpi)
        }
        let urls=sources,request=PDFWorker.Request(profile:profile,targetBytes:target,parameters:parameters),token=UUID()
        generation=token;busy=true;completed=0;results=[];feedback=""
        task=Task { @MainActor in
            var total=0
            for url in urls {
                if Task.isCancelled||generation != token {break}
                do {
                    let reader=Task.detached(priority:.userInitiated){try LocalPDFCompression.readSelected(url)}
                    let source=try await withTaskCancellationHandler{try await reader.value} onCancel:{reader.cancel()}
                    try Task.checkCancellation()
                    let result=try await PDFWorker.compress(source,request:request)
                    guard generation == token,!Task.isCancelled else{break}
                    let data=result.reduced ? result.data:nil
                    let added=data?.count ?? 0
                    guard added<=256*1024*1024-total else{throw ToolError("Batch prepared result limit exceeded.")}
                    total+=added
                    results.append(.init(name:url.lastPathComponent,original:result.originalBytes,output:result.data.count,target:result.targetBytes,rounds:result.attempted,profile:result.profile,parameters:result.parameters,data:data,error:nil))
                } catch is CancellationError {break}
                catch {
                    guard generation==token,!Task.isCancelled else{break}
                    results.append(.init(name:url.lastPathComponent,original:0,output:0,target:target,rounds:0,profile:nil,parameters:nil,data:nil,error:error.localizedDescription))
                }
                completed+=1
            }
            if generation==token {busy=false;task=nil;if Task.isCancelled {feedback=t("已取消，已生成结果仍可另存。","Cancelled; prepared results remain available.","キャンセルしました。生成済み結果は保存できます。")}}
        }
    }
    private func saveOne(_ name:String,data:Data) {
        let panel=NSSavePanel();panel.allowedContentTypes=[.pdf];panel.nameFieldStringValue=URL(fileURLWithPath:name).deletingPathExtension().lastPathComponent+"-compressed.pdf"
        panel.begin{response in guard response == .OK,let url=panel.url else{return}
            let token=generation
            Task{@MainActor in
                do{try await Task.detached(priority:.utility){try LocalPDFCompression.exportNew(data,to:url)}.value
                    if generation==token{feedback=t("已保存新文件。","New file saved.","新しいファイルを保存しました。")}
                }catch{if generation==token{feedback=error.localizedDescription}}
            }
        }
    }
    private func saveBatch(){
        let frozen=results.filter{$0.data != nil}
        guard !frozen.isEmpty else{return}
        if NativePDFAcceptance.enabled {exportBatch(frozen,to:NativePDFAcceptance.batchFolder);return}
        let panel=NSOpenPanel();panel.canChooseFiles=false;panel.canChooseDirectories=true;panel.allowsMultipleSelection=false
        panel.begin{response in guard response == .OK,let folder=panel.url else{return};exportBatch(frozen,to:folder)}
    }
    private func exportBatch(_ frozen:[Prepared],to folder:URL) {
        let token=generation
        Task { @MainActor in
            let messages=await Task.detached(priority:.utility){()->[String] in
                var messages:[String]=[]
                for (index,result) in frozen.enumerated() {
                    guard let bytes=result.data else{continue}
                    let stem=URL(fileURLWithPath:result.name).deletingPathExtension().lastPathComponent
                    let file=folder.appendingPathComponent("MooTool-\(index+1)-\(String(stem.prefix(50)))-compressed.pdf")
                    do{try LocalPDFCompression.exportNew(bytes,to:file);messages.append("✓ "+file.lastPathComponent)}
                    catch{messages.append("✕ "+file.lastPathComponent+": "+error.localizedDescription)}
                };return messages
            }.value
            if generation==token{feedback=messages.joined(separator:"\n")}
        }
    }
}

import SwiftUI
import CoreImage.CIFilterBuiltins
import Vision
import PDFKit
import ImageIO
import UniformTypeIdentifiers
import MooToolNextCore

/// Private local QR session. Old drafts are frozen by AppStore; opening the
/// tool never regenerates, reads or exports any previous QR payload.
struct QRTool: View {
    @Bindable var draft:ToolDraft
    @Environment(\.appLanguage) private var language
    @State private var input=""
    @State private var level="M"
    @State private var result=""
    @State private var feedback=""
    @State private var prepared:Data?
    @State private var busy=false
    @State private var task:Task<Void,Never>?
    @State private var token=UUID()
    private func t(_ zh:String,_ en:String,_ ja:String)->String{switch language{case .zhCN:return zh;case .jaJP:return ja;default:return en}}
    var body:some View{
        VStack(spacing:0){
            HStack{
                Button(action:generate){Label(t("生成二维码","Generate","QR 生成"),systemImage:"qrcode")}.buttonStyle(.borderedProminent).disabled(busy||input.isEmpty).jsonAcceptanceControl("qr.generate")
                Picker(t("纠错","Correction","誤り訂正"),selection:$level){ForEach(["L","M","Q","H"],id:\.self){Text($0)}}.frame(width:125).disabled(busy)
                Spacer()
                if busy{Button{task?.cancel()}label:{Label(t("取消","Cancel","取消"),systemImage:"xmark.circle")}}
                Button(action:choose){Label(t("识别图片","Recognize image","画像を認識"),systemImage:"viewfinder")}.disabled(busy).jsonAcceptanceControl("qr.recognize")
                Button(action:export){Label(t("另存 PNG","Save PNG","PNG を保存"),systemImage:"square.and.arrow.down")}.disabled(busy||prepared==nil).jsonAcceptanceControl("qr.export")
            }.padding(12)
            Divider()
            if busy{ProgressView().controlSize(.small).padding(6)}
            PersistedHSplit(toolID:"qrCode",defaultLeading:360,minLeading:230,maxLeading:640){
                VStack(alignment:.leading,spacing:10){
                    Text(t("本地内容","Local payload","ローカル内容")).font(.headline)
                    Text(t("生成与识别仅在本机，不自动保存，不打开识别出的链接。","Generation and recognition stay on-device. No automatic storage or opening recognized links.","生成・認識はローカルのみ。自動保存やリンクを開く操作はありません。")).font(.caption).foregroundStyle(.secondary)
                    EditorPane(title:t("输入","Input","入力"),text:$input).disabled(busy)
                    HStack{
                        Text("\(input.utf8.count) / 2953 B").font(.caption).foregroundStyle(.secondary)
                        Spacer();Button(t("清除","Clear","消去")){input="";result="";prepared=nil;feedback=""}.disabled(busy)
                    }
                    EditorPane(title:t("识别文字","Recognized text","認識テキスト"),text:$result,editable:false)
                    Button(t("复制识别结果","Copy result","コピー")){FilePanels.copy(result)}.disabled(result.isEmpty)
                    if NativeMediaAcceptance.enabled && result==NativeMediaAcceptance.recognizedText{Color.clear.frame(width:1,height:1).jsonAcceptanceControl("qr.recognized")}
                }.padding(12)
            } trailing:{
                VStack(spacing:12){
                    if let prepared,let image=NSImage(data:prepared){
                        Image(nsImage:image).interpolation(.none).resizable().scaledToFit().frame(maxWidth:380,maxHeight:380).padding(16).jsonAcceptanceControl("qr.prepared")
                        Text(t("冻结 PNG · 修改输入后需重新生成","Prepared PNG · regenerate after edits","生成済み PNG・変更後に再生成")).font(.caption).foregroundStyle(.secondary)
                    }else{ContentUnavailableView(t("尚未生成二维码","No QR generated","QR が未生成"),systemImage:"qrcode",description:Text(t("输入文字后手动生成，或选择本地图片识别。","Enter text and generate, or select a local image to recognize.","入力して生成、または画像を選んで認識します。")))}
                }.frame(maxWidth:.infinity,maxHeight:.infinity)
            }
            if !feedback.isEmpty{Text(feedback).font(.caption).foregroundStyle(.secondary).padding(8).textSelection(.enabled)}
        }.onReceive(NotificationCenter.default.publisher(for:.nativeMediaTestQR)){_ in if NativeMediaAcceptance.enabled{input=NativeMediaAcceptance.generatedText}}
        .onChange(of:language){feedback=""}.onDisappear{token=UUID();task?.cancel();task=nil;busy=false;input="";result="";prepared=nil;feedback=""}
    }
    private func generate(){
        guard !busy else{return}
        let text=input,correction=level,current=UUID();token=current;busy=true;feedback="";prepared=nil
        task=Task{@MainActor in
            defer{if token==current{busy=false;task=nil}}
            let worker=Task.detached(priority:.userInitiated){try LocalMedia.generateQR(text,level:correction)}
            do{let bytes=try await withTaskCancellationHandler{try await worker.value}onCancel:{worker.cancel()}
                if token==current && !Task.isCancelled{prepared=bytes;feedback=t("已生成 PNG","PNG prepared","PNG 生成済み")}
            }catch{if token==current{feedback=error.localizedDescription}}
        }
    }
    private func choose(){if NativeMediaAcceptance.enabled{recognize(NativeMediaAcceptance.qrSource);return};FilePanels.open(types:[.image]){urls in if let url=urls.first{recognize(url)}}}
    private func recognize(_ url:URL){
        guard !busy else{return}
        let current=UUID();token=current;busy=true;result="";feedback=""
        task=Task{@MainActor in
            defer{if token==current{busy=false;task=nil}}
            let worker=Task.detached(priority:.userInitiated){try await PDFWorker.recognizeQR(LocalMedia.readSelected(url))}
            do{let values=try await withTaskCancellationHandler{try await worker.value}onCancel:{worker.cancel()}
                if token==current && !Task.isCancelled{result=values.joined(separator:"\n\n");feedback=t("识别完成","Recognition complete","認識完了")}
            }catch{if token==current{feedback=error.localizedDescription}}
        }
    }
    private func export(){
        guard let frozen=prepared else{return}
        if NativeMediaAcceptance.enabled{savePNG(frozen,to:NativeMediaAcceptance.qrOutput);return}
        let panel=NSSavePanel();panel.allowedContentTypes=[.png];panel.nameFieldStringValue="MooTool-qr.png"
        let current=token
        panel.begin{response in guard response == .OK,let url=panel.url,current==token else{return};savePNG(frozen,to:url)}
    }
    private func savePNG(_ frozen:Data,to url:URL){
        let current=token
        Task{@MainActor in
            do{try await Task.detached(priority:.utility){try LocalMedia.exportNew(frozen,to:url)}.value
                if token==current{feedback=t("已另存 PNG","New PNG saved","PNG 保存済み")}
            }catch{if token==current{feedback=error.localizedDescription}}
        }
    }

}

struct ColorTool: View {
    @Bindable var draft: ToolDraft
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @State private var color = Color(red: 79.0/255, green: 131.0/255, blue: 204.0/255)
    @State private var committedColor=LocalColor(red:UInt8(79),green:UInt8(131),blue:UInt8(204))
    @State private var sampler: NSColorSampler?
    @State private var favoritesOpen = false
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    var body: some View {
        ToolPage(tool: Catalog.tool("colorBoard"), draft: draft) {
            ColorPicker(AppLocalization.string("color.choose", language: language), selection: Binding(get:{color},set:{color=$0;update()}), supportsOpacity: false).frame(width: 160)
            Button(AppLocalization.string("color.screenPick", language: language)) { pickColor() }.disabled(sampler != nil)
            TextField("#4F83CC", text: $draft.input).textFieldStyle(.roundedBorder).frame(width: 120).onSubmit(parse)
            Button(AppLocalization.string("color.applyHex", language: language), action: parse).jsonAcceptanceControl("color.apply")
            Button(AppLocalization.string("tool.favorites", language: language), systemImage: "star") { favoritesOpen = true }
        } content: {
            PersistedHSplit(toolID: "colorBoard", defaultLeading: 320, minLeading: 220, maxLeading: 560) {
                RoundedRectangle(cornerRadius: 18).fill(color).overlay {
                    VStack(spacing: 10) { Text(committedColor.hex).font(.system(size: 34, weight: .medium, design: .monospaced)).minimumScaleFactor(0.6); Text(loc("color.preview.title")).font(.title3) }.foregroundStyle(contrastColor)
                }.padding(24)
            } trailing: {
                EditorPane(title: AppLocalization.string("color.values", language: language), text: $draft.output, editable: false)
            }
        }.onChange(of:draft.externalColorRevision){_,_ in parse()}
        .onAppear {
            if draft.input.isEmpty { update() }
            else if LocalColor(hex:draft.input) != nil {parse()}
            else {
                if let saved=LocalColor(hex:draft.option){let (r,g,b)=saved.normalized;committedColor=saved;color=Color(red:r,green:g,blue:b)}
                parse()
            }
        }.onChange(of:language){_,_ in
            let input=draft.input,error=draft.error;apply(committedColor);draft.input=input
            if error != nil{draft.error=loc("color.hexInvalid")}
        }
        .sheet(isPresented: $favoritesOpen) {
            ToolFavoritesSheet(kind: .color, currentValue: draft.input) { hex in
                draft.input = hex
                parse()
            }.environment(store)
        }
    }
    private var contrastColor: Color {committedColor.prefersBlack ? .black:.white}
    private func pickColor(){
        guard sampler==nil else{return}
        let revision=draft.operationRevision
        let current=NSColorSampler();sampler=current
        current.show{value in
            // The sampler return is asynchronous; do not overwrite a newer edit.
            let result=value?.usingColorSpace(.sRGB).flatMap{LocalColor(red:Double($0.redComponent),green:Double($0.greenComponent),blue:Double($0.blueComponent))}
            Task{@MainActor in
                defer{sampler=nil}
                guard draft.operationRevision==revision,store.selected=="colorBoard",let result else{return}
                let (r,g,b)=result.normalized;color=Color(red:r,green:g,blue:b);apply(result)
            }
        }
    }
    private func parse() {
        guard let value=LocalColor(hex:draft.input) else {
            draft.error=AppLocalization.string("color.hexInvalid",language:language)
            return
        }
        let (r,g,b)=value.normalized;color=Color(red:r,green:g,blue:b);apply(value)
    }
    private func update() {
        guard let c=NSColor(color).usingColorSpace(.sRGB),
              let value=LocalColor(red:Double(c.redComponent),green:Double(c.greenComponent),blue:Double(c.blueComponent)) else{return}
        apply(value)
    }
    private func apply(_ value:LocalColor){
        committedColor=value
        let (r,g,b)=value.normalized,(h,s,l)=value.hsl
        draft.input=value.hex;draft.option=value.hex
        let contrastTitle=language == .zhCN ? "预览文字对比度" : language == .jaJP ? "プレビュー文字のコントラスト" : "Preview text contrast"
        draft.output="\(loc("color.label.hex"))  \(value.hex)\n\n\(loc("color.label.rgb"))  \(value.red), \(value.green), \(value.blue)\n\n"
            + String(format:"\(loc("color.label.hsl"))  %.0f°, %.1f%%, %.1f%%\n\n\(contrastTitle)  %.2f:1\n\n\(loc("color.label.swiftUI"))\nColor(red: %.3f, green: %.3f, blue: %.3f)",h,s*100,l*100,value.bestContrast,r,g,b)
        draft.error=nil
    }

}

/// Local, private image conversion session. Selected files are read only when
/// preparing, parsed by the independent bounded worker, and never overwritten.
struct ImageTool:View{
    @Bindable var draft:ToolDraft
    @Environment(\.appLanguage) private var language
    @Environment(AppStore.self) private var store
    private struct Source:Identifiable,Sendable{
        let id=UUID(),name:String
        let url:URL?
        let captured:Data?
        init(url:URL){self.url=url;name=url.lastPathComponent;captured=nil}
        init(data:Data){url=nil;name="Screenshot.png";captured=data}
    }
    private struct Output:Identifiable,Sendable{
        let id:UUID,name:String,result:LocalMedia.Result
    }
    @State private var sources:[Source]=[]
    @State private var outputs:[Output]=[]
    @State private var failures:[UUID:String]=[:]
    @State private var selected:UUID?
    @State private var format=LocalMedia.Format.png
    @State private var maxSide="2048"
    @State private var quality=85.0
    @State private var whiteMatte=false
    @State private var watermark=""
    @State private var feedback=""
    @State private var ocrLanguage=LocalMedia.OCRLanguage.english
    @State private var ocrText:String?
    @State private var ocrFeedback=""
    @State private var ocrSource:UUID?
    @State private var ocrBusy=false
    @State private var busy=false
    @State private var progress=0
    @State private var generation=UUID()
    @State private var task:Task<Void,Never>?
    private func t(_ zh:String,_ en:String,_ ja:String)->String{switch language{case .zhCN:return zh;case .jaJP:return ja;default:return en}}
    var body:some View{
        VStack(spacing:0){
            HStack(spacing:8){
                Button(action:choose){Label(t("添加图片","Add images","画像を追加"),systemImage:"folder")}.disabled(busy).jsonAcceptanceControl("image.choose")
                Button(action:screenshot){Label(t("区域截图","Capture region","範囲を撮影"),systemImage:"viewfinder")}.disabled(busy || sources.count>=20)
                Spacer()
                if busy{Button{task?.cancel()}label:{Label(t("取消","Cancel","取消"),systemImage:"xmark.circle")}}
                Button(action:prepare){Label(t("准备转换","Prepare","変換を準備"),systemImage:"wand.and.stars")}.buttonStyle(.borderedProminent).disabled(busy||sources.isEmpty).jsonAcceptanceControl("image.prepare")
                Button(action:export){Label(t("另存结果","Save results","結果を保存"),systemImage:"square.and.arrow.down")}.disabled(busy||outputs.isEmpty).jsonAcceptanceControl("image.export")
            }.padding(12)
            Divider()
            if busy && !ocrBusy{ProgressView(value:Double(progress),total:Double(max(1,sources.count))).controlSize(.small).padding(.horizontal,12).padding(.vertical,5)}
            PersistedHSplit(toolID:"image",defaultLeading:310,minLeading:220,maxLeading:540){
                VStack(alignment:.leading,spacing:10){
                    HStack{Text(t("图片队列","Image queue","画像キュー")).font(.headline);Spacer();Text("\(sources.count) / 20").font(.caption).foregroundStyle(.secondary)}
                    if sources.isEmpty{
                        ContentUnavailableView(t("尚未选择图片","No images selected","画像が未選択"),systemImage:"photo.on.rectangle.angled",description:Text(t("添加本地图片，或明确选择屏幕区域。","Choose local images or explicitly capture a region.","ローカル画像または範囲撮影を選択。")))
                    }else{
                        List(selection:$selected){
                            ForEach(sources){source in
                                HStack{
                                    Image(systemName:failures[source.id] != nil ? "exclamationmark.circle" : outputs.contains(where:{$0.id==source.id}) ? "checkmark.circle" : "photo").foregroundStyle(failures[source.id] != nil ? Color.orange:Color.secondary)
                                    VStack(alignment:.leading,spacing:3){
                                        Text(source.name).lineLimit(1)
                                        if let output=outputs.first(where:{$0.id==source.id}){
                                            Text("\(ByteCountFormatter.string(fromByteCount:Int64(output.result.originalBytes),countStyle:.file)) → \(ByteCountFormatter.string(fromByteCount:Int64(output.result.data.count),countStyle:.file))").font(.caption).foregroundStyle(.secondary)
                                        }else if let error=failures[source.id]{Text(error).font(.caption).foregroundStyle(.secondary).lineLimit(2)}
                                    }
                                    Spacer()
                                    Button{sources.removeAll{$0.id==source.id};outputs.removeAll{$0.id==source.id};failures[source.id]=nil;if selected==source.id{selected=sources.first?.id}}label:{Image(systemName:"xmark.circle")}.buttonStyle(.borderless).disabled(busy)
                                }.tag(source.id)
                            }
                        }.listStyle(.inset(alternatesRowBackgrounds:false))
                    }
                    Text(t("仅本地 · 单份 32 MiB / 24 MP · 批量输入及结果各 128 MiB","Local only · 32 MiB / 24 MP each · 128 MiB batch input and output","ローカルのみ · 1件32 MiB / 24 MP · 入出力各128 MiB")).font(.caption).foregroundStyle(.secondary)
                }.padding(12)
            } trailing:{
                ScrollView{
                    VStack(alignment:.leading,spacing:14){
                        GroupBox(t("转换参数","Conversion settings","変換設定")){
                            VStack(alignment:.leading,spacing:10){
                                Picker(t("格式","Format","形式"),selection:$format){ForEach(LocalMedia.Format.allCases,id:\.self){Text($0.rawValue.uppercased()).tag($0)}}.pickerStyle(.segmented)
                                HStack{Text(t("最长边上限","Maximum edge","最大辺"));TextField("2048",text:$maxSide).textFieldStyle(.roundedBorder).frame(width:72);Text("px").foregroundStyle(.secondary);Spacer()}
                                if format == .jpeg{
                                    HStack{Text(t("质量","Quality","品質"));Slider(value:$quality,in:1...100,step:1);Text("\(Int(quality))%").monospacedDigit()}
                                    Toggle(t("透明区域使用白底","Use white background for alpha","透明部分を白背景にする"),isOn:$whiteMatte)
                                }
                                TextField(t("可选水印","Optional watermark","透かし（任意）"),text:$watermark).textFieldStyle(.roundedBorder).help(t("文字水印最多 256 字节","Text watermark, maximum 256 bytes","文字透かしは最大256バイト"))
                            }.padding(6).disabled(busy)
                        }
                        GroupBox(t("本地文字识别","Local text recognition","ローカル文字認識")){
                            VStack(alignment:.leading,spacing:8){
                                Text(t("识别队列中选中的原始图片。系统 Vision 本地处理；首次识别可能需要一些时间，不自动保存结果。","Recognize text in the selected original image. Vision runs locally; initial recognition may take a moment. Results are never auto-saved.","選択した元画像を認識。Vision はローカル処理です。初回は時間がかかる場合があり、結果は自動保存しません。")).font(.caption).foregroundStyle(.secondary)
                                Picker(t("识别语言","Recognition language","認識言語"),selection:$ocrLanguage){
                                    Text("English").tag(LocalMedia.OCRLanguage.english)
                                    Text("简体中文").tag(LocalMedia.OCRLanguage.simplifiedChinese)
                                    Text("繁體中文").tag(LocalMedia.OCRLanguage.traditionalChinese)
                                    Text("日本語").tag(LocalMedia.OCRLanguage.japanese)
                                }.disabled(busy)
                                Button(action:recognize){Label(t("识别选中图片","Recognize selected image","選択画像を認識"),systemImage:"text.viewfinder")}.disabled(busy || selected==nil).jsonAcceptanceControl("image.ocr")
                                if ocrBusy{ProgressView().controlSize(.small)}
                                if let text=ocrText,ocrSource==selected{
                                    if text.isEmpty{Text(t("未识别到文字","No text recognized","文字を認識できませんでした")).foregroundStyle(.secondary).font(.caption)}
                                    else{
                                        CodeEditor(text:.constant(text),editable:false).frame(minHeight:100,idealHeight:140,maxHeight:180).jsonAcceptanceControl("image.ocr.result")
                                        HStack{
                                            Button(t("复制","Copy","コピー"),systemImage:"doc.on.doc"){FilePanels.copy(text)}
                                            Button(t("另存文本","Save text","保存"),systemImage:"square.and.arrow.down"){FilePanels.saveText(text)}.help(t("另存识别文本","Save recognized text","認識テキストを保存"))
                                        }.disabled(busy)
                                    }
                                }
                                if !ocrFeedback.isEmpty{Text(ocrFeedback).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)}
                            }.padding(6)
                        }
                        if let result=outputs.first(where:{$0.id==selected}) ?? outputs.first{
                            GroupBox(t("已准备的结果","Prepared result","生成済み結果")){
                                VStack(alignment:.leading,spacing:8){
                                    Text(result.name).font(.headline).lineLimit(1)
                                    Text("\(result.result.width) × \(result.result.height) px · \(result.result.format.rawValue.uppercased()) · \(ByteCountFormatter.string(fromByteCount:Int64(result.result.data.count),countStyle:.file))").font(.caption).foregroundStyle(.secondary)
                                    if let cg=preview(result.result){Image(decorative:cg,scale:1).resizable().scaledToFit().frame(maxWidth:.infinity,maxHeight:220).padding(8)}
                                    Text(t("此结果已冻结。调整参数后需重新准备；原始图片不会修改。","This result is frozen. Re-prepare after editing settings; original files remain unchanged.","結果を固定済み。設定変更後は再準備。原本は変更しません。")).font(.caption).foregroundStyle(.secondary)
                                }.padding(6)
                            }
                        }else{ContentUnavailableView(t("准备本地转换","Prepare local conversion","ローカル変換を準備"),systemImage:"photo.badge.checkmark",description:Text(t("选择格式和尺寸，准备后可查看结果，无覆盖另存。","Choose format and size, review prepared results, then save new copies.","形式とサイズを指定し、結果を確認して別名保存。"))).frame(minHeight:180)}
                        if !feedback.isEmpty{Text(feedback).font(.caption).foregroundStyle(.secondary).textSelection(.enabled).jsonAcceptanceControl("image.feedback")}
                    }.padding(12).frame(maxWidth:.infinity,alignment:.leading)
                }
            }
        }.dropDestination(for:URL.self){urls,_ in append(urls);return !busy}
        .onChange(of:language){feedback="";ocrFeedback=""}
        .onChange(of:selected){_,_ in clearOCR();if ocrBusy{task?.cancel()}}
        .onChange(of:ocrLanguage){_,_ in clearOCR()}
        .onAppear{consumeTrayCapture()}
        .onChange(of:draft.imageCaptureRequest){_,_ in consumeTrayCapture()}
        .onDisappear{generation=UUID();task?.cancel();task=nil;busy=false;sources=[];outputs=[];failures=[:];watermark="";feedback="";ocrBusy=false;clearOCR();draft.imageCaptureRequest=nil}
    }
    private func clearOCR(){ocrText=nil;ocrSource=nil;ocrFeedback=""}
    private func recognize(){
        guard !busy,let source=sources.first(where:{$0.id==selected}) else{return}
        let token=UUID(),requested=ocrLanguage
        generation=token;busy=true;ocrBusy=true;clearOCR();progress=0
        task=Task{@MainActor in
            defer{if generation==token{busy=false;ocrBusy=false;task=nil}}
            do{
                let reader=Task.detached(priority:.userInitiated){()->Data in
                    if let captured=source.captured{return captured}
                    guard let url=source.url else{throw ToolError("No selected source")}
                    return try LocalMedia.readSelected(url)
                }
                let bytes=try await withTaskCancellationHandler{try await reader.value}onCancel:{reader.cancel()}
                let text=try await PDFWorker.recognizeText(bytes,language:requested)
                try Task.checkCancellation()
                guard generation==token,selected==source.id,ocrLanguage==requested else{return}
                ocrSource=source.id;ocrText=text
            }catch{
                guard generation==token,selected==source.id,ocrLanguage==requested else{return}
                ocrFeedback=Task.isCancelled ? t("识别已取消","Recognition cancelled","認識を取消しました") : t("识别失败。请检查图片、语言支持及大小限制。","Recognition failed. Check the image, language availability and size limits.","認識に失敗しました。画像・対応言語・サイズ制限をご確認ください。")
            }
        }
    }
    private func preview(_ r:LocalMedia.Result)->CGImage?{
        guard let provider=CGDataProvider(data:r.previewRGBA as CFData)else{return nil}
        return CGImage(width:r.previewWidth,height:r.previewHeight,bitsPerComponent:8,bitsPerPixel:32,bytesPerRow:r.previewWidth*4,space:CGColorSpace(name:CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGBitmapInfo(rawValue:CGImageAlphaInfo.premultipliedLast.rawValue|CGBitmapInfo.byteOrder32Big.rawValue),provider:provider,decode:nil,shouldInterpolate:true,intent:.defaultIntent)
    }
    private func choose(){
        if NativeMediaAcceptance.enabled{append(NativeMediaAcceptance.imageSources);return}
        let token=generation
        FilePanels.open(types:[.image],multiple:true){urls in if generation==token{append(urls)}}
    }
    private func append(_ urls:[URL]){
        guard !busy else{return}
        var seen=Set(sources.compactMap(\.url))
        let new=urls.filter{$0.isFileURL && seen.insert($0).inserted}
        guard sources.count+new.count<=20 else{feedback=t("最多 20 张图片","At most 20 images","最大20件");return}
        sources+=new.map{Source(url:$0)};selected=selected ?? sources.first?.id
    }
    private func consumeTrayCapture(){
        guard let request=draft.imageCaptureRequest else{return}
        draft.imageCaptureRequest=nil
        guard store.selected=="image",store.navigationRevision==request else{return}
        if NativeMediaAcceptance.enabled{
            // A marker-bound fixture exercises the routing without prompting
            // system screenshot permissions or sampling the user's desktop.
            append(NativeMediaAcceptance.imageSources);return
        }
        screenshot()
    }
    private func screenshot(){
        guard !busy,sources.count<20,!sources.contains(where:{$0.captured != nil}) else{feedback=t("请先移除上一张截图","Remove the previous screenshot first","前のスクリーンショットを削除してください");return}
        let token=UUID();generation=token;busy=true;feedback="";progress=0
        task=Task{@MainActor in
            defer{if generation==token{busy=false;task=nil}}
            let directory=FileManager.default.temporaryDirectory.appendingPathComponent("MooTool-media-"+UUID().uuidString)
            do{
                try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
                defer{try? FileManager.default.removeItem(at:directory)}
                let path=directory.appendingPathComponent("region.png")
                _=try await ProcessRunner.run(executable:"/usr/sbin/screencapture",arguments:["-i","-x","-t","png",path.path],timeout:120,requireSuccess:true)
                try Task.checkCancellation()
                let reader=Task.detached{try LocalMedia.readSelected(path)}
                let bytes=try await withTaskCancellationHandler{try await reader.value}onCancel:{reader.cancel()}
                if generation==token && !Task.isCancelled{let source=Source(data:bytes);sources.append(source);selected=source.id;feedback=t("区域已选取，等待转换","Region selected; prepare conversion","範囲を選択済み")}
            }catch{if generation==token{feedback=t("截图取消或权限不足","Capture cancelled or permission unavailable","取消または権限なし")}}
        }
    }
    private func prepare(){
        guard !busy,!sources.isEmpty,let edge=Int(maxSide),(1...LocalMedia.maxSide).contains(edge),watermark.utf8.count<=256 else{feedback=t("检查尺寸与水印长度","Check maximum edge and watermark length","サイズと透かし長を確認");return}
        let frozen=sources,request=PDFWorker.MediaRequest(format:format,maxDimension:edge,quality:Int(quality),whiteMatte:whiteMatte,watermark:watermark)
        let token=UUID();generation=token;busy=true;outputs=[];failures=[:];progress=0;feedback=""
        task=Task{@MainActor in
            defer{if generation==token{busy=false;task=nil}}
            var inputTotal=0,outputTotal=0
            for source in frozen{
                do{
                    try Task.checkCancellation()
                    let reader=Task.detached(priority:.userInitiated){()->Data in if let captured=source.captured{return captured};guard let url=source.url else{throw ToolError("No selected source")};return try LocalMedia.readSelected(url)}
                    let bytes=try await withTaskCancellationHandler{try await reader.value}onCancel:{reader.cancel()}
                    guard bytes.count<=128*1024*1024-inputTotal else{throw ToolError("Batch input limit (128 MiB) reached.")}
                    inputTotal+=bytes.count
                    let result=try await PDFWorker.transformMedia(bytes,request:request)
                    try Task.checkCancellation()
                    guard result.data.count<=128*1024*1024-outputTotal else{throw ToolError("Batch result limit (128 MiB) reached.")}
                    guard generation==token else{return}
                    outputTotal+=result.data.count;outputs.append(Output(id:source.id,name:source.name,result:result))
                }catch is CancellationError{break}
                catch{if generation==token{failures[source.id]=error.localizedDescription}}
                if generation==token{progress+=1}
            }
            if generation==token{feedback=Task.isCancelled ? t("已取消，保留完成结果","Cancelled; completed results kept","取消・完了結果は保持") : "\(outputs.count) / \(frozen.count) · "+t("准备完成","prepared","準備済み");selected=outputs.first?.id ?? selected}
        }
    }
    private func export(){
        guard !busy,!outputs.isEmpty else{return}
        let frozen=outputs,token=generation
        if NativeMediaAcceptance.enabled{exportBatch(frozen,folder:NativeMediaAcceptance.imageFolder);return}
        let panel=NSOpenPanel();panel.canChooseDirectories=true;panel.canChooseFiles=false;panel.allowsMultipleSelection=false
        panel.begin{response in
            guard response == .OK,let folder=panel.url,generation==token else{return}
            exportBatch(frozen,folder:folder)
        }
    }
    private func exportBatch(_ frozen:[Output],folder:URL){
            let token=generation
            busy=true;progress=0
            task=Task{@MainActor in
                defer{if generation==token{busy=false;task=nil}}
                var saved=0,failed=0
                for (i,item) in frozen.enumerated(){
                    if Task.isCancelled{break}
                    let stem=String(item.name.split(separator:".").dropLast().joined(separator:".").prefix(80)).map{($0.isLetter||$0.isNumber||$0=="-"||$0=="_") ? $0:"-"}
                    let name=String(format:"MooTool-%02d-",i+1)+String(stem)+"."+item.result.format.extensionName
                    let path=folder.appendingPathComponent(name)
                    do{try await Task.detached(priority:.utility){try LocalMedia.exportNew(item.result.data,to:path)}.value;saved+=1}catch{failed+=1}
                    if generation==token{progress+=1}
                }
                if generation==token{feedback="\(saved) "+t("份已保存","saved","件保存")+" · \(failed) "+t("失败","failed","失敗")+" · \(frozen.count-saved-failed) "+t("未处理","not processed","未処理")}
            }
    }
}

/// Organize selected plain PDFs through the isolated PDF worker. The main
/// process receives already validated data, text and bounded raw RGBA pixels.
struct PDFOrganizationPanel: View {
    @Bindable var draft: ToolDraft
    @Environment(\.appLanguage) private var language
    @State private var sources:[Source]=[]
    @State private var prepared:LocalPDFCompression.Organization?
    @State private var task:Task<Void,Never>?
    @State private var busy=false
    @State private var generation=UUID()
    @State private var feedback=""
    @State private var showText=false
    private struct Source:Identifiable,Sendable {
        let id=UUID()
        let url:URL
        var pages=""
    }
    private func t(_ zh:String,_ en:String,_ ja:String)->String{
        switch language {case .zhCN:return zh;case .jaJP:return ja;default:return en}
    }
    var body:some View{
        VStack(spacing:0){
            HStack{
                Button(action:select){Label(t("添加 PDF","Add PDFs","PDF を追加"),systemImage:"plus")}.disabled(busy).jsonAcceptanceControl("pdf.organize.choose")
                if busy {Button{task?.cancel()}label:{Label(t("取消","Cancel","キャンセル"),systemImage:"xmark.circle")}}
                else {Button(action:prepare){Label(t("准备整理","Prepare","整理準備"),systemImage:"doc.on.doc")}.buttonStyle(.borderedProminent).disabled(sources.isEmpty).jsonAcceptanceControl("pdf.organize.prepare")}
                Spacer()
                Button(action:export){Label(t("另存","Save as","別名で保存"),systemImage:"square.and.arrow.down")}.disabled(busy||prepared==nil).jsonAcceptanceControl("pdf.organize.export")
            }.padding(10)
            if busy{ProgressView().controlSize(.small).padding(6)}
            if !feedback.isEmpty{Text(feedback).font(.caption).foregroundStyle(.secondary).padding(6).textSelection(.enabled)}
            Divider()
            PersistedHSplit(toolID:"pdf",defaultLeading:250,minLeading:190,maxLeading:350){
                ScrollView{
                    VStack(alignment:.leading,spacing:10){
                        Text(t("文件及页码顺序","File and page order","ファイル・ページ順序")).font(.headline)
                        Text(t("留空代表全部；例如 3,1-2 或 5-3。复杂结构将拒绝，文档级元数据不转移。","Blank means all; e.g. 3,1-2 or 5-3. Complex structures are rejected; document metadata is not transferred.","空欄は全ページ。例: 3,1-2・5-3。複雑な構造は拒否し文書メタデータを引き継ぎません。")).font(.caption).foregroundStyle(.secondary)
                        ForEach($sources){$source in
                            let index=sources.firstIndex(where:{$0.id==source.id}) ?? 0
                            VStack(alignment:.leading,spacing:5){
                                Text("\(index+1). "+source.url.lastPathComponent).lineLimit(2).font(.callout)
                                TextField(t("页码","Pages","ページ"),text:$source.pages).textFieldStyle(.roundedBorder)
                                HStack{
                                    Button{sources.swapAt(index,index-1);prepared=nil}label:{Image(systemName:"arrow.up")}.disabled(index==0)
                                    Button{sources.swapAt(index,index+1);prepared=nil}label:{Image(systemName:"arrow.down")}.disabled(index+1==sources.count)
                                    Spacer()
                                    Button{sources.remove(at:index);prepared=nil}label:{Image(systemName:"minus.circle")}
                                }.buttonStyle(.borderless)
                            }.padding(8).background(.quaternary.opacity(0.4),in:RoundedRectangle(cornerRadius:8))
                        }
                    }.padding(12).disabled(busy)
                }
            } trailing:{
                if let prepared{
                    VStack(spacing:0){
                        HStack{
                            Text("\(prepared.pages) p · "+String(format:"%.2f MB",Double(prepared.data.count)/1e6)).monospacedDigit().jsonAcceptanceControl("pdf.organize.ready")
                            Spacer()
                            Picker("",selection:$showText){
                                Text(t("首页预览","First page","先頭ページ")).tag(false)
                                Text(t("提取文字","Extracted text","抽出テキスト")).tag(true)
                            }.pickerStyle(.segmented).labelsHidden().fixedSize()
                        }.padding(10)
                        Text(t("参数修改后重新生成；另存的是已准备结果。","Re-prepare after edits; export saves the prepared result.","編集後は再生成。保存は生成済み結果です。")).font(.caption).foregroundStyle(.secondary).padding(.horizontal,10)
                        Divider()
                        if showText{ScrollView{Text(prepared.text.isEmpty ? t("没有可提取文字","No selectable text","抽出可能なテキストなし") : prepared.text).textSelection(.enabled).frame(maxWidth:.infinity,alignment:.leading).padding(12)}}
                        else if let image=preview(prepared){Image(decorative:image,scale:1).resizable().scaledToFit().padding(20).frame(maxWidth:.infinity,maxHeight:.infinity)}
                    }
                }else{ContentUnavailableView(t("准备 PDF 整理","Prepare PDF organization","PDF 整理を準備"),systemImage:"doc.on.doc",description:Text(t("选择文件、确认页码和顺序，再在独立本地进程中生成。","Choose files and order, then generate in the isolated local worker.","ファイル・順序を選び、独立したローカルプロセスで生成します。")))}
            }
        }.dropDestination(for:URL.self){urls,_ in append(urls);return !busy}
        .onDisappear{generation=UUID();task?.cancel();task=nil;busy=false;prepared=nil;sources=[]}
    }
    private func preview(_ result:LocalPDFCompression.Organization)->CGImage?{
        guard let provider=CGDataProvider(data:result.previewRGBA as CFData)else{return nil}
        return CGImage(width:result.previewWidth,height:result.previewHeight,bitsPerComponent:8,bitsPerPixel:32,bytesPerRow:result.previewWidth*4,
          space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGBitmapInfo(rawValue:CGImageAlphaInfo.premultipliedLast.rawValue),provider:provider,decode:nil,shouldInterpolate:true,intent:.defaultIntent)
    }
    private func select(){if NativePDFAcceptance.enabled {append(NativePDFAcceptance.sources)} else {FilePanels.open(types:[.pdf],multiple:true){append($0)}}}
    private func append(_ urls:[URL]){
        guard !busy,!urls.isEmpty else{return}
        let existing=Set(sources.map(\.url))
        let new=urls.filter{!existing.contains($0)}
        guard sources.count+new.count<=20 else{feedback=t("最多 20 份","At most 20 documents","最大20件");return}
        sources+=new.map{Source(url:$0)};prepared=nil;feedback=""
    }
    private func prepare(){
        guard !busy,!sources.isEmpty else{return}
        let frozen=sources,token=UUID();generation=token;busy=true;prepared=nil;feedback=""
        task=Task{@MainActor in
            defer{if generation==token{busy=false;task=nil}}
            do{
                let reader=Task.detached(priority:.userInitiated){()->(Data,[LocalPDFCompression.PageSelection]) in
                    var body=Data(),selections:[LocalPDFCompression.PageSelection]=[]
                    for source in frozen{
                        try Task.checkCancellation()
                        let bytes=try LocalPDFCompression.readSelected(source.url)
                        guard bytes.count<=LocalPDFCompression.maxSourceBytes-body.count,source.pages.utf8.count<=120 else{throw ToolError("Source total or range exceeds limit.")}
                        selections.append(.init(bytes:bytes.count,range:source.pages));body.append(bytes)
                    }
                    return (body,selections)
                }
                let (body,selections)=try await withTaskCancellationHandler{try await reader.value}onCancel:{reader.cancel()}
                try Task.checkCancellation()
                let result=try await PDFWorker.organize(body,selections:selections)
                guard generation==token,!Task.isCancelled else{return}
                prepared=result;showText=false
            }catch is CancellationError{if generation==token{feedback=t("已取消","Cancelled","キャンセルしました")}}
            catch{if generation==token{feedback=error.localizedDescription}}
        }
    }
    private func export(){
        guard let frozen=prepared else{return}
        if NativePDFAcceptance.enabled {exportPrepared(frozen,to:NativePDFAcceptance.organized);return}
        let panel=NSSavePanel();panel.allowedContentTypes=[.pdf];panel.nameFieldStringValue="MooTool-organized.pdf"
        panel.begin{response in guard response == .OK,let url=panel.url else{return};exportPrepared(frozen,to:url)}
    }
    private func exportPrepared(_ frozen:LocalPDFCompression.Organization,to url:URL){
        let token=generation
        Task{@MainActor in
            do{try await Task.detached(priority:.utility){try LocalPDFCompression.exportNew(frozen.data,to:url)}.value
                if generation==token{feedback=t("已保存新文件","New file saved","新しいファイルを保存しました")}
            }catch{if generation==token{feedback=error.localizedDescription}}
        }
    }
}

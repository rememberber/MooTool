import SwiftUI
import Translation
import MooToolNextCore

struct MessageBoardTool: View {
    @Bindable var draft: ToolDraft
    @Environment(\.appLanguage) private var language
    @State private var presenter = MessageBoardFullscreenPresenter()
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    private var board: Binding<MessageBoardOptions> {
        Binding(
            get: {
                if draft.messageBoard == nil { draft.messageBoard = MessageBoardOptions() }
                return draft.messageBoard!
            },
            set: { draft.messageBoard = $0 })
    }
    var body: some View {
        let options = board.wrappedValue
        let background = MessageBoardColorCoding.color(hex: options.backgroundHex) ?? .yellow
        let foreground = MessageBoardColorCoding.color(hex: options.foregroundHex) ?? .black
        let textAlignment: TextAlignment = options.alignment == "left" ? .leading : .center
        ToolPage(tool: Catalog.tool("messageBoard"), draft: draft) {
            Menu(loc("messageBoard.presets")) {
                ForEach(MessageBoardThemes.presets) { preset in
                    Button {
                        draft.input = loc("messageBoard.preset.\(preset.id)")
                        board.wrappedValue.backgroundHex = preset.backgroundHex
                        board.wrappedValue.foregroundHex = preset.foregroundHex
                    } label: {
                        Text(loc("messageBoard.preset.\(preset.id)"))
                    }
                }
            }
            Picker(loc("messageBoard.alignment"), selection: Binding(get: { board.wrappedValue.alignment }, set: { board.wrappedValue.alignment = $0 })) {
                Text(loc("messageBoard.alignCenter")).tag("center")
                Text(loc("messageBoard.alignLeft")).tag("left")
            }.frame(width: 140)
            ColorPicker(loc("messageBoard.background"), selection: Binding(
                get: { background },
                set: { board.wrappedValue.backgroundHex = MessageBoardColorCoding.hex($0) }))
                .frame(width: 90)
            ColorPicker(loc("messageBoard.foreground"), selection: Binding(
                get: { foreground },
                set: { board.wrappedValue.foregroundHex = MessageBoardColorCoding.hex($0) }))
                .frame(width: 90)
            Slider(value: Binding(get: { board.wrappedValue.fontSize }, set: { board.wrappedValue.fontSize = $0 }), in: 28...160)
                .frame(width: 130)
            PrimaryButton(title: AppLocalization.string("tool.fullscreen", language: language), symbol: "arrow.up.left.and.arrow.down.right") {
                presenter.present(
                    text: draft.input,
                    size: board.wrappedValue.fontSize,
                    background: background,
                    foreground: foreground,
                    alignment: textAlignment,
                    windowTitle: loc("messageBoard.windowTitle"))
            }
        } content: {
            VStack(spacing: 14) {
                TextField(loc("messageBoard.placeholder"), text: $draft.input).textFieldStyle(.roundedBorder).font(.title3)
                BoardDisplay(text: draft.input, size: board.wrappedValue.fontSize, background: background, foreground: foreground, alignment: textAlignment)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                Text(loc("messageBoard.hint")).font(.caption).foregroundStyle(.secondary)
            }
        }
        .onAppear {
            if draft.messageBoard == nil { draft.messageBoard = MessageBoardOptions() }
            if draft.input.isEmpty { draft.input = loc("messageBoard.preset.away") }
        }
        .onDisappear { presenter.dismiss() }
    }
}

struct BoardDisplay: View {
    let text: String
    let size: Double
    let background: Color
    let foreground: Color
    var alignment: TextAlignment = .center
    var body: some View {
        ZStack {
            background
            Text(text)
                .font(.system(size: size, weight: .bold, design: .rounded))
                .foregroundStyle(foreground)
                .multilineTextAlignment(alignment)
                .frame(maxWidth: .infinity, alignment: alignment == .leading ? .leading : .center)
                .minimumScaleFactor(0.15)
                .padding(40)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct TranslationTool: View {
    @Bindable var draft: ToolDraft
    @Environment(\.appLanguage) private var language
    @Environment(AppStore.self) private var store
    @State private var tab = "translate"
    @State private var forget=false
    private func loc(_ key:String)->String {AppLocalization.string(key,language:language)}
    private func tr(_ zh:String,_ en:String,_ ja:String)->String {switch language{case .zhCN:zh;case .enUS:en;case .jaJP:ja}}
    var body: some View {
        Group {
            switch tab {
            case "words": TranslationWordBook(draft: draft)
            case "history": TranslationHistoryPane(draft: draft)
            default:
                if #available(macOS 15, *) { ModernTranslationTool(draft: draft) }
                else { LegacyTranslationTool(draft: draft) }
            }
        }.frame(maxWidth:.infinity,maxHeight:.infinity)
            .toolbar {
                ToolbarItem(placement:.primaryAction) {
                    Menu {
                        Picker(loc("translation.viewPicker"),selection:$tab) {
                            Text(loc("translation.tab.translate")).tag("translate")
                            Text(loc("translation.tab.words")).tag("words")
                            Text(loc("translation.tab.history")).tag("history")
                        }
                        if store.hasLegacyPrivateDraft("translation"){
                            Divider()
                            Button(tr("忘记旧版保存草稿","Forget legacy saved draft","旧保存下書きを消去"),role:.destructive){forget=true}
                        }
                    } label: {
                        Label(tab=="words" ? loc("translation.tab.words") : tab=="history" ? loc("translation.tab.history") : loc("translation.tab.translate"),
                              systemImage:tab=="words" ? "book" : tab=="history" ? "clock" : "character.bubble")
                    }
                }
            }
            .confirmationDialog(tr("忘记旧版自动保存的翻译草稿？词本和已有历史不受影响。","Forget the older automatically saved translation draft? Wordbook and existing history are retained.","旧翻訳下書きを消去しますか？単語帳と既存履歴は保持します。"),isPresented:$forget){
                Button(tr("忘记","Forget","消去"),role:.destructive){store.forgetLegacyPrivateDraft("translation")}
            }
    }
}

private struct LegacyTranslationTool: View {
    @Bindable var draft: ToolDraft
    @Environment(\.appLanguage) private var language
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    var body: some View {
        VStack(alignment:.leading,spacing:0) {
            Text(loc("translation.legacyHint")).font(.callout).foregroundStyle(.secondary).padding()
            CodeEditor(text:$draft.input)
        }.toolbar {
            ToolbarItem(placement:.primaryAction) {Button(loc("translation.systemDictionary"),systemImage:"book"){openDictionary(draft.input)}}
        }
    }
}
@available(macOS 15, *)
private struct ModernTranslationTool: View {
    @Bindable var draft: ToolDraft
    @State private var configuration: TranslationSession.Configuration?
    @State private var pending: TranslationRequestIdentity?
    @State private var preview: TranslationRequestIdentity?
    @State private var completed: TranslationRequestIdentity?
    @State private var confirmTranslate=false
    @State private var confirmSave=false
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    private func loc(_ key:String)->String {AppLocalization.string(key,language:language)}
    private func tr(_ zh:String,_ en:String,_ ja:String)->String {switch language{case .zhCN:zh;case .enUS:en;case .jaJP:ja}}
    private func current(_ request:TranslationRequestIdentity)->Bool {
        request.matches(text:draft.input,target:draft.mode,revision:draft.editorRevision,generation:store.editorRestoreGeneration)
    }
    private var canSave:Bool {completed.map(current) == true && !draft.output.isEmpty}
    var body: some View {
        VStack(spacing:0) {
            GeometryReader { geometry in
                if geometry.size.width>=620{
                    SystemPersistedSplit(toolID:"translation",defaultLeading:360,minLeading:240,maxLeading:720) {
                        EditorPane(title:loc("translation.sourceAuto"),text:$draft.input).disabled(draft.busy)
                    } trailing:{EditorPane(title:loc("translation.target"),text:$draft.output,editable:false)}
                }else{VSplitView{EditorPane(title:loc("translation.sourceAuto"),text:$draft.input).disabled(draft.busy);EditorPane(title:loc("translation.target"),text:$draft.output,editable:false)}}
            }
            Divider()
            HStack {
                if draft.busy{ProgressView().controlSize(.small)}
                Text(draft.error ?? (draft.status.isEmpty ? tr("系统翻译 · 不自动保存","System translation · not automatically saved","システム翻訳・自動保存なし"):draft.status)).foregroundStyle(draft.error == nil ? Color.secondary:.red).lineLimit(2).textSelection(.enabled)
                Spacer()
                if completed != nil && !canSave && !draft.busy {Text(tr("输入已变化，旧结果不能入历史","Input changed; prior result cannot be saved to history","入力変更済み。以前の結果は履歴保存不可")).foregroundStyle(.secondary).lineLimit(1)}
            }.font(NativeVisualStyle.auxiliary).padding(.horizontal,NativeVisualStyle.workspaceInset).frame(minHeight:NativeVisualStyle.statusHeight)
        }.background(Color(nsColor:.textBackgroundColor))
            .toolbar {
                ToolbarItem(placement:.primaryAction) {
                    Picker(loc("translation.targetLanguage"),selection:$draft.mode) {
                        Text(loc("translation.lang.zhHans")).tag("zh-Hans")
                        Text(loc("translation.lang.en")).tag("en")
                        Text(loc("translation.lang.ja")).tag("ja")
                        Text(loc("translation.lang.ko")).tag("ko")
                        Text(loc("translation.lang.fr")).tag("fr")
                        Text(loc("translation.lang.de")).tag("de")
                    }.labelsHidden().disabled(draft.busy)
                }
                ToolbarItem(placement:.primaryAction) {
                    if draft.busy {Button {cancel()} label:{Label(loc("tool.stop"),systemImage:"stop.circle")}}
                    else {Button {review()} label:{Label(loc("tool.translate"),systemImage:"character.bubble")}.buttonStyle(.borderedProminent).jsonAcceptanceControl("translation.review")}
                }
                ToolbarItem(placement:.primaryAction) {
                    Menu {
                        Button(loc("translation.systemDictionary"),systemImage:"book"){openDictionary(draft.input)}
                        Button(tr("明确保存本次翻译到历史","Save this translation to history","今回の翻訳を履歴に保存"),systemImage:"clock"){confirmSave=true}.disabled(!canSave||draft.busy)
                    } label:{Label(tr("翻译操作","Translation actions","翻訳操作"),systemImage:"ellipsis.circle")}
                }
            }
            .onAppear {if draft.mode.isEmpty{draft.mode="zh-Hans"}}
            .onDisappear {if let request=pending,draft.translationOperationID==request.token{cancel()}}
            .confirmationDialog(tr("使用 macOS 系统翻译？","Use macOS system translation?","macOS標準の翻訳を使用しますか？"),isPresented:$confirmTranslate,presenting:preview) { request in
                Button(loc("tool.translate")) {start(request)}
                Button(loc("common.cancel"),role:.cancel) {preview=nil}
            } message:{ request in
                Text(tr("目标语言：","Target language: ","翻訳先：")+request.target+" · "+String(request.text.utf8.count) + " B\n" +
                     tr("原文仅交给系统翻译框架，可能需要下载语言包；本应用不自动保存原文或结果。","The text is provided to the system Translation framework; language models may need downloading. This app does not automatically save the source or result.","原文はシステム翻訳フレームワークに渡します。言語モデルのダウンロードが必要な場合があります。原文・結果は自動保存しません。"))
            }
            .confirmationDialog(tr("在本机明文历史中保存完整原文与译文？","Save complete source and translation in local plaintext history?","原文と訳文をローカル平文履歴に保存しますか？"),isPresented:$confirmSave){
                Button(loc("tool.save")) {if canSave{store.saveTranslationToHistory()}}
            }
            .translationTask(configuration) {session in
                guard let request=pending else{return}
                do {
                    let response=try await session.translate(request.text)
                    try Task.checkCancellation()
                    guard draft.translationOperationID==request.token,current(request),pending?.token==request.token else {
                        if draft.translationOperationID==request.token{cancel()}
                        return
                    }
                    guard response.targetText.utf8.count<=256*1024 else{throw ToolError("Translation output exceeds limit.")}
                    draft.output=response.targetText;draft.option="auto";completed=request
                    draft.status=loc("tool.status.done");draft.translationOperationID=nil;draft.busy=false;pending=nil
                }catch{
                    guard draft.translationOperationID==request.token else{return}
                    if Task.isCancelled||error is CancellationError{draft.status=loc("http.status.cancelled")}
                    else{draft.error=error.localizedDescription}
                    draft.translationOperationID=nil;draft.busy=false;pending=nil
                }
            }
    }
    private func review(){
        guard !draft.busy else{return}
        do{preview=try TranslationRequestIdentity(text:draft.input,target:draft.mode,revision:draft.editorRevision,workspaceGeneration:store.editorRestoreGeneration);confirmTranslate=true}
        catch{draft.error=error.localizedDescription}
    }
    private func start(_ request:TranslationRequestIdentity){
        guard !draft.busy,current(request) else{draft.error=tr("输入已改变，请重新确认。","Input changed; confirm again.","入力が変更されました。再確認してください。");return}
        draft.error=nil;draft.busy=true;draft.translationOperationID=request.token
        pending=request;completed=nil;preview=nil
        if configuration?.target==Locale.Language(identifier:request.target){configuration?.invalidate()}
        else{configuration = .init(source:nil,target:Locale.Language(identifier:request.target))}
    }
    private func cancel(){
        configuration=nil
        if let request=pending,draft.translationOperationID==request.token{draft.translationOperationID=nil;draft.busy=false;draft.status=loc("http.status.cancelled")}
        pending=nil
    }
}

private func openDictionary(_ query:String){
    let trimmed=query.trimmingCharacters(in:.whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.utf8.count<=4096 else{return}
    let allowed=CharacterSet(charactersIn:"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.~")
    guard let encoded=trimmed.addingPercentEncoding(withAllowedCharacters:allowed),let url=URL(string:"dict://"+encoded) else{return}
    NSWorkspace.shared.open(url)
}

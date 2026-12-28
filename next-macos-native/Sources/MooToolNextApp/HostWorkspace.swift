import SwiftUI
import MooToolNextCore

struct HostWorkspace: View {
    @Bindable var draft: ToolDraft
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @State private var selectedID: UUID?
    @State private var profileName = ""
    @State private var search = ""
    @State private var systemPreview: String?
    @State private var reviewPreview = ""
    @State private var showReadPreview = false
    @State private var deleteConfirmation = false
    @State private var discardForSelection = false
    @State private var pendingSelection: UUID?
    @State private var pendingNewProfile = false
    @State private var useSystemConfirmation = false
    @State private var validationOpen = false
    private func tr(_ zh:String,_ en:String,_ ja:String)->String { switch language { case .zhCN: zh; case .enUS: en; case .jaJP: ja } }
    private var isDirty: Bool {
        guard let id = selectedID, let saved = store.hostProfiles.first(where:{$0.id == id}) else { return !draft.input.isEmpty }
        return saved.name != profileName || saved.content != draft.input
    }

    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }

    private var filtered: [SavedHostProfile] {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return store.hostProfiles }
        return store.hostProfiles.filter {
            $0.name.localizedCaseInsensitiveContains(query) || $0.content.localizedCaseInsensitiveContains(query)
        }
    }

    var body: some View {
        VStack(spacing:0) {
            GeometryReader { geometry in
                if geometry.size.width>=620 {
                    SystemPersistedSplit(toolID:"host",defaultLeading:220,minLeading:170,maxLeading:360,minTrailing:330) {
                        profiles.disabled(draft.busy)
                    } trailing:{editor}
                }else{
                    VSplitView { profiles.disabled(draft.busy).frame(minHeight:150);editor.frame(minHeight:180) }
                }
            }
            Divider()
            HStack{
                Image(systemName:draft.error==nil ? "checkmark.circle":"exclamationmark.circle").foregroundStyle(draft.error==nil ? Color.secondary:.red)
                Text(draft.error ?? (draft.status.isEmpty ? loc("tool.ready"):draft.status)).lineLimit(2).textSelection(.enabled)
                Spacer()
                if draft.busy{ProgressView().controlSize(.small)}
                if isDirty{Text(tr("未保存","Unsaved","未保存")).foregroundStyle(.secondary)}
            }.font(NativeVisualStyle.auxiliary).padding(.horizontal,NativeVisualStyle.workspaceInset).frame(minHeight:NativeVisualStyle.statusHeight)
        }.background(Color(nsColor:.textBackgroundColor))
            .toolbar {
                ToolbarItem(placement:.primaryAction){Button {if isDirty{pendingNewProfile=true;discardForSelection=true}else{createProfile()}} label:{Label(loc("tool.newProfile"),systemImage:"plus")}.disabled(draft.busy).jsonAcceptanceControl("host.new")}
                ToolbarItem(placement:.primaryAction){Button {saveProfile()} label:{Label(loc("tool.saveProfile"),systemImage:"square.and.arrow.down")}.disabled(selectedID==nil||draft.busy).jsonAcceptanceControl("host.save")}
                ToolbarItem(placement:.primaryAction){Button {readSystemHosts()} label:{Label(tr("审阅系统 Hosts（只读）","Review system Hosts (read only)","システム Hosts の読取確認"),systemImage:"eye")}.disabled(draft.busy).jsonAcceptanceControl("host.review")}
                ToolbarItem(placement:.primaryAction){
                    Menu {
                        Button(loc("host.validate"),systemImage:"checkmark.circle"){validateHosts()}
                        Button(loc("host.export"),systemImage:"square.and.arrow.up"){exportDraft()}
                        Button(loc("tool.delete"),role:.destructive){deleteConfirmation=true}.disabled(selectedID==nil)
                    } label:{Label(tr("配置操作","Profile actions","設定操作"),systemImage:"ellipsis.circle")}
                        .disabled(draft.busy)
                }
            }
        .onAppear { bootstrapSelection() }
        .confirmationDialog(tr("删除当前已保存的 Hosts 配置？","Delete this saved Hosts profile?","この保存済み Hosts を削除しますか？"),isPresented:$deleteConfirmation) {
            Button(loc("tool.delete"),role:.destructive) { deleteProfile() }
        }
        .confirmationDialog(tr("当前草稿尚未保存，放弃修改并切换？","Discard unsaved changes and switch profiles?","未保存の変更を破棄して切り替えますか？"),isPresented:$discardForSelection) {
            Button(tr("放弃并切换","Discard and switch","破棄して切替"),role:.destructive) { if pendingNewProfile { pendingNewProfile = false; createProfile() } else { selectedID = pendingSelection; pendingSelection = nil; loadSelection() } }
        }
        .sheet(isPresented:$validationOpen){
            VStack(alignment:.leading,spacing:12){
                Text(loc("host.validate")).font(.title2.bold())
                CodeEditor(text:.constant(draft.output),editable:false)
                HStack{Spacer();Button(loc("common.done")){validationOpen=false}}
            }.padding(20).frame(width:580,height:420)
        }
        .sheet(isPresented:$showReadPreview) {
            VStack(alignment:.leading,spacing:12) {
                Text(tr("系统 Hosts 只读审阅","Read-only system Hosts review","システム Hosts 読取確認")).font(.title2.bold())
                Text(tr("此工具不会修改系统 Hosts，也不会自动保存读取内容。","This tool never modifies system Hosts or automatically saves its read-only contents.","システム Hosts は変更せず、読み取った内容を自動保存しません。")).font(.caption).foregroundStyle(.secondary)
                HSplitView {
                    CodeEditor(text:.constant(systemPreview ?? ""),editable:false)
                    CodeEditor(text:.constant(reviewPreview),editable:false)
                }.frame(minHeight:280)
                HStack {
                    Button(loc("common.cancel")) { showReadPreview = false; systemPreview=nil; reviewPreview="" }.jsonAcceptanceControl("host.closePreview")
                    Spacer()
                    Button(tr("明确复制系统内容到草稿","Copy system content to draft","システム内容を下書きにコピー")) { useSystemConfirmation = true }
                }
            }.padding(20).frame(width:700,height:450)
            .confirmationDialog(tr("将系统 Hosts 内容复制到当前草稿，覆盖当前未保存文本？","Copy system Hosts into the current draft, replacing its unsaved text?","システム Hosts を現在の下書きにコピーしますか？"),isPresented:$useSystemConfirmation) {
                Button(tr("复制到草稿","Copy to draft","下書きにコピー")) { if let text = systemPreview { draft.input = text }; showReadPreview=false; systemPreview=nil; reviewPreview="" }
            }
        }
    }

    private var profiles:some View{
        VStack(alignment:.leading,spacing:0){
            TextField(loc("host.search"),text:$search).textFieldStyle(.roundedBorder).padding(9)
            List{
                ForEach(filtered){profile in
                    Button {
                        guard selectedID != profile.id else{return}
                        if isDirty{pendingNewProfile=false;pendingSelection=profile.id;discardForSelection=true}
                        else{selectedID=profile.id;loadSelection()}
                    } label:{
                        HStack{Text(profile.name).lineLimit(1);Spacer();if profile.id==selectedID{Image(systemName:"checkmark").foregroundStyle(.secondary)}}
                    }.buttonStyle(.plain).jsonAcceptanceControl("host.profile."+profile.id.uuidString)
                }
            }.listStyle(.sidebar)
            if store.hostProfiles.isEmpty{Text(loc("host.emptyHint")).font(.caption).foregroundStyle(.secondary).padding(8)}
        }.background(Color(nsColor:.controlBackgroundColor))
    }
    private var editor:some View{
        VStack(spacing:0){
            TextField(loc("host.profileName"),text:$profileName).textFieldStyle(.roundedBorder).padding(10).disabled(draft.busy)
            Divider()
            CodeEditor(text:$draft.input).disabled(draft.busy)
        }
    }
    private func exportDraft(){
        let content=draft.input
        let panel=NSSavePanel();panel.nameFieldStringValue="hosts.txt"
        panel.begin{response in
            guard response == .OK,let url=panel.url else{return}
            do{try HostReadPreview.exportNew(content,to:url);draft.status=loc("host.export")}
            catch{draft.error=error.localizedDescription}
        }
    }
    private func bootstrapSelection() {
        if let id = UUID(uuidString: draft.option), let profile = store.hostProfiles.first(where: { $0.id == id }) {
            selectedID = id; profileName = profile.name
            // Preserve unsaved content when returning to the same profile.
            return
        }
        if draft.input.isEmpty, let first = store.hostProfiles.first {
            selectedID = first.id; loadSelection()
        }
    }

    private func loadSelection() {
        guard let id = selectedID, let index = store.hostProfiles.firstIndex(where: { $0.id == id }) else {
            draft.option = ""
            return
        }
        let profile = store.hostProfiles[index]
        profileName = profile.name
        draft.input = profile.content
        draft.option = profile.id.uuidString
        draft.error = nil
    }

    private func createProfile() {
        let profile = SavedHostProfile(name: loc("host.defaultProfileName"), content: "127.0.0.1 localhost\n")
        store.hostProfiles.append(profile)
        selectedID = profile.id
        profileName = profile.name
        draft.input = profile.content
        draft.option = profile.id.uuidString
        store.scheduleSave()
    }

    private func saveProfile() {
        guard let id = selectedID, let index = store.hostProfiles.firstIndex(where: { $0.id == id }) else { return }
        do {
            var profile = store.hostProfiles[index]
            profile.name = profileName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? loc("host.unnamedProfile") : profileName
            profile.content = draft.input
            profile.modified = Date()
            try profile.validate(language: language)
            store.hostProfiles[index] = profile
            profileName = profile.name
            draft.status = loc("host.status.saved")
            store.scheduleSave()
        } catch {
            draft.error = error.localizedDescription
        }
    }

    private func readSystemHosts() {
        guard !draft.busy else { return }
        draft.busy = true; draft.error = nil
        let proposed = draft.input, lang = language
        Task {
            defer { draft.busy = false }
            do {
                let result = try await Task.detached { () -> (String,String) in
                    // The isolated acceptance uses a fixed synthetic fixture,
                    // not the machine's real /etc/hosts.
                    let system: String
                    if CommandLine.arguments.contains("--diagnostics-only"),
                       let root = ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] {
                        system = try HostReadPreview.read(URL(fileURLWithPath: root).appendingPathComponent("hosts-fixture"))
                    } else if ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] != nil {
                        throw ToolError("Actual system Hosts reads are disabled during acceptance.")
                    } else {
                        system = try HostReadPreview.system()
                    }
                    let review = (try? HostReadPreview.review(system:system,proposed:proposed,language:lang)) ?? ""
                    return (system,review)
                }.value
                guard draft.input == proposed else { return }
                systemPreview = result.0; reviewPreview = result.1; showReadPreview = true
                draft.status = loc("host.status.readSystem")
            } catch { draft.error = error.localizedDescription }
        }
    }

    private func validateHosts() {
        let lang = language
        let text = draft.input
        guard !draft.busy else { return }
        draft.busy = true; draft.error = nil
        Task {
            defer { draft.busy = false }
            do {
                let output = try await Task.detached { try DeveloperServices.validateHostsContent(text,language:lang) }.value
                guard draft.input == text else { return }
                draft.output = output
                draft.status = loc("tool.status.done")
                validationOpen = true
            } catch { draft.error = error.localizedDescription }
        }
    }

    static func validateContent(_ text: String, language: AppLanguage) throws -> String {
        try DeveloperServices.validateHostsContent(text, language: language)
    }

    private func deleteProfile() {
        guard let id = selectedID else { return }
        store.hostProfiles.removeAll { $0.id == id }
        selectedID = store.hostProfiles.first?.id
        loadSelection()
        store.scheduleSave()
    }
}

import SwiftUI
import UniformTypeIdentifiers
import MooToolNextCore

struct DocumentsTool: View {
    let id: String
    @Bindable var draft: ToolDraft
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    private func locf(_ key: String, _ arguments: CVarArg...) -> String {
        String(format: AppLocalization.string(key, language: language), arguments: arguments)
    }
    private func sortTitle(_ sort: VaultSort) -> String {
        switch sort {
        case .name: return loc("vault.sort.name")
        case .modified: return loc("vault.sort.modified")
        case .created: return loc("vault.sort.created")
        }
    }
    @State private var documentPicker = false
    @State private var compactWindow = false
    @State private var action: VaultAction?
    @State private var importing = false
    @State private var exporting = false
    @State private var gitOpen = false
    @State private var noteFolderTree = false
    private var noteScope: UUID? {
        preferences.noteFolderScope.flatMap{ f in store.folders.contains{$0.id==f && $0.toolID=="quickNote"} ? f:nil }
    }
    private func t(_ zh:String,_ en:String,_ ja:String)->String {
        switch language {case .zhCN:zh;case .enUS:en;case .jaJP:ja}
    }
    private var preferences: VaultPreferences { store.vaultPreference(id) }
    private var selectedID: UUID? { preferences.selectedEntryID }
    private var selectedParent: UUID? {
        if id=="quickNote", !noteFolderTree,let scope=noteScope {
            guard let selectedID,store.vault.ancestors(of:selectedID).contains(scope) else{return scope}
        }
        guard let selectedID else { return id=="quickNote" ? noteScope:nil }
        return store.folders.contains { $0.id == selectedID } ? selectedID : store.vault.parent(of: selectedID)
    }
    private var activeDocument: SavedDocument? { store.documents.first { $0.id == draft.documentID && $0.toolID == id } }
    private func preference<Value>(_ path: WritableKeyPath<VaultPreferences, Value>) -> Binding<Value> {
        Binding(get: { preferences[keyPath: path] }, set: { value in store.updateVaultPreference(id) { $0[keyPath: path] = value } })
    }
    var body: some View {
        GeometryReader { geometry in
            Group {
                if preferences.treeVisible && geometry.size.width >= (id=="quickNote" ? 670:800) {
                    PersistedHSplit(toolID: id, defaultLeading: id == "json" ? 210 : 270, minLeading: id == "json" ? 190 : 215, maxLeading: id == "json" ? 260 : 340) {
                        library
                    } trailing: {
                        editorColumn
                    }
                } else {
                    editorColumn
                }
            }
            .onChange(of: geometry.size.width, initial: true) { _, width in compactWindow = width < (id=="quickNote" ? 670:800) }
        }
        .toolbar {
            ToolbarItem(placement: .navigation) {
                iconButton(loc("vault.toggleTree"), "sidebar.left") {
                    if compactWindow { documentPicker.toggle() }
                    else { store.updateVaultPreference(id) { $0.treeVisible.toggle() } }
                }.jsonAcceptanceControl("note.library.toggle")
            }
            ToolbarItem(placement: .principal) {
                VStack(spacing: 2) {
                    Text(activeDocument?.title ?? loc("vault.unnamedDraft")).font(.headline).lineLimit(1)
                    Text(store.persistenceBlocked ? loc("vault.savePaused") : store.savePending ? loc("vault.saving") : loc("vault.saved"))
                        .font(.caption2).foregroundStyle(store.persistenceBlocked ? Color.red : .secondary)
                }.help(activeDocument.map { store.vault.path(of: $0.id) } ?? loc("vault.draft"))
            }
            if id == "json" {
                ToolbarItem(placement: .primaryAction) {
                    iconButton(loc("tool.save"), "square.and.arrow.down", action: save).keyboardShortcut("s", modifiers: .command)
                }
            }
        }
        .popover(isPresented: $documentPicker) { library.frame(width: 270, height: 480) }
        .sheet(item: $action) { VaultActionSheet(toolID: id, action: $0).environment(store).environment(\.appLanguage, language) }
        .sheet(isPresented: $gitOpen) { VaultGitDialog(toolID: id).environment(store).environment(\.appLanguage, language) }
    }
    @ViewBuilder private var editorColumn: some View {
        if id == "json" { JSONWorkspace(draft: draft) }
        else { QuickNoteWorkspace(draft: draft, onSave: save, onDelete: {
            if let documentID = draft.documentID { action = VaultAction(kind: .delete, entryID: documentID) }
        }) }
    }
    @ViewBuilder private var library: some View {
        if id=="quickNote" && !noteFolderTree { noteLibrary }
        else { legacyLibrary }
    }
    private var legacyLibrary: some View {
        VStack(spacing: 0) {
            NativeSearchField(text: preference(\.query), prompt: id == "json" ? loc("vault.search.json") : loc("vault.search.note"))
                .frame(height: 26).padding(.horizontal, 12).padding(.top, 12)
            HStack(spacing: 6) {
                Toggle(loc("vault.searchContent"), isOn: preference(\.includeContent)).toggleStyle(.checkbox).fixedSize()
                Spacer(minLength: 0)
                Picker(loc("vault.sort"), selection: preference(\.sort)) {
                    ForEach(VaultSort.allCases.filter { id == "quickNote" || $0 != .created }, id: \.self) { Text(sortTitle($0)).tag($0) }
                }.labelsHidden().frame(width: 82)
                moreMenu
            }.font(.system(size: 11)).controlSize(.small).padding(.horizontal, 12).padding(.vertical, 9)
            HStack(spacing: 4) {
                if id=="quickNote" { iconButton(t("返回笔记列表","Back to notes","ノートへ戻る"),"list.bullet") { noteFolderTree=false } }
                iconButton(loc("vault.newDocument"), "doc.badge.plus") { begin(.file) }
                iconButton(loc("vault.newFolder"), "folder.badge.plus") { begin(.folder) }
                iconButton(allExpanded ? loc("vault.collapseAll") : loc("vault.expandAll"), allExpanded ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right") {
                    store.updateVaultPreference(id) { $0.expanded = allExpanded ? [] : Set(store.folders.filter { $0.toolID == id }.map(\.id)) }
                }
                if id == "json" { iconButton(loc("tool.save"), "square.and.arrow.down", action: save); iconButton(loc("tool.delete"), "trash") { begin(.delete) }.disabled(selectedID == nil) }
                iconButton("Git", "arrow.triangle.branch") { gitOpen = true }
                Spacer(minLength: 0)
                if importing { ProgressView().controlSize(.mini) }
            }.buttonStyle(.borderless).padding(.horizontal, 10).padding(.bottom, 8)
            Divider()
            tree
            Divider()
            HStack {
                Text(selectedID.map { store.vault.path(of: $0) } ?? locf("vault.documentCount", store.documents.filter { $0.toolID == id }.count)).lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 0)
                if draft.documentID == nil { Text(loc("vault.draft")).foregroundStyle(.tertiary) }
            }.font(.system(size: 10)).foregroundStyle(.secondary).padding(12).help(selectedID.map { store.vault.path(of: $0) } ?? loc("vault.root"))
                .dropDestination(for: String.self) { values, _ in drop(values, into: nil) }
        }
    }
    /// Native note browser: folder scope, system list selection, title / date /
    /// short excerpt. The existing folder tree remains available for file management.
    private var noteLibrary: some View {
        let rows=NoteLibrary.rows(vault:store.vault,scope:noteScope,query:preferences.query,includeContent:preferences.includeContent,sort:preferences.sort)
        let selected=Binding<UUID?>(get:{draft.documentID},set:{ value in if let value {select(value)} })
        return VStack(spacing:0) {
            HStack(spacing:6) {
                Menu {
                    Button(t("所有笔记","All Notes","すべてのノート")) { store.updateVaultPreference(id){$0.noteFolderScope=nil;$0.selectedEntryID=nil} }
                    Divider()
                    ForEach(store.folders.filter{$0.toolID=="quickNote"}.sorted{store.vault.path(of:$0.id).localizedStandardCompare(store.vault.path(of:$1.id)) == .orderedAscending}) { folder in
                        Button(store.vault.path(of:folder.id)){store.updateVaultPreference(id){$0.noteFolderScope=folder.id;$0.selectedEntryID=folder.id}}
                    }
                    Divider()
                    Button(t("管理文件夹…","Manage Folders…","フォルダを管理…")) { noteFolderTree=true }
                } label: {
                    Label(noteScope.map{store.vault.name(of:$0) ?? t("所有笔记","All Notes","すべてのノート")} ?? t("所有笔记","All Notes","すべてのノート"),systemImage:"folder")
                        .lineLimit(1)
                }.menuStyle(.borderlessButton).help(t("选择笔记文件夹","Select note folder","フォルダを選択"))
                Spacer(minLength:0)
                iconButton(loc("vault.newDocument"),"square.and.pencil"){begin(.file)}
                moreMenu
            }.padding(.horizontal,10).padding(.vertical,10)
            NativeSearchField(text:preference(\.query),prompt:loc("vault.search.note")).frame(height:26).padding(.horizontal,12)
            HStack(spacing:5) {
                Toggle(loc("vault.searchContent"),isOn:preference(\.includeContent)).toggleStyle(.checkbox).fixedSize()
                Spacer(minLength:0)
                Menu {
                    Picker(loc("vault.sort"),selection:preference(\.sort)){ForEach(VaultSort.allCases,id:\.self){Text(sortTitle($0)).tag($0)}}
                    Divider()
                    Button(loc("vault.newFolder")){begin(.folder)}
                    Button("Git"){gitOpen=true}
                } label:{Image(systemName:"arrow.up.arrow.down")}.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help(loc("vault.sort"))
            }.font(.caption).padding(.horizontal,12).padding(.vertical,8)
            Divider()
            ScrollViewReader { proxy in
                List(selection:selected) {
                    if preferences.sort == .name {ForEach(rows){row in noteRow(row)}}
                    else {
                        ForEach(NoteLibrary.Period.allCases,id:\.self){period in
                            let group=rows.filter{NoteLibrary.period(preferences.sort == .created ? ($0.document.created ?? $0.document.modified):$0.document.modified)==period}
                            if !group.isEmpty {Section(periodTitle(period)){ForEach(group){row in noteRow(row)}}}
                        }
                    }
                }.listStyle(.inset)
                    .overlay{if rows.isEmpty{ContentUnavailableView(preferences.query.isEmpty ? t("没有笔记","No Notes","ノートなし"):loc("vault.empty.noMatch"),systemImage:"note.text")}}
                    .onAppear{if let active=draft.documentID{proxy.scrollTo(active)}}
                    .onChange(of:draft.documentID){_,v in if let v{proxy.scrollTo(v)}}
                    .dropDestination(for:String.self){values,_ in drop(values,into:noteScope)}
            }
            Divider()
            Text(locf("vault.documentCount",rows.count)).font(.caption).foregroundStyle(.secondary).frame(maxWidth:.infinity).padding(8)
        }.jsonAcceptanceControl("note.library.ready")
    }
    private func periodTitle(_ period:NoteLibrary.Period)->String{
        switch period{
        case .today:t("今天","Today","今日")
        case .yesterday:t("昨天","Yesterday","昨日")
        case .week:t("过去 7 天","Previous 7 Days","過去7日間")
        case .earlier:t("更早","Earlier","以前")
        }
    }
    private func noteRow(_ row:NoteLibraryRow)->some View{
        let doc=row.document
        let date=preferences.sort == .created ? (doc.created ?? doc.modified):doc.modified
        let node=VaultNode(id:doc.id,title:doc.title,path:row.path,isFolder:false,modified:doc.modified,created:doc.created ?? doc.modified,children:[])
        return VStack(alignment:.leading,spacing:5){
            HStack(spacing:6){
                Text(doc.title).font(.headline).lineLimit(1)
                Spacer(minLength:0)
                if doc.noteOptions?.color != nil && doc.noteOptions?.color != .default {Circle().fill(NativeNoteStyle.color(doc.noteOptions?.color ?? .default)).frame(width:7,height:7)}
            }
            HStack(alignment:.firstTextBaseline,spacing:7){
                Text(date,format:Calendar.current.isDateInToday(date) ? .dateTime.hour().minute() : .dateTime.month().day()).font(.caption).foregroundStyle(.secondary).fixedSize()
                Text(row.excerpt.isEmpty ? t("无其他文本","No additional text","本文なし"):row.excerpt)
                    .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
        }.padding(.vertical,6).contentShape(Rectangle()).tag(doc.id).id(doc.id)
            .contextMenu{entryMenu(node)}
            .draggable("\(Product.id):\(id):\(doc.id.uuidString)"){Label(doc.title,systemImage:"note.text").padding(8)}
            .help(row.path).jsonAcceptanceControl("note.library.row.\(doc.id.uuidString)")
    }
    private var tree: some View {
        let rows = store.vault.rows(toolID: id, preferences: preferences)
        return ScrollViewReader { proxy in
            List(selection: Binding(get: { selectedID }, set: { value in if let value { select(value) } })) {
                ForEach(rows) { row in
                    HStack(spacing: 5) {
                        if row.node.isFolder {
                            Image(systemName: preferences.expanded.contains(row.id) || !preferences.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "chevron.down" : "chevron.right").font(.system(size: 9, weight: .semibold)).frame(width: 12)
                        } else { Color.clear.frame(width: 12, height: 1) }
                        Image(systemName: row.node.isFolder ? "folder" : id == "json" ? "curlybraces" : "doc.text").foregroundStyle(row.node.isFolder ? Color.accentColor : id == "quickNote" ? NativeNoteStyle.color(store.documents.first { $0.id == row.id }?.noteOptions?.color ?? .default) : .secondary).frame(width: 15)
                        Text(row.node.title).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: 0)
                        if row.id == draft.documentID { Circle().fill(Color.accentColor).frame(width: 5, height: 5) }
                    }.font(.body).padding(.leading, CGFloat(row.depth) * 13).padding(.vertical, 3).contentShape(Rectangle()).tag(row.id).id(row.id)
                    .onTapGesture { select(row.id); if row.node.isFolder { toggleFolder(row.id) } }
                    .accessibilityAction { select(row.id); if row.node.isFolder { toggleFolder(row.id) } }
                    .contextMenu { entryMenu(row.node) }
                    .draggable("\(Product.id):\(id):\(row.id.uuidString)") { Label(row.node.title, systemImage: row.node.isFolder ? "folder" : "doc.text").padding(8) }
                    .dropDestination(for: String.self) { values, _ in row.node.isFolder && drop(values, into: row.id) }
                    .help(row.node.path)
                }
            }.listStyle(.sidebar)
            .overlay { if rows.isEmpty { Text(preferences.query.isEmpty ? loc("vault.empty.hint") : loc("vault.empty.noMatch")).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center).padding() } }
            .dropDestination(for: String.self) { values, _ in drop(values, into: nil) }
            .onAppear { if let selectedID { proxy.scrollTo(selectedID, anchor: .center) } }
            .onChange(of: draft.documentID) { _, value in if let value { proxy.scrollTo(value) } }
        }
    }
    private var moreMenu: some View {
        Menu {
            Button(loc("vault.rename")) { begin(.rename) }.disabled(selectedID == nil)
            Button(loc("vault.move")) { begin(.move) }.disabled(selectedID == nil)
            Button(loc("vault.duplicate")) { if let selectedID { perform { try store.duplicateVaultDocument(selectedID) } } }.disabled(!store.documents.contains { $0.id == selectedID })
            Divider()
            Button(loc("vault.importFile")) { importFiles(folder: false) }.disabled(importing)
            Button(loc("vault.importFolder")) { importFiles(folder: true) }.disabled(importing)
            Button(loc("vault.exportCurrent"), action: exportCurrent)
            if id == "quickNote" { Button(loc("vault.exportWithAttachments")) { exportWithAttachments(name: activeDocument?.title ?? loc("vault.unnamedNote"), content: draft.input) }.disabled(exporting) }
            Divider()
            Button(loc("vault.refreshFromDisk")) { store.refreshVaultFromDisk(toolID: id) }
            Button(loc("vault.openScratch")) { store.openScratch(id) }
            Button(loc("vault.saveAs")) { begin(.file, saveAs: true) }
            Button(loc("vault.delete")) { begin(.delete) }.disabled(selectedID == nil)
        } label: { Image(systemName: "ellipsis") }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().frame(width: 20).help(loc("vault.moreActions"))
    }
    @ViewBuilder private func entryMenu(_ node: VaultNode) -> some View {
        if node.isFolder {
            Button(loc("vault.newDocumentMenu")) { action = VaultAction(kind: .file, parentID: node.id, content: id == "json" ? draft.input : "") }
            Button(loc("vault.newFolderMenu")) { action = VaultAction(kind: .folder, parentID: node.id) }
            Divider()
        }
        Button(loc("vault.rename")) { action = VaultAction(kind: .rename, entryID: node.id) }
        Button(loc("vault.move")) { action = VaultAction(kind: .move, entryID: node.id) }
        if !node.isFolder {
            Button(loc("vault.duplicate")) { perform { try store.duplicateVaultDocument(node.id) } }
            Button(loc("vault.exportEntry")) { if let file = store.documents.first(where: { $0.id == node.id }) { FilePanels.saveText(file.content, name: exportName(file.title)) } }
            if id == "quickNote" { Button(loc("vault.exportWithAttachments")) { if let file = store.documents.first(where: { $0.id == node.id }) { exportWithAttachments(name: file.title, content: file.content) } }.disabled(exporting) }
        }
        Button(loc("vault.copyPath")) { FilePanels.copy(node.path) }
        Button(loc("vault.revealInFinder")) { reveal(node.id) }
        Divider()
        Button(loc("vault.delete"), role: .destructive) { action = VaultAction(kind: .delete, entryID: node.id) }
    }
    private var allExpanded: Bool { let folders = Set(store.folders.filter { $0.toolID == id }.map(\.id)); return !folders.isEmpty && folders.isSubset(of: preferences.expanded) }
    private func select(_ entry: UUID) {
        if store.documents.contains(where: { $0.id == entry && $0.toolID == id }) {
            perform { try store.openDocument(entry, language: language) }
            documentPicker = false
        }
        else { store.updateVaultPreference(id) { $0.selectedEntryID = entry; if id=="quickNote" { $0.noteFolderScope=entry } } }
    }
    private func toggleFolder(_ entry: UUID) { store.updateVaultPreference(id) { if $0.expanded.contains(entry) { $0.expanded.remove(entry) } else { $0.expanded.insert(entry) } } }
    private func begin(_ kind: VaultAction.Kind, saveAs: Bool = false) {
        action = VaultAction(kind: kind, entryID: selectedID, parentID: selectedParent, content: kind == .file && (id == "json" || saveAs) ? draft.input : "")
    }
    private func save() {
        if draft.documentID == nil { begin(.file, saveAs: true) }
        else {
            store.synchronizeDocument(id); store.saveNow()
            if store.error == nil {
                draft.status = loc("vault.status.saved")
                store.recordVaultGitActivity(id, message: id == "json" ? "Update JSON snippet" : "Update Quick Note")
            }
        }
    }
    private func exportName(_ name: String) -> String { name.contains(".") ? name.replacingOccurrences(of: "/", with: "_") : name + (id == "json" ? ".json" : ".md") }
    private func exportCurrent() { FilePanels.saveText(draft.input, name: exportName(activeDocument?.title ?? loc("vault.unnamedDocument"))) }
    private func exportWithAttachments(name: String, content: String) {
        let panel = NSOpenPanel(); panel.canChooseFiles = false; panel.canChooseDirectories = true; panel.canCreateDirectories = true
        panel.prompt = loc("vault.export.prompt"); panel.message = loc("vault.export.message")
        let repository = store.repository.attachmentRepository, manifest = store.noteAttachments
        panel.begin { response in
            guard response == .OK, let parent = panel.url else { return }; exporting = true
            Task {
                defer { exporting = false }
                do {
                    let target = try await Task.detached { try repository.exportDocument(name: name, content: content, attachments: manifest, to: parent) }.value
                    draft.status = locf("vault.status.exported", target.lastPathComponent)
                } catch { FilePanels.error(error) }
            }
        }
    }
    private func reveal(_ entryID: UUID) {
        do { try store.revealVaultEntry(entryID) } catch { draft.error = error.localizedDescription; FilePanels.error(error) }
    }
    private func iconButton(_ title: String, _ symbol: String, action: @escaping () -> Void) -> some View { NativeToolbarButton(title: title, symbol: symbol, action: action) }
    private func perform(_ operation: () throws -> Void) { do { try operation(); draft.error = nil } catch { draft.error = error.localizedDescription; FilePanels.error(error) } }
    private func drop(_ values: [String], into parent: UUID?) -> Bool {
        guard values.count == 1, values[0].hasPrefix("\(Product.id):\(id):"), let entry = UUID(uuidString: String(values[0].split(separator: ":").last ?? "")), store.vault.tool(of: entry) == id else { return false }
        do { try store.moveVaultEntry(entry, to: parent); return true } catch { draft.error = error.localizedDescription; return true }
    }
    private func importFiles(folder: Bool) {
        let panel = NSOpenPanel(); panel.canChooseDirectories = folder; panel.canChooseFiles = !folder; panel.allowsMultipleSelection = !folder
        if !folder { panel.allowedContentTypes = id == "json" ? [.json] : [.plainText, .text] }
        panel.prompt = loc("vault.import.prompt"); let parent = selectedParent
        panel.begin { response in
            guard response == .OK else { return }; let urls = panel.urls; importing = true
            Task {
                defer { importing = false }
                do {
                    let lang = language
                    let items = try await Task.detached { try DocumentImportReader.read(urls, toolID: id, language: lang) }.value
                    let ids = try store.importVaultDocuments(items, toolID: id, parent: parent)
                    draft.status = locf("vault.status.imported", ids.count); draft.error = nil
                } catch { draft.error = error.localizedDescription; FilePanels.error(error) }
            }
        }
    }
}

struct VaultAction: Identifiable {
    enum Kind { case file, folder, rename, move, delete }
    let id = UUID()
    var kind: Kind
    var entryID: UUID?
    var parentID: UUID?
    var content = ""
    var titleKey: String {
        switch kind {
        case .file: return "vault.sheet.newDocument"
        case .folder: return "vault.sheet.newFolder"
        case .rename: return "vault.sheet.rename"
        case .move: return "vault.sheet.move"
        case .delete: return "vault.sheet.delete"
        }
    }
}

private struct VaultActionSheet: View {
    let toolID: String
    let action: VaultAction
    @Environment(AppStore.self) private var store
    @Environment(\.appLanguage) private var language
    @Environment(\.dismiss) private var dismiss
    private func loc(_ key: String) -> String { AppLocalization.string(key, language: language) }
    private func locf(_ key: String, _ arguments: CVarArg...) -> String {
        String(format: AppLocalization.string(key, language: language), arguments: arguments)
    }
    @State private var name = ""
    @State private var target: UUID?
    @State private var error: String?
    private var destinations: [DocumentFolder] {
        let excluded = action.entryID.map { store.vault.descendants(of: $0) } ?? []
        return store.folders.filter { $0.toolID == toolID && !excluded.contains($0.id) }.sorted { store.vault.path(of: $0.id).localizedStandardCompare(store.vault.path(of: $1.id)) == .orderedAscending }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(loc(action.titleKey)).font(.title2.bold())
            if let id = action.entryID, [.rename, .move, .delete].contains(action.kind) { Text(store.vault.path(of: id)).font(.caption).foregroundStyle(.secondary).textSelection(.enabled) }
            if action.kind == .delete {
                let ids = action.entryID.map { store.vault.descendants(of: $0) } ?? []
                Text(locf("vault.delete.summary", store.documents.filter { ids.contains($0.id) }.count, store.folders.filter { ids.contains($0.id) }.count))
            } else if action.kind == .move {
                Picker(loc("vault.moveTarget"), selection: $target) { Text(loc("vault.root")).tag(nil as UUID?); ForEach(destinations) { Text(store.vault.path(of: $0.id)).tag(Optional($0.id)) } }
            } else {
                TextField(action.kind == .folder ? loc("vault.folderName") : loc("vault.nameField"), text: $name).textFieldStyle(.roundedBorder).onSubmit(submit)
                if action.kind == .file || action.kind == .folder {
                    Text(locf("vault.location", action.parentID.map { store.vault.path(of: $0) } ?? loc("vault.root"))).font(.caption).foregroundStyle(.secondary)
                }
            }
            if let error { Text(error).font(.caption).foregroundStyle(.red).textSelection(.enabled) }
            HStack {
                Button(loc("common.cancel")) { dismiss() }.keyboardShortcut(.cancelAction)
                Spacer()
                Button(action.kind == .delete ? loc("vault.sheet.delete") : action.kind == .move ? loc("vault.sheet.move") : loc("tool.save"), role: action.kind == .delete ? .destructive : nil, action: submit).buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction)
            }
        }.padding(24).frame(width: 430)
        .onAppear {
            target = action.entryID.flatMap { store.vault.parent(of: $0) }
            if action.kind == .rename, let id = action.entryID { name = store.vault.name(of: id) ?? "" }
            else {
                let defaultName = action.kind == .folder ? loc("vault.defaultFolder") : toolID == "json" ? loc("vault.default.jsonFile") : loc("vault.default.noteFile")
                name = store.vault.uniqueName(defaultName, toolID: toolID, parent: action.parentID)
            }
        }
    }
    private func submit() {
        do {
            switch action.kind {
            case .file: try store.createVaultDocument(toolID, name: name, parent: action.parentID, content: action.content.isEmpty && toolID == "json" ? "{\n\n}" : action.content)
            case .folder: try store.createVaultFolder(toolID, name: name, parent: action.parentID)
            case .rename: if let id = action.entryID { try store.renameVaultEntry(id, name: name) }
            case .move: if let id = action.entryID { try store.moveVaultEntry(id, to: target) }
            case .delete: if let id = action.entryID { try store.deleteVaultEntry(id) }
            }
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

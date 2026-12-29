import AppKit
import SwiftUI
import Observation
import MooToolNextCore

// Crypto tab-local data exists only in live memory; never in DraftRecord.
struct CryptoSessionDraft {
    var input = "", secondary = "", output = "", option = "", fileName = ""
}
@Observable @MainActor
final class ToolDraft {
    var input = "" { didSet { if oldValue != input { operationRevision &+= 1 }; documentChanged?(); changed?() } }
    var secondary = "" { didSet { if oldValue != secondary { operationRevision &+= 1 }; changed?() } }
    var output = "" { didSet { if oldValue != output { operationRevision &+= 1 }; documentChanged?(); changed?() } }
    var mode = "" { didSet { if oldValue != mode { operationRevision &+= 1 }; changed?() } }
    var option = "" { didSet { if oldValue != option { operationRevision &+= 1 }; documentChanged?(); changed?() } }
    var documentID: UUID? { didSet { changed?() } }
    var http: HTTPOptions? { didSet { changed?() } }
    var httpResult: HTTPResultMetadata? { didSet { changed?() } }
    var json: JSONOptions? { didSet { changed?() } }
    var reformat: ReformatOptions? { didSet { changed?() } }
    var textDiff: TextDiffOptions? { didSet { changed?() } }
    var noteOptions: QuickNoteOptions? { didSet { documentChanged?(); changed?() } }
    var noteWorkspace: QuickNoteWorkspaceOptions? { didSet { changed?() } }
    var messageBoard: MessageBoardOptions? { didSet { changed?() } }
    var media: MediaWorkspaceState? { didSet { changed?() } }
    var cryptoAsymmetric = "RSA" { didSet { if oldValue != cryptoAsymmetric { operationRevision &+= 1 }; changed?() } }
    var inputEditor: EditorViewState? { didSet { changed?() } }
    var outputEditor: EditorViewState? { didSet { changed?() } }
    var editorRevision = 0
    @ObservationIgnored var operationRevision:UInt64=0
    @ObservationIgnored var cryptoSessions:[String:CryptoSessionDraft]=[:]
    func switchCryptoTab(to target:String, currentFileName:String)->String{
        guard target != mode else{return currentFileName}
        cryptoSessions[mode]=CryptoSessionDraft(input:input,secondary:secondary,output:output,option:option,fileName:currentFileName)
        let fallback:String
        switch target{case "symmetric":fallback="AES-GCM";case "digest":fallback="SHA-256";case "base":fallback="Base64";default:fallback=""}
        let next=cryptoSessions.removeValue(forKey:target) ?? CryptoSessionDraft(option:fallback)
        operationRevision &+= 1
        mode=target;input=next.input;secondary=next.secondary;output=next.output;option=next.option
        error=nil;status=""
        return next.fileName
    }
    var externalColorRevision:UInt64=0
    var imageCaptureRequest:UInt64?
    func acceptPickedColor(_ value:LocalColor){
        input=value.hex;option=value.hex;externalColorRevision &+= 1
    }
    var busy = false
    var regexFlags=""
    @ObservationIgnored var regexTask:Task<Void,Never>?
    @ObservationIgnored var regexOperation:UUID?
    var status = "" {
        didSet { feedback = status.isEmpty ? nil : NativeFeedbackItem(message: status, tone: .success) }
    }
    var error: String? {
        didSet {
            if let error, !error.isEmpty { feedback = NativeFeedbackItem(message: error, tone: .error) }
            else if feedback?.tone == .error { feedback = nil }
        }
    }
    // Transient feedback never enters DraftRecord or the saved workspace.
    var feedback: NativeFeedbackItem?
    @ObservationIgnored var changed: (() -> Void)?
    @ObservationIgnored var documentChanged: (() -> Void)?
    @ObservationIgnored var httpTask: Task<Void, Never>?
    @ObservationIgnored var httpOperationID: UUID?
    @ObservationIgnored var systemTask: Task<Void, Never>?
    @ObservationIgnored var systemOperationID: UUID?
    @ObservationIgnored var translationOperationID: UUID?
    @ObservationIgnored var jsonTask: Task<Void, Never>?
    @ObservationIgnored var jsonOperationID: UUID?
    @ObservationIgnored var noteTask: Task<Void, Never>?
    @ObservationIgnored var noteOperationID: UUID?
    @ObservationIgnored var reformatTask: Task<Void, Never>?
    @ObservationIgnored var reformatOperationID: UUID?
    init(_ record: DraftRecord = DraftRecord()) {
        apply(record)
    }
    func apply(_ record: DraftRecord) {
        cryptoSessions.removeAll();operationRevision &+= 1;imageCaptureRequest=nil
        if httpTask != nil { httpTask?.cancel(); httpTask = nil; httpOperationID = nil; busy = false }
        if systemTask != nil { systemTask?.cancel(); systemTask = nil; systemOperationID = nil; busy = false }
        if translationOperationID != nil { translationOperationID = nil; busy = false }
        if noteTask != nil { noteTask?.cancel(); noteTask = nil; noteOperationID = nil; busy = false }
        if jsonTask != nil { jsonTask?.cancel(); jsonTask = nil; jsonOperationID = nil; busy = false }
        if reformatTask != nil { reformatTask?.cancel(); reformatTask = nil; reformatOperationID = nil; busy = false }
        documentID = record.documentID
        input = record.input; secondary = record.secondary; output = record.output; mode = record.mode; option = record.option
        http = record.http; httpResult = record.httpResult; json = record.json
        reformat = record.reformat; textDiff = record.textDiff
        noteOptions = record.noteOptions; noteWorkspace = record.noteWorkspace
        messageBoard = record.messageBoard
        media = record.media
        cryptoAsymmetric = record.cryptoAsymmetric
        inputEditor = record.inputEditor; outputEditor = record.outputEditor
        editorRevision += 1
        error = nil; status = ""
    }
    var record: DraftRecord {
        var value = DraftRecord(); value.input = input; value.secondary = secondary; value.output = output
        value.mode = mode; value.option = option; value.documentID = documentID
        value.http = http; value.httpResult = httpResult; value.json = json
        value.reformat = reformat; value.textDiff = textDiff
        value.noteOptions = noteOptions; value.noteWorkspace = noteWorkspace
        value.messageBoard = messageBoard
        value.media = media
        value.cryptoAsymmetric = cryptoAsymmetric
        value.inputEditor = inputEditor; value.outputEditor = outputEditor; return value
    }
}

@Observable @MainActor
final class AppStore {
    var selected = "mootool" { didSet { scheduleSave() } }
    // Transient navigation event: a command can select the current tool while its library is open.
    var navigationRevision: UInt64 = 0
    var recent: [String] = []
    var pinned: [String] = []
    var customGroups: [CustomToolGroup] = []
    var showNavigationSeparators = true
    var showRecent = false
    var sidebarWidth = 215.0
    var hideNavigationTitles = false
    var hiddenNavigationToolIds: [String] = []
    var layoutPaneSizes: [String: [Double]] = [:]
    var documents: [SavedDocument] = []
    var folders: [DocumentFolder] = []
    var vaultPreferences: [String: VaultPreferences] = [:]
    var scratchDrafts: [String: DraftRecord] = [:]
    var noteAttachments: [NoteAttachment] = []
    var attachmentGeneration = 0
    var history: [HistoryRecord] = []
    var httpRequests: [SavedHTTPRequest] = []
    // Keep a previously persisted full draft from the old experimental release
    // unchanged until the user explicitly chooses to forget it. New input and
    // responses never automatically replace or extend that historical copy.
    private var legacyHTTPDraft: DraftRecord?
    private var legacyPrivateDrafts: [String: DraftRecord] = [:]
    private var legacyPrivateHistory:[HistoryRecord]=[]
    private let privateSessionTools = ["net","hardware","translation","qrCode","image","pdf","crypto"]
    private func privateSessionPreferences(_ input: DraftRecord,toolID:String?=nil) -> DraftRecord {
        var value=DraftRecord()
        if toolID=="crypto"{
            value.mode=["symmetric","asymmetric","digest","base","random"].contains(input.mode) ? input.mode : ""
            value.cryptoAsymmetric=["RSA","SM2"].contains(input.cryptoAsymmetric) ? input.cryptoAsymmetric : "RSA"
        }else{value.mode=input.mode}
        return value
    }
    func hasLegacyPrivateDraft(_ id: String) -> Bool { legacyPrivateDrafts[id] != nil || legacyPrivateHistory.contains{$0.toolID==id} }
    private func isLegacyPrivateHistory(_ item: HistoryRecord) -> Bool {
        privateSessionTools.contains(item.toolID) && !(item.toolID == "translation" && item.explicitPrivateSave == true)
    }
    @discardableResult func forgetLegacyPrivateDraft(_ id: String) -> Bool {
        guard privateSessionTools.contains(id), !persistenceBlocked else { return false }
        let oldDraft=legacyPrivateDrafts[id],oldHistory=legacyPrivateHistory
        legacyPrivateDrafts[id]=nil;legacyPrivateHistory.removeAll{$0.toolID==id}
        do {
            // This changes only a workspace snapshot, never the original files,
            // vault mirror, attachments, Keychain, or previous backup exports.
            try requireWorkspaceWrite()
            try repository.save(snapshot())
            return true
        } catch {
            legacyPrivateDrafts[id]=oldDraft;legacyPrivateHistory=oldHistory
            self.error=Self.loc("workspace.error.saveFailed",replacements:["detail":error.localizedDescription])
            return false
        }
    }
    var hasLegacyHTTPDraft: Bool { legacyHTTPDraft != nil }
    func forgetLegacyHTTPDraft() { legacyHTTPDraft = nil; saveNow() }
    var hostProfiles: [SavedHostProfile] = []
    var translationWords: [SavedTranslationWord] = []
    var toolFavorites: [SavedToolFavorite] = []
    var searchPresented = false
    var historyPresented = false
    var error: String?
    var persistenceBlocked = false
    let trialMode: Bool
    var restoringWorkspace=false
    var preparingUpdate=false
    var retainedRestoredOriginal:URL?
    var updateRecoveryReports:[NativeUpdateRecoveryReport]=[]
    @ObservationIgnored private var activeWorkspacePermits=0
    var savePending = false
    @ObservationIgnored let repository: WorkspaceRepository
    @ObservationIgnored private var workspaceLease:WorkspaceLease?
    @ObservationIgnored private var fixtureWorkspaceAccess=false
    @ObservationIgnored private var drafts: [String: ToolDraft] = [:]
    @ObservationIgnored private var saveTask: Task<Void, Never>?
    @ObservationIgnored var suppressDocumentSync = false
    @ObservationIgnored private var vaultDiskBaseline: [String: [String: String]] = [:]
    @ObservationIgnored private var vaultMirrorSuppressedUntil = Date.distantPast
    @ObservationIgnored private var vaultDiskRefreshSuspended = false
    @ObservationIgnored private var vaultWatcher: VaultFilesystemWatcher?
    @ObservationIgnored var jsonCheckpointScheduler: VaultGitCheckpointScheduler?
    @ObservationIgnored var quickNoteCheckpointScheduler: VaultGitCheckpointScheduler?
    @ObservationIgnored var vaultAutoPullTimer: DispatchSourceTimer?
    @ObservationIgnored var vaultAutoPullLastRun: [String: TimeInterval] = [:]
    var editorRestoreGeneration = 0
    enum Bootstrap { case full, workspaceOnly }
    init(directory: URL = Product.dataDirectory, bootstrap: Bootstrap = .full, trial: NativeUpdateTrialContext? = nil) {
        repository = WorkspaceRepository(directory: directory)
        trialMode = trial != nil
        do {
            // workspaceOnly is used exclusively by the isolated native
            // acceptance harness for a second view of its own fixture.
            if let trial {
                guard bootstrap == .full, directory.standardizedFileURL == trial.profile.standardizedFileURL, trial.lease.isCurrent() else { throw ToolError("Native trial workspace identity rejected.") }
                workspaceLease = trial.lease
            } else if bootstrap == .full {
                let lease=try WorkspaceLease(directory:directory)
                do{try lease.requireOrdinaryStartup()}
                catch{
                    if let reports=try? lease.pendingUpdateRecoveryReports(){updateRecoveryReports=Array(reports.prefix(4))}
                    throw error
                }
                workspaceLease=lease
            }
            else {
                guard CommandLine.arguments.contains("--smoke-test"),let fixture=ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] else{throw ToolError("Fixture-only workspace access is disabled.")}
                let root=URL(fileURLWithPath:fixture).standardizedFileURL.resolvingSymlinksInPath().path
                let candidate=directory.standardizedFileURL.resolvingSymlinksInPath().path
                guard candidate==root || candidate.hasPrefix(root+"/") else{throw ToolError("Fixture workspace must remain inside the isolated test directory.")}
                fixtureWorkspaceAccess=true
            }
            restore(try repository.load())
            if trialMode { selected = "mootool"; error = nil }
        }
        catch {
            self.error = Self.loc("workspace.error.loadFailed", replacements: ["detail": error.localizedDescription])
            persistenceBlocked = true
        }
        if !persistenceBlocked && !trialMode {
            do { try syncVaultFilesystem() }
            catch {
                // Keep external bytes intact, and do not auto-import/overwrite a
                // startup conflict. The original snapshot remains available.
                self.error=Self.loc("workspace.error.saveFailed",replacements:["detail":error.localizedDescription])
                vaultDiskRefreshSuspended=true
            }
            if bootstrap == .full {
                startVaultFilesystemWatcher()
                startVaultCheckpointSchedulers()
                startVaultAutoPullTimers()
            }
        }
    }
    func requireWorkspaceWrite() throws {
        guard !persistenceBlocked,!restoringWorkspace,!trialMode,!preparingUpdate else{throw ToolError(Self.loc("settings.error.workspaceBlocked"))}
        guard fixtureWorkspaceAccess || workspaceLease?.isCurrent()==true else{
            persistenceBlocked=true
            error=Self.loc("settings.error.workspaceBlocked")
            saveTask?.cancel();saveTask=nil
            suspendVaultDiskRefresh()
            jsonCheckpointScheduler?.stop();quickNoteCheckpointScheduler?.stop()
            vaultAutoPullTimer?.cancel();vaultAutoPullTimer=nil
            NotificationCenter.default.post(name:.menuBarTrayRefresh,object:nil)
            throw ToolError(Self.loc("settings.error.workspaceBlocked"))
        }
    }
    func updateLease()throws->WorkspaceLease{
        try requireWorkspaceWrite()
        guard let lease=workspaceLease, !fixtureWorkspaceAccess, lease.isCurrent(),
              repository.directory.standardizedFileURL.resolvingSymlinksInPath()==Product.dataDirectory.standardizedFileURL.resolvingSymlinksInPath() else{throw ToolError("Native standard update workspace unavailable.")}
        return lease
    }
    func freezeForConfirmedRestart()throws->WorkspaceLease{
        let lease=try updateLease()
        guard activeWorkspacePermits==0,!drafts.values.contains(where:{$0.busy}) else{throw ToolError("Finish current workspace and tool operations before restarting.")}
        saveTask?.cancel();saveTask=nil
        try repository.save(snapshot());try syncVaultFilesystem();savePending=false
        preparingUpdate=true
        suspendVaultDiskRefresh()
        jsonCheckpointScheduler?.stop();quickNoteCheckpointScheduler?.stop()
        jsonCheckpointScheduler=nil;quickNoteCheckpointScheduler=nil
        vaultAutoPullTimer?.cancel();vaultAutoPullTimer=nil
        NotificationCenter.default.post(name:.menuBarTrayRefresh,object:nil)
        return lease
    }
    func resumeAfterFailedRestart(){
        guard preparingUpdate else{return}
        preparingUpdate=false
        vaultDiskRefreshSuspended=false
        startVaultFilesystemWatcher();startVaultCheckpointSchedulers();startVaultAutoPullTimers()
        NotificationCenter.default.post(name:.menuBarTrayRefresh,object:nil)
    }
    func workspaceMutationPermit()throws->@Sendable ()throws->Void{
        try requireWorkspaceWrite()
        activeWorkspacePermits += 1
        let ticket=WorkspaceMutationTicket(lease:workspaceLease,fixture:fixtureWorkspaceAccess,finished:{[weak self] in
            Task{@MainActor in if let self{self.activeWorkspacePermits=max(0,self.activeWorkspacePermits-1)}}
        })
        return {try ticket.validate()}
    }
    /// User-confirmed restore. Freeze all writes, materialize and validate a
    /// complete private candidate off the UI thread, then exchange atomically.
    func restoreWorkspace(_ backup:WorkspaceSnapshot,language:AppLanguage)async throws->URL{
        try requireWorkspaceWrite()
        guard let lease=workspaceLease else{throw ToolError(Self.loc("settings.error.workspaceBlocked"))}
        guard activeWorkspacePermits==0,!drafts.values.contains(where:{$0.busy}) else{
            let message:String
            switch language{case .zhCN:message="请先结束当前工具和 Git 任务，再恢复资料。";case .jaJP:message="復元する前に実行中のツールと Git 処理を終了してください。";default:message="Finish running tool and Git jobs before restoring."}
            throw ToolError(message)
        }
        saveTask?.cancel();saveTask=nil
        try repository.save(snapshot(),language:language);try syncVaultFilesystem();savePending=false
        jsonCheckpointScheduler?.stop();quickNoteCheckpointScheduler?.stop();vaultAutoPullTimer?.cancel();vaultAutoPullTimer=nil
        suspendVaultDiskRefresh();restoringWorkspace=true
        do{
            let prepared=try await Task.detached(priority:.userInitiated){try WorkspaceRestore.prepare(backup,lease:lease,language:language)}.value
            try Task.checkCancellation()
            guard lease.isCurrent(),activeWorkspacePermits==0 else{throw ToolError("Workspace changed during restore.")}
            try await Task.detached(priority:.userInitiated){try WorkspaceRestore.commit(prepared,lease:lease,language:language)}.value
            // This instance holds the old inode. Never save or mirror after
            // exchange; reopening the app acquires the new active root.
            retainedRestoredOriginal=prepared.retainedOriginalURL;persistenceBlocked=true;restoringWorkspace=false
            NotificationCenter.default.post(name:.menuBarTrayRefresh,object:nil)
            return prepared.retainedOriginalURL
        }catch{
            restoringWorkspace=false
            if lease.isCurrent(){
                resumeVaultDiskRefresh()
                jsonCheckpointScheduler?.start();quickNoteCheckpointScheduler?.start()
                startVaultAutoPullTimers()
            }else{
                persistenceBlocked=true
                self.error=Self.loc("settings.error.workspaceBlocked")
                NotificationCenter.default.post(name:.menuBarTrayRefresh,object:nil)
            }
            throw error
        }
    }
    func startVaultFilesystemWatcher() {
        guard !vaultDiskRefreshSuspended,(try? requireWorkspaceWrite()) != nil else { return }
        vaultWatcher?.stop()
        vaultWatcher = VaultFilesystemWatcher(workspace: repository.directory) { [weak self] in self?.handleVaultFilesystemEvent() }
        vaultWatcher?.start()
    }
    func suspendVaultDiskRefresh() {
        vaultDiskRefreshSuspended = true
        vaultWatcher?.stop()
        vaultWatcher = nil
    }
    func resumeVaultDiskRefresh() {
        vaultDiskRefreshSuspended = false
        startVaultFilesystemWatcher()
    }
    private func handleVaultFilesystemEvent() {
        guard !vaultDiskRefreshSuspended, !persistenceBlocked, Date() >= vaultMirrorSuppressedUntil else { return }
        for toolID in ["json", "quickNote"] where !draft(toolID).busy { refreshVaultFromDisk(toolID: toolID) }
    }
    func draft(_ toolID: String) -> ToolDraft {
        if let draft = drafts[toolID] { return draft }
        let draft = ToolDraft(); draft.changed = { [weak self] in self?.scheduleSave() }
        draft.documentChanged = { [weak self] in self?.synchronizeDocument(toolID) }
        drafts[toolID] = draft; return draft
    }
    func paneWidth(toolID: String, index: Int, default defaultValue: CGFloat, min: CGFloat, max: CGFloat) -> CGFloat {
        CGFloat(LayoutPaneSizes.pane(layoutPaneSizes, toolId: toolID, index: index, default: Double(defaultValue), min: Double(min), max: Double(max)))
    }
    func setPaneWidth(toolID: String, index: Int, value: CGFloat, slots: Int) {
        layoutPaneSizes = LayoutPaneSizes.withPane(layoutPaneSizes, toolId: toolID, index: index, value: Double(value), slots: slots)
        scheduleSave()
    }
    func select(_ id: String) {
        guard !trialMode,!preparingUpdate else{return}
        selected = Catalog.tool(id).id
        navigationRevision &+= 1
        if id != "mootool" { recent = Array(([id] + recent.filter { $0 != id }).prefix(8)) }
        scheduleSave()
    }
    func togglePin(_ id: String) {
        if pinned.contains(id) { pinned.removeAll { $0 == id } } else { pinned.append(id) }; scheduleSave()
    }
    func record(_ id: String, snapshot: DraftRecord? = nil) {
        guard !privateSessionTools.contains(id) else { return }
        recordExplicit(id, snapshot: snapshot)
    }
    func saveTranslationToHistory() { recordExplicit("translation", snapshot: draft("translation").record) }
    private func recordExplicit(_ id: String, snapshot: DraftRecord? = nil) {
        var value = snapshot ?? draft(id).record
        if id == "http" {
            guard value.http?.recordMetadataHistory == true, let response = value.httpResult else { return }
            value = HTTPPrivacy.historyMetadata(value, response: response)
        }
        guard (try? JSONEncoder().encode(value).count) ?? Int.max <= 256 * 1024 else {
            draft(id).status += " · 大文本保留在草稿，不加入历史"; return
        }
        if history.first?.toolID == id && history.first?.draft == value { return }
        history.insert(HistoryRecord(toolID: id, draft: value, explicitPrivateSave: id == "translation" ? true : nil), at: 0)
        let favorites = history.filter(\.favorite); let ordinary = Array(history.filter { !$0.favorite }.prefix(100))
        history = (favorites + ordinary).sorted { $0.date > $1.date }; scheduleSave()
    }
    func snapshot() -> WorkspaceSnapshot {
        var value = WorkspaceSnapshot(); value.selectedTool = selected; value.recent = recent; value.pinned = pinned
        value.customGroups = customGroups; value.showNavigationSeparators = showNavigationSeparators
        value.showRecent = showRecent
        value.sidebarWidth = sidebarWidth
        value.hideNavigationTitles = hideNavigationTitles
        value.hiddenNavigationToolIds = hiddenNavigationToolIds
        value.layoutPaneSizes = layoutPaneSizes
        value.documents = documents; value.folders = folders; value.vaultPreferences = vaultPreferences
        value.scratchDrafts = scratchDrafts
        value.noteAttachments = noteAttachments.isEmpty ? nil : noteAttachments
        value.history = (history + legacyPrivateHistory).sorted{$0.date>$1.date}; value.httpRequests = httpRequests; value.hostProfiles = hostProfiles.isEmpty ? nil : hostProfiles
        value.translationWords = translationWords.isEmpty ? nil : translationWords
        value.toolFavorites = toolFavorites.isEmpty ? nil : toolFavorites
        value.drafts = drafts.mapValues(\.record)
        if let http = value.drafts["http"] {
            value.drafts["http"] = legacyHTTPDraft ?? HTTPPrivacy.sessionPreferences(http)
        } else if let legacyHTTPDraft { value.drafts["http"] = legacyHTTPDraft }
        for id in privateSessionTools {
            if let active = value.drafts[id] { value.drafts[id] = legacyPrivateDrafts[id] ?? privateSessionPreferences(active,toolID:id) }
            else if let old = legacyPrivateDrafts[id] { value.drafts[id] = old }
        }
        return value
    }
    /// Explicit portable backup excludes historical private session contents.
    /// Local snapshots preserve the old bytes until the user forgets them.
    func snapshotForBackup()->WorkspaceSnapshot{
        var value=snapshot()
        for id in privateSessionTools {if let record=value.drafts[id]{value.drafts[id]=privateSessionPreferences(record,toolID:id)}}
        value.history.removeAll{isLegacyPrivateHistory($0)}
        return value
    }
    func restore(_ value: WorkspaceSnapshot) {
        editorRestoreGeneration += 1
        suppressDocumentSync = true; defer { suppressDocumentSync = false }
        selected = Catalog.tool(value.selectedTool).id; recent = value.recent; pinned = value.pinned
        customGroups = value.customGroups; showNavigationSeparators = value.showNavigationSeparators
        showRecent = value.showRecent
        sidebarWidth = value.sidebarWidth
        hideNavigationTitles = value.hideNavigationTitles
        hiddenNavigationToolIds = value.hiddenNavigationToolIds
        layoutPaneSizes = value.layoutPaneSizes
        documents = value.documents; legacyPrivateHistory=value.history.filter{isLegacyPrivateHistory($0)};history=value.history.filter{!isLegacyPrivateHistory($0)}; httpRequests = value.httpRequests ?? []
        if let http = value.drafts["http"], http != HTTPPrivacy.sessionPreferences(http) { legacyHTTPDraft = http }
        else { legacyHTTPDraft = nil }
        legacyPrivateDrafts = [:]
        for id in privateSessionTools {
            if let old = value.drafts[id], old != privateSessionPreferences(old,toolID:id) { legacyPrivateDrafts[id] = old }
        }
        hostProfiles = value.hostProfiles ?? []
        translationWords = value.translationWords ?? []
        toolFavorites = value.toolFavorites ?? []
        folders = value.folders ?? []; vaultPreferences = value.vaultPreferences ?? [:]
        scratchDrafts = value.scratchDrafts ?? [:]
        noteAttachments = value.noteAttachments ?? []; attachmentGeneration += 1
        // Retain observed draft objects so already-open windows see restored content.
        for id in Set(drafts.keys).union(value.drafts.keys) {
            let record = value.drafts[id] ?? DraftRecord(); let draft = draft(id)
            draft.apply(privateSessionTools.contains(id) ? privateSessionPreferences(record,toolID:id) : record)
            if let documentID = draft.documentID, !documents.contains(where: { $0.id == documentID && $0.toolID == id }) { draft.documentID = nil }
        }
    }
    func scheduleSave() {
        guard !persistenceBlocked,!restoringWorkspace,!trialMode,!preparingUpdate else { return }
        savePending = true
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(400)) } catch { return }
            self?.saveNow()
        }
    }
    func saveNow() {
        guard !persistenceBlocked,!restoringWorkspace,!trialMode,!preparingUpdate else { return }
        do {
            try requireWorkspaceWrite()
            try repository.save(snapshot())
            try syncVaultFilesystem()
            savePending = false
        } catch { self.error = Self.loc("workspace.error.saveFailed", replacements: ["detail": error.localizedDescription]) }
    }
    func syncVaultFilesystem(_ proposed:DocumentVault?=nil) throws {
        try requireWorkspaceWrite()
        vaultMirrorSuppressedUntil = Date().addingTimeInterval(0.6)
        let candidate=proposed ?? vault
        try VaultFilesystemSync.sync(
            vault: candidate,
            workspace: repository.directory,
            previous: vaultDiskBaseline,
            noteAttachments: noteAttachments,
            readNoteAttachment: { try self.repository.attachmentRepository.read($0) }
        )
        vaultDiskBaseline["json"] = VaultFilesystemSync.baseline(for: "json", vault: candidate)
        vaultDiskBaseline["quickNote"] = VaultFilesystemSync.baseline(for: "quickNote", vault: candidate)
    }
    func refreshVaultFromDisk(toolID: String) {
        guard !persistenceBlocked else { return }
        do {
            try requireWorkspaceWrite()
            let baseline = vaultDiskBaseline[toolID] ?? [:]
            let changes = try VaultFilesystemSync.detectChanges(toolID: toolID, vault: vault, workspace: repository.directory, baseline: baseline)
            guard !changes.isEmpty else { return }
            var next = vault
            var conflicts: [String] = []
            var activeContent:String?
            var activeDeleted=false
            for change in changes {
                switch change.kind {
                case .updated:
                    guard let id = change.documentID, let content = change.content else { continue }
                    if hasUnmirroredEdits(toolID: toolID, documentID: id) { conflicts.append(change.relativePath); continue }
                    guard let index = next.documents.firstIndex(where: { $0.id == id }) else { continue }
                    next.documents[index].content = content
                    next.documents[index].modified = Date()
                    if draft(toolID).documentID == id { activeContent=content }
                case .imported:
                    guard let content = change.content else { continue }
                    _ = try next.importDocuments([DocumentImportItem(relativePath: change.relativePath, content: content)], toolID: toolID, parent: nil)
                case .deleted:
                    guard let id = change.documentID else { continue }
                    if hasUnmirroredEdits(toolID: toolID, documentID: id) { conflicts.append(change.relativePath); continue }
                    _ = next.delete(id)
                    if draft(toolID).documentID == id, !draft(toolID).busy, draft(toolID).noteOperationID == nil { activeDeleted=true }
                }
            }
            if !conflicts.isEmpty {
                let paths = conflicts.joined(separator: Self.loc("common.listSeparator"))
                error = Self.loc("vault.error.diskMergeConflict", replacements: ["paths": paths])
                return
            }
            try commitVault(next)
            if activeDeleted { draft(toolID).documentID=nil; draft(toolID).status=Self.loc("vault.status.deletedOnDisk") }
            else if let activeContent { suppressDocumentSync=true; draft(toolID).input=activeContent; suppressDocumentSync=false }
            draft(toolID).status = Self.loc("vault.status.diskRefreshed", replacements: ["count": "\(changes.count)"])
        } catch { self.error = Self.loc("vault.error.readDiskFailed", replacements: ["detail": error.localizedDescription]) }
    }
    private func hasUnmirroredEdits(toolID: String, documentID: UUID) -> Bool {
        guard let doc = documents.first(where: { $0.id == documentID && $0.toolID == toolID }) else { return false }
        let path = vault.path(of: documentID)
        let baseline = vaultDiskBaseline[toolID]?[path] ?? doc.content
        return doc.content != baseline
    }
    func revealVaultEntry(_ entryID: UUID) throws {
        try syncVaultFilesystem()
        guard let url = VaultFilesystemSync.entryURL(entryID: entryID, vault: vault, workspace: repository.directory) else {
            throw ToolError(Self.loc("vault.error.finderRevealFailed"))
        }
        guard FileManager.default.fileExists(atPath: url.path) else { throw ToolError(Self.loc("vault.error.diskCopyMissing")) }
        NSWorkspace.shared.activateFileViewerSelecting([url])
    }
    func runRegex(_ draft:ToolDraft,language:AppLanguage){
        guard !draft.busy else{return}
        let value=draft.record, flags=draft.regexFlags, operation=UUID()
        let replace=value.mode=="replace" || value.mode=="替换"
        let request=PDFWorker.RegexRequest(input:value.input,pattern:value.secondary,replacement:replace ? value.option : nil,flags:flags,language:language)
        draft.regexOperation=operation;draft.busy=true;draft.error=nil;draft.status=""
        func current()->Bool{draft.regexOperation==operation && draft.input==value.input && draft.secondary==value.secondary && draft.option==value.option && draft.mode==value.mode && draft.regexFlags==flags}
        draft.regexTask=Task{@MainActor in
            defer{if draft.regexOperation==operation{draft.regexOperation=nil;draft.regexTask=nil;draft.busy=false}}
            do{
                let result=try await PDFWorker.regex(request)
                try Task.checkCancellation()
                guard current() else{draft.status=AppLocalization.string("regex.status.changed",language:language);return}
                draft.output=result;draft.status=String(format:AppLocalization.string("tool.status.doneChars",language:language),result.count)
                var completed=value;completed.output=result;record("regex",snapshot:completed)
            }catch is CancellationError{if draft.regexOperation==operation{draft.status=AppLocalization.string("regex.status.cancelled",language:language)}}
            catch{if current(){draft.error=error.localizedDescription}else if draft.regexOperation==operation{draft.status=AppLocalization.string("regex.status.changed",language:language)}}
        }
    }
    func cancelRegex(_ draft:ToolDraft){draft.regexTask?.cancel()}
    func run(_ id: String, onSuccess: ((String)->Void)? = nil, operation: @escaping (DraftRecord) throws -> String) {
        let draft = draft(id); guard !draft.busy else { return }
        let value = draft.record
        let language = AppLanguage.normalized(nativeDefaults.string(forKey: "general.language"))
        guard value.input.utf8.count + value.secondary.utf8.count <= 10 * 1024 * 1024 else {
            draft.error = AppLocalization.string("tool.inputTooLarge", language: language)
            return
        }
        draft.busy = true; draft.error = nil
        let revision=draft.operationRevision
        let selectedAtStart=selected
        func stale() -> Bool {
            ["crypto","cron"].contains(id) && (draft.operationRevision != revision || (selectedAtStart==id && selected != id))
        }
        Task {
            do {
                let result = try await Task.detached(priority: .userInitiated) { try operation(value) }.value
                let status = String(format: AppLocalization.string("tool.status.doneChars", language: language), result.count)
                if stale() {
                    draft.status=AppLocalization.string("regex.status.changed",language:language)
                }else{
                    if draft.documentID == value.documentID { draft.output = result; draft.status = status; onSuccess?(result) }
                    else if let documentID = value.documentID, let index = documents.firstIndex(where: { $0.id == documentID && $0.toolID == id }) { documents[index].output = result; scheduleSave() }
                    var completed = value; completed.output = result; record(id, snapshot: completed)
                }
            } catch { if !stale(), draft.documentID == value.documentID { draft.error = error.localizedDescription } }
            draft.busy = false
        }
    }

    private static func uiLanguage() -> AppLanguage {
        AppLanguage.normalized(nativeDefaults.string(forKey: "general.language"))
    }

    private static func loc(_ key: String, replacements: [String: String] = [:]) -> String {
        var text = AppLocalization.string(key, language: uiLanguage())
        for (placeholder, value) in replacements {
            text = text.replacingOccurrences(of: "{\(placeholder)}", with: value)
        }
        return text
    }
}


private final class WorkspaceMutationTicket:@unchecked Sendable{
    private let lease:WorkspaceLease?,fixture:Bool,finished:@Sendable ()->Void
    init(lease:WorkspaceLease?,fixture:Bool,finished:@escaping @Sendable ()->Void){
        self.lease=lease;self.fixture=fixture;self.finished=finished
    }
    func validate()throws{guard fixture || lease?.isCurrent()==true else{throw ToolError("Workspace identity or lock changed.")}}
    deinit{finished()}
}

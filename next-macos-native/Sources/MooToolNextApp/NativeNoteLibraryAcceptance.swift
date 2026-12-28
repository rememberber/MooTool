import SwiftUI
import MooToolNextCore

@MainActor enum NativeNoteLibraryAcceptance {
    static func run(store:AppStore,window:NSWindow,output:URL) async throws -> [[String:Any]] {
        var reports:[[String:Any]]=[]
        let saved=store.snapshot()
        let noteID=try XCTlike(store.documents.first(where:{$0.toolID=="quickNote"})?.id,"No seeded note")
        let folder=try XCTlike(store.documents.first(where:{$0.id==noteID})?.parentID,"No seeded folder")
        let rootID=try store.createVaultDocument("quickNote",name:"Root fixture.md",parent:nil,content:"Outside folder synthetic")
        try store.openDocument(noteID)
        store.select("quickNote")
        store.updateVaultPreference("quickNote"){$0.treeVisible=true;$0.noteFolderScope=folder;$0.sort = .modified;$0.query=""}
        NSApp.activate(ignoringOtherApps:true);window.makeKeyAndOrderFront(nil)
        window.setContentSize(NSSize(width:1280,height:820))
        try await settle(window)
        guard NativeJSONAcceptance.acceptanceAnchor("note.library.ready",in:window) != nil,
              NativeJSONAcceptance.acceptanceAnchor("note.library.row."+noteID.uuidString,in:window) != nil,
              NativeJSONAcceptance.acceptanceAnchor("note.library.row."+rootID.uuidString,in:window) == nil
        else{throw ToolError("Native note library must filter actual rendered rows by folder")}
        store.updateVaultPreference("quickNote"){$0.query="unique no match synthetic"}
        try await settle(window)
        guard NativeJSONAcceptance.acceptanceAnchor("note.library.row."+noteID.uuidString,in:window)==nil
        else{throw ToolError("Native note library did not remove filtered row")}
        store.updateVaultPreference("quickNote"){$0.query="";$0.noteFolderScope=nil}
        try await settle(window)
        guard NativeJSONAcceptance.acceptanceAnchor("note.library.row."+rootID.uuidString,in:window) != nil
        else{throw ToolError("All Notes must show root note")}
        guard store.draft("quickNote").documentID==noteID else{throw ToolError("Search/folder changes switched active document")}
        for code in ["zh-CN","en-US","ja-JP"] {
            nativeDefaults.set(code,forKey:"general.language")
            for theme in ["light","dark"] {
                nativeDefaults.set(theme,forKey:"appearance")
                for width in [1280.0,760.0] {
                    window.setContentSize(NSSize(width:width,height:width==760 ? 540:820))
                    try await settle(window)
                    try capture(window,name:"note-library-\(code)-\(theme)-\(Int(width))",output:output,reports:&reports)
                    // Compact window exposes the native note picker instead of a squeezed pane.
                    if width==760 {
                        guard NativeJSONAcceptance.acceptanceAnchor("note.library.toggle",in:window) != nil else{throw ToolError("Compact note library control missing")}
                        // Open the actual compact native popover once; do not
                        // pretend the presence of a toolbar icon proves it works.
                        if code=="zh-CN" && theme=="light" {
                            try NativeJSONAcceptance.press("note.library.toggle",in:window)
                            try await settle(window)
                            guard let popup=NSApp.windows.first(where:{
                                NativeJSONAcceptance.acceptanceAnchor("note.library.ready",in:$0) != nil
                            })else{throw ToolError("Compact picker did not render the actual note list")}
                            try capture(popup,name:"note-library-compact-picker",output:output,reports:&reports)
                            try NativeJSONAcceptance.press("note.library.toggle",in:window)
                            try await settle(window)
                        }
                    }
                }
            }
        }
        try store.deleteVaultEntry(rootID)
        try store.openDocument(noteID)
        store.updateVaultPreference("quickNote"){$0.noteFolderScope=saved.vaultPreferences?["quickNote"]?.noteFolderScope}
        return reports
    }
    private static func XCTlike<T>(_ value:T?,_ message:String)throws->T{guard let value else{throw ToolError(message)};return value}
    private static func settle(_ window:NSWindow)async throws{
        window.contentView?.layoutSubtreeIfNeeded();window.displayIfNeeded()
        try await Task.sleep(for:.milliseconds(400));window.contentView?.layoutSubtreeIfNeeded()
    }
    private static func capture(_ window:NSWindow,name:String,output:URL,reports:inout [[String:Any]])throws{
        guard let root=window.contentView?.superview ?? window.contentView,let image=root.bitmapImageRepForCachingDisplay(in:root.bounds)else{throw ToolError("Cannot render "+name)}
        root.cacheDisplay(in:root.bounds,to:image)
        guard let data=image.representation(using:.png,properties:[:])else{throw ToolError("Cannot encode "+name)}
        try data.write(to:output.appendingPathComponent(name+".png"))
        reports.append(["name":name,"width":window.contentLayoutRect.width,"height":window.contentLayoutRect.height,"screenshot":name+".png"])
    }
}

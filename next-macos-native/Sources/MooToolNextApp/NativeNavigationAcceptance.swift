import SwiftUI
import MooToolNextCore

/// Only runs in the explicit isolated acceptance workspace.
@MainActor enum NativeNavigationAcceptance {
    static func run(store:AppStore,window:NSWindow,output:URL) async throws -> [[String:Any]] {
        var reports:[[String:Any]]=[]
        let before=store.draft("json").input
        store.pinned=["json","quickNote","pdf","http","regex"]
        store.hiddenNavigationToolIds=["regex"]
        store.showRecent=true
        store.select("mootool")
        NSApp.activate(ignoringOtherApps:true); window.makeKeyAndOrderFront(nil)
        window.setContentSize(NSSize(width:1150,height:735))
        try await settle(window)
        try NativeJSONAcceptance.press("native.openLibrary",in:window)
        try await settle(window)
        let routeVisible=NativeJSONAcceptance.acceptanceAnchor("native.library.ready",in:window) != nil
        guard routeVisible,store.selected=="mootool" else { throw ToolError("The tool library must never persist a non-catalog route.") }
        let libraryIDs=NativeNavigation.libraryIDs(query:"",language:.zhCN)
        guard libraryIDs.contains("regex"),libraryIDs.count==Catalog.tools.count-1 else { throw ToolError("The full catalog must remain discoverable.") }
        try capture(window,name:"native-library-light",output:output,reports:&reports)
        // This is the same route used by the Tools menu and command palette.
        // The separately exercised native accessibility list click is a UI check;
        // simulated NSView event coordinates are not reliable for virtualized List rows.
        store.select("quickNote")
        try await settle(window)
        guard store.selected=="quickNote", NativeJSONAcceptance.acceptanceAnchor("native.library.ready",in:window)==nil
        else { throw ToolError("Existing tool route failed to leave library.") }
        try capture(window,name:"native-note-routed",output:output,reports:&reports)
        store.select("mootool")
        try await settle(window)
        try NativeJSONAcceptance.press("native.openLibrary",in:window)
        try await settle(window)
        store.select("mootool")  // same selection from menu/command palette
        try await settle(window)
        guard NativeJSONAcceptance.acceptanceAnchor("native.library.ready",in:window)==nil else { throw ToolError("A same-tool command must leave the library.") }
        store.select("json")
        try await settle(window)
        guard store.draft("json").input==before else { throw ToolError("Routing changed an existing tool draft.") }
        store.select("mootool")
        for (language,code) in [(AppLanguage.zhCN,"zh-CN"),(.enUS,"en-US"),(.jaJP,"ja-JP")] {
            nativeDefaults.set(code,forKey:"general.language")
            for theme in ["light","dark"] {
                nativeDefaults.set(theme,forKey:"appearance")
                for width in [1150.0,760.0] {
                    window.setContentSize(NSSize(width:width,height:width==760 ? 520:735)); try await settle(window)
                    try capture(window,name:"native-workspace-\(code)-\(theme)-\(Int(width))",output:output,reports:&reports)
                }
                let settings=NSWindow(contentRect:NSRect(x:0,y:0,width:720,height:520),styleMask:[.titled,.closable,.resizable],backing:.buffered,defer:false)
                settings.isReleasedWhenClosed=false
                settings.contentView=NSHostingView(rootView:SettingsView().environment(store).environment(\.appLanguage,language).environment(\.locale,language.locale).preferredColorScheme(theme=="dark" ? .dark:.light))
                settings.center(); settings.makeKeyAndOrderFront(nil)
                try await settle(settings)
                try capture(settings,name:"native-settings-\(code)-\(theme)",output:output,reports:&reports)
                settings.close()
                window.makeKeyAndOrderFront(nil)
            }
        }
        return reports
    }
    private static func settle(_ window:NSWindow) async throws {
        window.contentView?.layoutSubtreeIfNeeded(); window.displayIfNeeded()
        try await Task.sleep(for:.milliseconds(400))
        window.contentView?.layoutSubtreeIfNeeded()
    }
    private static func capture(_ window:NSWindow,name:String,output:URL,reports:inout [[String:Any]]) throws {
        guard let root=window.contentView?.superview ?? window.contentView,
              let bitmap=root.bitmapImageRepForCachingDisplay(in:root.bounds) else { throw ToolError("Cannot capture native window: "+name) }
        root.cacheDisplay(in:root.bounds,to:bitmap)
        guard let data=bitmap.representation(using:.png,properties:[:]) else { throw ToolError("Cannot encode native screenshot.") }
        try data.write(to:output.appendingPathComponent(name+".png"))
        reports.append(["name":name,"width":window.contentLayoutRect.width,"height":window.contentLayoutRect.height,"screenshot":name+".png"])
    }
}

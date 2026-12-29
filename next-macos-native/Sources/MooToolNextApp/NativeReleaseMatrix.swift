import SwiftUI
import MooToolNextCore

/// Release layout acceptance uses only the real, isolated main window. It
/// does not activate the app or click through the owner's desktop.
@MainActor enum NativeReleaseMatrix {
    static func run(store:AppStore,window:NSWindow,output:URL) async throws -> [[String:Any]] {
        guard CommandLine.arguments.contains("--smoke-test"),
              CommandLine.arguments.contains("--release-matrix"),
              ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] != nil,
              !store.persistenceBlocked else { throw ToolError("Release matrix requires an isolated workspace.") }
        var reports:[[String:Any]]=[]
        let captures=Set(["mootool","quickNote","json","http","pdf","reformat","textDiff"])
        let note=store.draft("quickNote").input, json=store.draft("json").input
        window.orderBack(nil)
        for language in ["zh-CN","en-US","ja-JP"] {
            nativeDefaults.set(language,forKey:"general.language")
            for appearance in ["light","dark"] {
                nativeDefaults.set(appearance,forKey:"appearance")
                for (width,height) in [(760.0,520.0),(1024.0,700.0),(1440.0,900.0)] {
                    window.setContentSize(NSSize(width:width,height:height))
                    for tool in Catalog.tools {
                        let start=ProcessInfo.processInfo.systemUptime
                        store.select(tool.id)
                        let marker="release.route."+tool.id
                        var found:NSView?
                        for _ in 0..<25 {
                            window.contentView?.layoutSubtreeIfNeeded()
                            window.displayIfNeeded()
                            try await Task.sleep(for:.milliseconds(80))
                            if let anchor=NativeJSONAcceptance.acceptanceAnchor(marker,in:window),
                               anchor.bounds.width>0,anchor.bounds.height>0,
                               !anchor.isHiddenOrHasHiddenAncestor {
                                found=anchor;break
                            }
                        }
                        guard let anchor=found else { throw ToolError("Route failed layout: \(language)/\(appearance)/\(Int(width))/\(tool.id)") }
                        let actual=window.contentLayoutRect
                        let name="release-\(language)-\(appearance)-\(Int(width))-\(tool.id)"
                        var report:[String:Any]=["tool":tool.id,"language":language,"appearance":appearance,"requestedWidth":width,"requestedHeight":height,"width":actual.width,"height":actual.height,"detailWidth":anchor.bounds.width,"detailHeight":anchor.bounds.height,"routeSeconds":ProcessInfo.processInfo.systemUptime-start]
                        // Capture full window chrome only for representative workspaces;
                        // other routes are positively checked via their actual laid-out view.
                        if captures.contains(tool.id) {
                            guard let root=window.contentView?.superview ?? window.contentView,
                                  let bitmap=root.bitmapImageRepForCachingDisplay(in:root.bounds) else {throw ToolError("Capture failed: "+name)}
                            root.cacheDisplay(in:root.bounds,to:bitmap)
                            guard let data=bitmap.representation(using:.png,properties:[:]) else {throw ToolError("Capture encoding failed: "+name)}
                            try data.write(to:output.appendingPathComponent(name+".png"))
                            report["screenshot"]=name+".png"
                        }
                        reports.append(report)
                    }
                    print("MATRIX \(language) \(appearance) \(Int(width)): \(Catalog.tools.count) routes");fflush(stdout)
                }
            }
        }
        guard reports.count==Catalog.tools.count*3*2*3,
              store.draft("quickNote").input==note,store.draft("json").input==json else {throw ToolError("Tool switching lost work or omitted a matrix route.")}
        return reports
    }
}

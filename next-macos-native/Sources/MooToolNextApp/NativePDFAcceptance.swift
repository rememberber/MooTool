import AppKit
import SwiftUI
import CoreText
import PDFKit
import MooToolNextCore

/// Test-only native selectors. All paths are generated inside the isolated
/// acceptance workspace; the normal application never accesses this fixture.
@MainActor enum NativePDFAcceptance {
    static var enabled: Bool {
        CommandLine.arguments.contains("--smoke-test") && CommandLine.arguments.contains("--pdf-only") &&
        ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] != nil
    }
    static var sources: [URL] {
        guard enabled else {return []}
        return ["PDF-fixture-A.pdf","PDF-fixture-B.pdf"].map{nativeWorkspaceDirectory.appendingPathComponent($0)}
    }
    static var batchFolder: URL {nativeWorkspaceDirectory.appendingPathComponent("PDF-fixture-results",isDirectory:true)}
    static var organized: URL {nativeWorkspaceDirectory.appendingPathComponent("PDF-fixture-organized.pdf")}
    static func fixture(_ label:String) throws ->Data {
        let width=1050,height=780
        var pixels=Data(count:width*height*4)
        pixels.withUnsafeMutableBytes{raw in
            let data=raw.bindMemory(to:UInt8.self);var seed:UInt32=12345
            for i in 0..<(width*height){for c in 0..<3{seed=seed &* 1664525 &+ 1013904223;data[i*4+c]=UInt8(truncatingIfNeeded:seed>>24)};data[i*4+3]=255}
        }
        guard let provider=CGDataProvider(data:pixels as CFData),
              let image=CGImage(width:width,height:height,bitsPerComponent:8,bitsPerPixel:32,bytesPerRow:width*4,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGBitmapInfo(rawValue:CGImageAlphaInfo.noneSkipLast.rawValue),provider:provider,decode:nil,shouldInterpolate:false,intent:.defaultIntent) else {throw ToolError("Cannot make fixture image")}
        let data=NSMutableData()
        guard let consumer=CGDataConsumer(data:data as CFMutableData)else{throw ToolError("Cannot make PDF consumer")}
        var box=CGRect(x:0,y:0,width:612,height:792)
        guard let context=CGContext(consumer:consumer,mediaBox:&box,nil)else{throw ToolError("Cannot make PDF context")}
        context.beginPDFPage(nil)
        let line=CTLineCreateWithAttributedString(NSAttributedString(string:"MooTool PDF synthetic "+label,attributes:[NSAttributedString.Key(kCTFontAttributeName as String):CTFontCreateWithName("Helvetica" as CFString,20,nil)]))
        context.textPosition=CGPoint(x:35,y:745);CTLineDraw(line,context)
        context.draw(image,in:CGRect(x:36,y:170,width:540,height:400))
        context.setStrokeColor(CGColor(gray:0.2,alpha:1));context.stroke(CGRect(x:50,y:100,width:110,height:50))
        context.endPDFPage();context.closePDF()
        return data as Data
    }
    private static func settle(_ window:NSWindow) async throws {
        window.contentView?.layoutSubtreeIfNeeded();window.displayIfNeeded()
        try await Task.sleep(for:.milliseconds(300));window.contentView?.layoutSubtreeIfNeeded()
    }
    private static func wait(_ test:()->Bool) async throws {
        for _ in 0..<480{if test(){return};try await Task.sleep(for:.milliseconds(100))}
        throw ToolError("Timed out awaiting native PDF control")
    }
    private static func require(_ condition:Bool,_ message:String)throws{if !condition{throw ToolError("PDF native acceptance: "+message)}}
    static func run(store:AppStore,window:NSWindow,output:URL)async throws ->[[String:Any]] {
        guard enabled,store.repository.directory.standardizedFileURL == nativeWorkspaceDirectory.standardizedFileURL else{throw ToolError("Isolated PDF acceptance only")}
        let originals=try [fixture("A"),fixture("B")]
        for (url,data) in zip(sources,originals){try data.write(to:url,options:.withoutOverwriting)}
        try FileManager.default.createDirectory(at:batchFolder,withIntermediateDirectories:false)
        store.selected="pdf";window.setContentSize(NSSize(width:1440,height:850));window.makeKeyAndOrderFront(nil)
        try await settle(window)
        try NativeJSONAcceptance.press("pdf.choose",in:window);try await settle(window)
        try NativeJSONAcceptance.press("pdf.prepare",in:window)
        try await wait{NativeJSONAcceptance.acceptanceAnchor("pdf.saveBatch",in:window) != nil}
        try await settle(window)
        try NativeJSONAcceptance.press("pdf.saveBatch",in:window)
        try await wait{(try? FileManager.default.contentsOfDirectory(at:batchFolder,includingPropertiesForKeys:nil).count)==2}
        let saved=try FileManager.default.contentsOfDirectory(at:batchFolder,includingPropertiesForKeys:nil).sorted{$0.lastPathComponent<$1.lastPathComponent}
        var savedBytes=[Data]()
        for (index,url) in saved.enumerated(){
            let data=try Data(contentsOf:url);savedBytes.append(data)
            try require(data.count<originals[index].count,"No actual reduction")
            try require(PDFDocument(data:data)?.page(at:0)?.string==PDFDocument(data:originals[index])?.page(at:0)?.string,"Text changed")
        }
        try NativeJSONAcceptance.press("pdf.saveBatch",in:window);try await settle(window)
        try await wait{NativeJSONAcceptance.acceptanceAnchor("pdf.export.feedback",in:window) != nil}
        for (url,data) in zip(saved,savedBytes){try require(try Data(contentsOf:url)==data,"Existing exported file changed")}
        var reports:[[String:Any]]=[]
        func capture(_ mode:String)async throws {
            for code in ["zh-CN","en-US","ja-JP"] {
                nativeDefaults.set(code,forKey:"general.language")
                for theme in ["light","dark"]{
                    nativeDefaults.set(theme,forKey:"appearance")
                    for width in [1440.0,940.0,760.0]{
                        window.setContentSize(NSSize(width:width,height:720));try await settle(window)
                        let name="pdf-\(mode)-\(code)-\(theme)-\(Int(width))"
                        guard let frame=window.contentView?.superview ?? window.contentView,
                              let bitmap=frame.bitmapImageRepForCachingDisplay(in:frame.bounds)else{throw ToolError("Cannot capture PDF native layout")}
                        frame.cacheDisplay(in:frame.bounds,to:bitmap)
                        guard let data=bitmap.representation(using:.png,properties:[:])else{throw ToolError("Cannot encode PDF screenshot")}
                        try data.write(to:output.appendingPathComponent(name+".png"))
                        reports.append(["tool":"pdf","mode":mode,"language":code,"appearance":theme,"width":width,"screenshot":name+".png"])
                    }
                }
            }
        }
        try await capture("compress")
        // The isolated test switches the actual segmented view through a
        // test-only notification; selection and prepare/export use real controls.
        NotificationCenter.default.post(name:.nativePDFTestOrganize,object:nil)
        window.setContentSize(NSSize(width:1440,height:850));try await settle(window)
        try NativeJSONAcceptance.press("pdf.organize.choose",in:window);try await settle(window)
        try NativeJSONAcceptance.press("pdf.organize.prepare",in:window)
        try await wait{NativeJSONAcceptance.acceptanceAnchor("pdf.organize.ready",in:window) != nil}
        try await settle(window)
        try NativeJSONAcceptance.press("pdf.organize.export",in:window)
        try await wait{FileManager.default.fileExists(atPath:organized.path)}
        let result=try Data(contentsOf:organized)
        let document=PDFDocument(data:result)
        try require(document?.pageCount==2 && document?.page(at:0)?.string?.contains("synthetic A")==true && document?.page(at:1)?.string?.contains("synthetic B")==true,"Organized page order/text")
        try await capture("organize")
        for (url,data) in zip(sources,originals){try require(try Data(contentsOf:url)==data,"Original changed")}
        store.saveNow()
        let persisted=String(decoding:try WorkspaceRepository.encode(store.repository.load()),as:UTF8.self)
        try require(!persisted.contains("PDF-fixture-A.pdf") && !persisted.contains("PDF-fixture-B.pdf"),"Private PDF paths persisted")
        print("PASS: native PDF batch prepare/export/no-clobber, actual smaller PDFs, selectable text, organize/preview/export, originals unchanged and \(reports.count) layouts")
        return reports
    }
}
extension Notification.Name {static let nativePDFTestOrganize=Notification.Name("MooToolNativePDFIsolatedTestOrganize")}

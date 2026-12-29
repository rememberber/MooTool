import AppKit
import SwiftUI
import MooToolNextCore
import ImageIO
import CoreText

@MainActor enum NativeMediaAcceptance{
    static var enabled:Bool{CommandLine.arguments.contains("--smoke-test") && CommandLine.arguments.contains("--media-only") && ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] != nil}
    static let generatedText="MooTool generated 中文・日本語"
    static let recognizedText="MooTool recognized https://example.invalid"
    static var imageSources:[URL]{guard enabled else{return []};return ["media-fixture-A.png","media-fixture-B.png"].map{nativeWorkspaceDirectory.appendingPathComponent($0)}}
    static var qrSource:URL{nativeWorkspaceDirectory.appendingPathComponent("media-fixture-QR.png")}
    static var qrOutput:URL{nativeWorkspaceDirectory.appendingPathComponent("media-result-QR.png")}
    static var imageFolder:URL{nativeWorkspaceDirectory.appendingPathComponent("media-results",isDirectory:true)}
    static func wait(maxSeconds:Int=30,_ condition:()->Bool)async throws{
        for _ in 0..<(maxSeconds*10){if condition(){return};try await Task.sleep(for:.milliseconds(100))}
        throw ToolError("Media acceptance timed out")
    }
    static func settle(_ window:NSWindow)async throws{
        window.contentView?.layoutSubtreeIfNeeded();window.displayIfNeeded();try await Task.sleep(for:.milliseconds(300));window.contentView?.layoutSubtreeIfNeeded()
    }
    static func require(_ condition:Bool,_ reason:String)throws{if !condition{throw ToolError("Media acceptance: "+reason)}}
    static func textFixture()throws->Data{
        guard let ctx=CGContext(data:nil,width:1000,height:300,bitsPerComponent:8,bytesPerRow:4000,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)else{throw ToolError("OCR fixture canvas")}
        ctx.setFillColor(CGColor(gray:1,alpha:1));ctx.fill(CGRect(x:0,y:0,width:1000,height:300))
        let attributes:[NSAttributedString.Key:Any]=[NSAttributedString.Key(kCTFontAttributeName as String):CTFontCreateWithName("Helvetica-Bold" as CFString,75,nil),NSAttributedString.Key(kCTForegroundColorAttributeName as String):CGColor(gray:0,alpha:1)]
        ctx.textPosition=CGPoint(x:50,y:110);CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string:"MOOTOOL LOCAL",attributes:attributes)),ctx)
        let data=NSMutableData()
        guard let image=ctx.makeImage(),let dest=CGImageDestinationCreateWithData(data as CFMutableData,"public.png" as CFString,1,nil)else{throw ToolError("OCR fixture encoder")}
        CGImageDestinationAddImage(dest,image,nil);guard CGImageDestinationFinalize(dest)else{throw ToolError("OCR fixture encoding")};return data as Data
    }
    static func run(store:AppStore,window:NSWindow,output:URL) async throws->[[String:Any]]{
        guard enabled,store.repository.directory.standardizedFileURL==nativeWorkspaceDirectory.standardizedFileURL else{throw ToolError("Isolated media acceptance only")}
        let originals=try [textFixture(),LocalMedia.generateQR("synthetic image B",level:"Q")]
        for (url,bytes) in zip(imageSources,originals){try bytes.write(to:url,options:.withoutOverwriting)}
        let qr=try LocalMedia.generateQR(recognizedText,level:"M");try qr.write(to:qrSource,options:.withoutOverwriting)
        try FileManager.default.createDirectory(at:imageFolder,withIntermediateDirectories:false)
        store.select("image");window.setContentSize(NSSize(width:1440,height:850));window.makeKeyAndOrderFront(nil);try await settle(window)
        // Exact same tray navigation token consumed by the production view;
        // fixture-backed synthetic images replace physical region capture.
        let imageDraft=store.draft("image");imageDraft.imageCaptureRequest=store.navigationRevision
        try await wait{imageDraft.imageCaptureRequest==nil};try await settle(window)
        try NativeJSONAcceptance.press("image.choose",in:window);try await settle(window)
        try NativeJSONAcceptance.press("image.prepare",in:window)
        try await wait{NativeJSONAcceptance.acceptanceAnchor("image.feedback",in:window) != nil}
        try await settle(window);try NativeJSONAcceptance.press("image.export",in:window)
        try await wait{(try? FileManager.default.contentsOfDirectory(at:imageFolder,includingPropertiesForKeys:nil).count)==2}
        let results=try FileManager.default.contentsOfDirectory(at:imageFolder,includingPropertiesForKeys:nil).sorted{$0.lastPathComponent<$1.lastPathComponent}
        let saved=try results.map{try Data(contentsOf:$0)}
        for bytes in saved{try require(try LocalMedia.decode(bytes).width>0,"Invalid exported image")}
        window.setContentSize(NSSize(width:1440,height:850));try await settle(window)
        try NativeJSONAcceptance.press("image.ocr",in:window)
        try await wait(maxSeconds:85){NativeJSONAcceptance.allViews(window).compactMap{$0 as? NSTextView}.contains{!$0.isEditable && $0.string.uppercased().contains("MOOTOOL LOCAL")}}
        try require(NativeJSONAcceptance.acceptanceAnchor("image.ocr.result",in:window) != nil,"OCR result control missing")
        print("PASS: actual native selected-image Vision OCR text")
        var reports:[[String:Any]]=[]
        func capture(_ name:String)async throws{
            for code in ["zh-CN","en-US","ja-JP"]{nativeDefaults.set(code,forKey:"general.language")
                for mode in ["light","dark"]{nativeDefaults.set(mode,forKey:"appearance")
                    for width in [1440.0,940.0,760.0]{window.setContentSize(NSSize(width:width,height:720));try await settle(window)
                        let file="media-\(name)-\(code)-\(mode)-\(Int(width)).png"
                        guard let frame=window.contentView?.superview ?? window.contentView,let bitmap=frame.bitmapImageRepForCachingDisplay(in:frame.bounds)else{throw ToolError("Native media render unavailable")}
                        frame.cacheDisplay(in:frame.bounds,to:bitmap)
                        guard let bytes=bitmap.representation(using:.png,properties:[:])else{throw ToolError("Cannot encode capture")}
                        try bytes.write(to:output.appendingPathComponent(file))
                        reports.append(["tool":name,"language":code,"appearance":mode,"width":width,"screenshot":file])
                    }
                }
            }
        }
        try await capture("image")
        window.setContentSize(NSSize(width:1440,height:850));try await settle(window);try NativeJSONAcceptance.press("image.export",in:window);try await settle(window)
        for (url,bytes) in zip(results,saved){try require(try Data(contentsOf:url)==bytes,"Existing image output overwritten")}
        store.selected="qrCode";window.setContentSize(NSSize(width:1440,height:850));try await settle(window)
        NotificationCenter.default.post(name:.nativeMediaTestQR,object:nil);try await settle(window)
        try NativeJSONAcceptance.press("qr.generate",in:window)
        try await wait{NativeJSONAcceptance.acceptanceAnchor("qr.prepared",in:window) != nil}
        try await settle(window);try NativeJSONAcceptance.press("qr.export",in:window)
        try await wait{FileManager.default.fileExists(atPath:qrOutput.path)}
        let savedQR=try Data(contentsOf:qrOutput)
        let recognizedGenerated=try await PDFWorker.recognizeQR(savedQR)
        try require(recognizedGenerated==[generatedText],"Actual generated QR content mismatch")
        try NativeJSONAcceptance.press("qr.recognize",in:window);try await settle(window)
        try await wait{NativeJSONAcceptance.acceptanceAnchor("qr.recognized",in:window) != nil}
        try await settle(window)
        try await capture("qr")
        window.setContentSize(NSSize(width:1440,height:850));try await settle(window);try NativeJSONAcceptance.press("qr.export",in:window);try await settle(window);try require(try Data(contentsOf:qrOutput)==savedQR,"QR output overwritten")
        for (url,bytes) in zip(imageSources,originals){try require(try Data(contentsOf:url)==bytes,"Source changed")}
        try require(try Data(contentsOf:qrSource)==qr,"QR source changed")
        store.selected="mootool";store.saveNow()
        let persisted=String(decoding:try WorkspaceRepository.encode(store.repository.load()),as:UTF8.self)
        for sensitive in [generatedText,recognizedText,"MOOTOOL LOCAL","media-fixture-A.png","media-fixture-QR.png"]{try require(!persisted.contains(sensitive),"Private media persisted")}
        // Isolated old experimental data: retain locally, never auto-open
        // or expose in portable exports. Explicit translation saves remain
        // intentional history, not confused with old auto-recorded content.
        let legacyDir=nativeWorkspaceDirectory.appendingPathComponent("legacy-media-privacy",isDirectory:true)
        let repository=WorkspaceRepository(directory:legacyDir)
        var legacy=WorkspaceSnapshot()
        var oldImage=DraftRecord();oldImage.input="SYNTHETIC-OLD-PRIVATE-IMAGE";oldImage.mode="png"
        var oldTranslation=DraftRecord();oldTranslation.input="SYNTHETIC-OLD-PRIVATE-TRANSLATION";oldTranslation.output="LEGACY"
        var oldCrypto=DraftRecord();oldCrypto.input="SYNTHETIC-OLD-PRIVATE-CRYPTO";oldCrypto.secondary="SYNTHETIC-OLD-KEY";oldCrypto.mode="asymmetric";oldCrypto.output="OLD-SECRET-OUTPUT"
        legacy.drafts["image"]=oldImage;legacy.drafts["translation"]=oldTranslation;legacy.drafts["crypto"]=oldCrypto
        legacy.history=[HistoryRecord(toolID:"image",draft:oldImage),HistoryRecord(toolID:"translation",draft:oldTranslation),HistoryRecord(toolID:"crypto",draft:oldCrypto)]
        legacy.documents=[SavedDocument(toolID:"quickNote",title:"Synthetic safe note",content:"Keep this note")]
        try repository.save(legacy)
        let isolated=AppStore(directory:legacyDir,bootstrap:.workspaceOnly)
        try require(isolated.hasLegacyPrivateDraft("image") && isolated.hasLegacyPrivateDraft("translation"),"Legacy records not detected")
        try require(isolated.draft("image").input.isEmpty && isolated.draft("translation").input.isEmpty && isolated.history.isEmpty,"Legacy private content reopened")
        try require(isolated.draft("crypto").input.isEmpty && isolated.draft("crypto").secondary.isEmpty && isolated.draft("crypto").output.isEmpty,"Legacy crypto secret reopened")
        isolated.draft("crypto").input="SYNTHETIC-NEW-PRIVATE-INPUT";isolated.draft("crypto").secondary="SYNTHETIC-NEW-KEY";isolated.draft("crypto").output="SYNTHETIC-NEW-OUTPUT"
        isolated.record("crypto");isolated.saveNow()
        let persistedCrypto=String(decoding:try WorkspaceRepository.encode(repository.load()),as:UTF8.self)
        try require(!persistedCrypto.contains("SYNTHETIC-NEW-") && persistedCrypto.contains("SYNTHETIC-OLD-KEY"),"Crypto session persisted or legacy original lost")
        let portable=String(decoding:try WorkspaceRepository.encode(isolated.snapshotForBackup()),as:UTF8.self)
        try require(!portable.contains("SYNTHETIC-OLD-PRIVATE") && !portable.contains("SYNTHETIC-OLD-KEY") && !portable.contains("SYNTHETIC-NEW-") && portable.contains("Keep this note"),"Portable privacy or note preservation failed")
        try require(isolated.snapshot().drafts["image"]==oldImage,"Legacy original not retained")
        isolated.draft("translation").input="INTENTIONAL-SYNTHETIC-TRANSLATION"
        isolated.draft("translation").output="Intentional"
        isolated.saveTranslationToHistory()
        isolated.saveNow()
        let reopened=AppStore(directory:legacyDir,bootstrap:.workspaceOnly)
        try require(reopened.history.contains{$0.explicitPrivateSave==true && $0.draft.input=="INTENTIONAL-SYNTHETIC-TRANSLATION"},"Explicit translation save disappeared")
        try require(reopened.forgetLegacyPrivateDraft("image"),"Explicit legacy removal failed")
        let again=AppStore(directory:legacyDir,bootstrap:.workspaceOnly)
        try require(!again.hasLegacyPrivateDraft("image") && again.hasLegacyPrivateDraft("translation") && again.documents.first?.content=="Keep this note","Legacy removal affected unrelated data")
        try require(again.history.contains{$0.explicitPrivateSave==true},"Explicit translation history disappeared after forget")
        try require(again.forgetLegacyPrivateDraft("crypto") && !again.hasLegacyPrivateDraft("crypto"),"Scoped crypto legacy forget failed")
        try require(again.forgetLegacyPrivateDraft("translation") && again.history.contains{$0.explicitPrivateSave==true},"Forget old translation must retain explicitly saved history")
        print("PASS: legacy private media drafts and history are retained but not reopened/exported; explicit forget is scoped; intentional translation save survives")
        print("PASS: tray capture route (synthetic, no screen permission), native image batch and QR prepare/recognize/export/no-clobber, originals unchanged, private data excluded, \(reports.count) actual layouts")
        return reports
    }
}
extension Notification.Name{static let nativeMediaTestQR=Notification.Name("MooToolIsolatedMediaTestQR")}

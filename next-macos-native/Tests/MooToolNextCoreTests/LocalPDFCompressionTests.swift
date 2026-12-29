import XCTest
import Foundation
import PDFKit
import CoreGraphics
import CoreText
@testable import MooToolNextCore

final class LocalPDFCompressionTests: XCTestCase {
    private func fixture(twoPages:Bool=false) throws -> Data {
        let width=1050, height=780
        // Synthetic independent pseudorandom pixels. No private images.
        var pixels=Data(count:width*height*4)
        pixels.withUnsafeMutableBytes { memory in
            let ptr=memory.bindMemory(to:UInt8.self)
            var seed: UInt32 = 12345
            for i in 0..<(width*height) {
                for c in 0..<3 {
                    seed = seed &* 1664525 &+ 1013904223
                    ptr[i*4+c]=UInt8(truncatingIfNeeded:seed >> 24)
                }
                ptr[i*4+3]=255
            }
        }
        let provider=try XCTUnwrap(CGDataProvider(data:pixels as CFData))
        let image=try XCTUnwrap(CGImage(width:width,height:height,bitsPerComponent:8,bitsPerPixel:32,
          bytesPerRow:width*4,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGBitmapInfo(
          rawValue:CGImageAlphaInfo.noneSkipLast.rawValue),provider:provider,decode:nil,
          shouldInterpolate:false,intent:.defaultIntent))
        let data=NSMutableData()
        let consumer=try XCTUnwrap(CGDataConsumer(data:data as CFMutableData))
        var box=CGRect(x:0,y:0,width:612,height:792)
        let info=[kCGPDFContextTitle as String:"Synthetic document",kCGPDFContextAuthor as String:"MooTool test"] as CFDictionary
        let context=try XCTUnwrap(CGContext(consumer:consumer,mediaBox:&box,info))
        context.beginPDFPage(nil)
        let attributed=NSAttributedString(string:"MooTool synthetic selectable text",attributes:[
            NSAttributedString.Key(kCTFontAttributeName as String):CTFontCreateWithName("Helvetica" as CFString,20,nil)
        ])
        let line=CTLineCreateWithAttributedString(attributed)
        context.textPosition=CGPoint(x:35,y:745)
        CTLineDraw(line,context)
        context.draw(image,in:CGRect(x:36,y:170,width:540,height:400))
        context.setStrokeColor(CGColor(gray:0.2,alpha:1));context.stroke(CGRect(x:50,y:100,width:110,height:50))
        context.endPDFPage()
        if twoPages {
            var small=CGRect(x:0,y:0,width:420,height:600)
            let media=Data(bytes:&small,count:MemoryLayout<CGRect>.size)
            context.beginPDFPage([kCGPDFContextMediaBox as String:media] as CFDictionary)
            context.textPosition=CGPoint(x:25,y:550);CTLineDraw(line,context)
            context.setStrokeColor(CGColor(gray:0.2,alpha:1));context.stroke(CGRect(x:50,y:100,width:110,height:50))
            context.endPDFPage()
        }
        context.closePDF()
        return data as Data
    }
    func testLocalPDFSemanticRetentionAndNoClobber() throws {
        let source=try fixture()
        let before=try XCTUnwrap(PDFDocument(data:source))
        let target=source.count/2
        let result=try LocalPDFCompression.compress(source,targetBytes:target)
        let after=try XCTUnwrap(PDFDocument(data:result.data))
        XCTAssertEqual(before.pageCount,after.pageCount)
        XCTAssertEqual(before.page(at:0)?.string,after.page(at:0)?.string)
        XCTAssertTrue(after.page(at:0)?.string?.contains("selectable text") == true)
        XCTAssertEqual(before.page(at:0)?.bounds(for:.mediaBox),after.page(at:0)?.bounds(for:.mediaBox))
        XCTAssertLessThan(result.data.count, target)
        XCTAssertTrue(result.reachedTarget)
        XCTAssertEqual(result.reachedTarget,result.data.count<=target)
        XCTAssertGreaterThan(result.attempted,0)
        print("Synthetic PDF bytes: \(source.count) -> \(result.data.count); target \(target), reached \(result.reachedTarget), attempted \(result.attempted)")
        let directory=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:directory) }
        let input=directory.appendingPathComponent("source.pdf")
        try source.write(to:input)
        XCTAssertEqual(try LocalPDFCompression.readSelected(input),source)
        XCTAssertThrowsError(try LocalPDFCompression.exportNew(result.data,to:input))
        XCTAssertEqual(try Data(contentsOf:input),source)
        let output=directory.appendingPathComponent("new.pdf")
        try LocalPDFCompression.exportNew(result.data,to:output)
        XCTAssertEqual(try Data(contentsOf:output),result.data)
        let symlink=directory.appendingPathComponent("link.pdf")
        try FileManager.default.createSymbolicLink(at:symlink,withDestinationURL:input)
        XCTAssertThrowsError(try LocalPDFCompression.readSelected(symlink))
        XCTAssertThrowsError(try LocalPDFCompression.exportNew(result.data,to:symlink))
    }
    func testAnnotationSafety() throws {
        let original=try fixture()
        let document=try XCTUnwrap(PDFDocument(data:original))
        let page=try XCTUnwrap(document.page(at:0))
        let note=PDFAnnotation(bounds:CGRect(x:50,y:50,width:20,height:20),forType:.text,withProperties:nil)
        note.contents="Synthetic note"
        page.addAnnotation(note)
        let annotated=try XCTUnwrap(document.dataRepresentation())
        let result=try LocalPDFCompression.compress(annotated,targetBytes:annotated.count/2)
        XCTAssertEqual(result.data,annotated)
        XCTAssertFalse(result.reachedTarget)
        XCTAssertEqual(result.attempted,0)
    }
    func testActualIsolatedWorkerAndCancellation() async throws {
        let source=try fixture()
        let result=try await PDFWorker.compress(source,request:.init(profile:.screenJPEG,targetBytes:source.count/2))
        XCTAssertTrue(result.reachedTarget);XCTAssertLessThan(result.data.count,source.count)
        XCTAssertEqual(PDFDocument(data:result.data)?.page(at:0)?.string,PDFDocument(data:source)?.page(at:0)?.string)
        do {
            _ = try await PDFWorker.compress(Data("not a PDF".utf8),request:.init(profile:.screenJPEG))
            XCTFail("Invalid PDF accepted")
        } catch {}
        let task=Task {try await PDFWorker.compress(source,request:.init(profile:.screenJPEG))}
        task.cancel()
        do {_ = try await task.value;XCTFail("Cancelled request returned output")} catch {}
        do {
            _=try await PDFWorker.compress(source,request:.init(profile:.screenJPEG),timeout:0.001)
            XCTFail("Timeout unexpectedly succeeded")
        } catch {}
    }
    func testCustomQualityAndDPIWithMixedPages() async throws {
        let source=try fixture(twoPages:true)
        let fine=LocalPDFCompression.Parameters(quality:95,dpi:300)
        let coarse=LocalPDFCompression.Parameters(quality:35,dpi:72)
        let a=try await PDFWorker.compress(source,request:.init(profile:.screenImages,parameters:fine))
        let b=try await PDFWorker.compress(source,request:.init(profile:.screenImages,parameters:coarse))
        XCTAssertEqual(a.parameters,fine)
        XCTAssertEqual(b.parameters,coarse)
        XCTAssertLessThan(b.data.count,a.data.count)
        XCTAssertLessThan(a.data.count,source.count)
        let before=try XCTUnwrap(PDFDocument(data:source))
        for result in [a,b] {
            let after=try XCTUnwrap(PDFDocument(data:result.data))
            XCTAssertEqual(after.pageCount,2)
            XCTAssertEqual(after.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String,"Synthetic document")
            XCTAssertEqual(after.documentAttributes?[PDFDocumentAttribute.authorAttribute] as? String,"MooTool test")
            for page in 0..<2 {
                XCTAssertEqual(before.page(at:page)?.string,after.page(at:page)?.string)
                XCTAssertEqual(before.page(at:page)?.bounds(for:.mediaBox),after.page(at:page)?.bounds(for:.mediaBox))
            }
            // Render a small local region around the original vector rectangle.
            // This checks actual stroke retention in the saved PDF, not merely its text.
            let cg=try XCTUnwrap(CGPDFDocument(try XCTUnwrap(CGDataProvider(data:result.data as CFData))))
            let page=try XCTUnwrap(cg.page(at:2))
            var pixels=[UInt8](repeating:255,count:180*70)
            let strokeCount=pixels.withUnsafeMutableBytes { buffer -> Int in
                guard let context=CGContext(data:buffer.baseAddress,width:180,height:70,bitsPerComponent:8,bytesPerRow:180,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:CGImageAlphaInfo.none.rawValue) else {return 0}
                context.setFillColor(CGColor(gray:1,alpha:1));context.fill(CGRect(x:0,y:0,width:180,height:70))
                context.translateBy(x:-20,y:-90);context.drawPDFPage(page)
                return buffer.bindMemory(to:UInt8.self).filter{$0<200}.count
            }
            XCTAssertGreaterThan(strokeCount,100)
        }
        print("Custom Quartz targets: \(source.count) -> quality95/DPI300 \(a.data.count), quality35/DPI72 \(b.data.count)")
        XCTAssertThrowsError(try LocalPDFCompression.compress(source,parameters:.init(quality:0,dpi:180)))
        XCTAssertThrowsError(try LocalPDFCompression.compress(source,targetBytes:10,parameters:fine))
    }
    func testActualOrganizationWorkerOrderAndBounds()async throws{
        let first=try fixture(twoPages:true),second=try fixture()
        var source=first;source.append(second)
        let ranges:[LocalPDFCompression.PageSelection]=[.init(bytes:first.count,range:"2-1"),.init(bytes:second.count)]
        let result=try await PDFWorker.organize(source,selections:ranges)
        let output=try XCTUnwrap(PDFDocument(data:result.data))
        XCTAssertEqual(result.pages,3)
        XCTAssertEqual(output.page(at:0)?.bounds(for:.mediaBox).width,420)
        XCTAssertEqual(output.page(at:1)?.bounds(for:.mediaBox).width,612)
        XCTAssertEqual(output.page(at:2)?.bounds(for:.mediaBox).width,612)
        XCTAssertTrue(result.text.contains("selectable text"))
        XCTAssertEqual(result.previewRGBA.count,result.previewWidth*result.previewHeight*4)
        XCTAssertGreaterThan(result.previewRGBA.filter{$0<200}.count,100)
        for range in ["0","3","2,2","1-3"] {
            do{_ = try await PDFWorker.organize(first,selections:[.init(bytes:first.count,range:range)]);XCTFail("Invalid range accepted")}catch{}
        }
        let annotated=try XCTUnwrap(PDFDocument(data:first))
        annotated.page(at:0)?.addAnnotation(PDFAnnotation(bounds:CGRect(x:10,y:10,width:20,height:20),forType:.text,withProperties:nil))
        let complex=try XCTUnwrap(annotated.dataRepresentation())
        do{_ = try await PDFWorker.organize(complex,selections:[.init(bytes:complex.count)]);XCTFail("Interactive document accepted")}catch{}
        let pending=Task{try await PDFWorker.organize(source,selections:ranges)};pending.cancel()
        do{_ = try await pending.value;XCTFail("Cancelled organization succeeded")}catch{}
        do{_ = try await PDFWorker.organize(source,selections:ranges,timeout:0.001);XCTFail("Timed-out organization succeeded")}catch{}
    }
    func testAlreadySmallAndImpossibleTarget() throws {
        let source=try fixture()
        let already=try LocalPDFCompression.compress(source,targetBytes:source.count)
        XCTAssertEqual(already.data,source);XCTAssertEqual(already.attempted,0)
        XCTAssertTrue(already.reachedTarget)
        let impossible=try LocalPDFCompression.compress(source,targetBytes:1)
        XCTAssertFalse(impossible.reachedTarget)
        XCTAssertLessThanOrEqual(impossible.data.count,source.count)
        XCTAssertEqual(impossible.attempted,4)
        XCTAssertThrowsError(try LocalPDFCompression.compress(Data("not a PDF".utf8)))
        XCTAssertThrowsError(try LocalPDFCompression.compress(source,targetBytes:0))
    }
}

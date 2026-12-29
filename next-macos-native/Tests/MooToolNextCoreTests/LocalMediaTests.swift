import XCTest
import CoreGraphics
import ImageIO
import CoreText
@testable import MooToolNextCore
final class LocalMediaTests:XCTestCase{
    func testIsolatedActualOCRAndLimits()async throws{
        let ctx=try XCTUnwrap(CGContext(data:nil,width:1000,height:300,bitsPerComponent:8,bytesPerRow:4000,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue))
        ctx.setFillColor(CGColor(gray:1,alpha:1));ctx.fill(CGRect(x:0,y:0,width:1000,height:300))
        let attrs:[NSAttributedString.Key:Any]=[NSAttributedString.Key(kCTFontAttributeName as String):CTFontCreateWithName("Helvetica-Bold" as CFString,88,nil),NSAttributedString.Key(kCTForegroundColorAttributeName as String):CGColor(gray:0,alpha:1)]
        ctx.textPosition=CGPoint(x:50,y:110)
        CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string:"MOOTOOL LOCAL",attributes:attrs)),ctx)
        let image=try XCTUnwrap(ctx.makeImage()),bytes=NSMutableData()
        let output=try XCTUnwrap(CGImageDestinationCreateWithData(bytes as CFMutableData,"public.png" as CFString,1,nil))
        CGImageDestinationAddImage(output,image,nil);XCTAssertTrue(CGImageDestinationFinalize(output))
        let source=bytes as Data
        let recognized=try await PDFWorker.recognizeText(source,language:.english)
        XCTAssertTrue(recognized.uppercased().contains("MOOTOOL"),"Actual OCR result: \(recognized)")
        XCTAssertTrue(recognized.uppercased().contains("LOCAL"))
        XCTAssertThrowsError(try LocalMedia.recognizeText(Data("invalid".utf8),language:.english))
        do{_=try await PDFWorker.recognizeText(source,language:.english,timeout:0.001);XCTFail("Timed out OCR succeeded")}catch{}
        let pending=Task{try await PDFWorker.recognizeText(source,language:.english)}
        pending.cancel()
        do{_=try await pending.value;XCTFail("Cancelled OCR succeeded")}catch is CancellationError{}
        let blank=NSMutableData();ctx.setFillColor(CGColor(gray:1,alpha:1));ctx.fill(CGRect(x:0,y:0,width:1000,height:300))
        let destination=try XCTUnwrap(CGImageDestinationCreateWithData(blank as CFMutableData,"public.png" as CFString,1,nil))
        CGImageDestinationAddImage(destination,try XCTUnwrap(ctx.makeImage()),nil);XCTAssertTrue(CGImageDestinationFinalize(destination))
        let empty=try await PDFWorker.recognizeText(blank as Data,language:.english)
        XCTAssertTrue(empty.isEmpty)
    }
    func testFourLanguageSyntheticOCR()async throws{
        // English and blank output are covered separately; these are actual
        // on-device CJK model calls, not merely locale-selection assertions.
        let fixtures:[(LocalMedia.OCRLanguage,String,String)]=[
            (.simplifiedChinese,"本地文字识别","PingFang SC"),
            (.traditionalChinese,"本機文字辨識","PingFang TC"),
            (.japanese,"文字認識","Hiragino Sans")]
        for (language,value,font) in fixtures{
            let ctx=try XCTUnwrap(CGContext(data:nil,width:1200,height:400,bitsPerComponent:8,bytesPerRow:4800,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue))
            ctx.setFillColor(CGColor(gray:1,alpha:1));ctx.fill(CGRect(x:0,y:0,width:1200,height:400))
            let attrs:[NSAttributedString.Key:Any]=[NSAttributedString.Key(kCTFontAttributeName as String):CTFontCreateWithName(font as CFString,64,nil),NSAttributedString.Key(kCTForegroundColorAttributeName as String):CGColor(gray:0,alpha:1)]
            ctx.textPosition=CGPoint(x:55,y:200);CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string:value,attributes:attrs)),ctx)
            let bytes=NSMutableData(),dest=try XCTUnwrap(CGImageDestinationCreateWithData(bytes as CFMutableData,"public.png" as CFString,1,nil))
            CGImageDestinationAddImage(dest,try XCTUnwrap(ctx.makeImage()),nil);XCTAssertTrue(CGImageDestinationFinalize(dest))
            let result=try await PDFWorker.recognizeText(bytes as Data,language:language)
            XCTAssertTrue(result.replacingOccurrences(of:" ",with:"").contains(value),"Synthetic \(language.rawValue) recognition: \(result)")
        }
    }
    func testActualQRLocalRecognitionAndProtectedExport()throws{
        let root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false)
        defer{try? FileManager.default.removeItem(at:root)}
        for value in ["MooTool synthetic QR","中文・日本語","https://example.invalid/local"]{
            let data=try LocalMedia.generateQR(value,level:"M")
            XCTAssertEqual(try LocalMedia.recognizeQR(data),[value])
        }
        let source=try LocalMedia.generateQR("synthetic local image",level:"M")
        let path=root.appendingPathComponent("original.png")
        try LocalMedia.exportNew(source,to:path)
        XCTAssertEqual(try LocalMedia.readSelected(path),source)
        XCTAssertThrowsError(try LocalMedia.exportNew(source,to:path))
        let converted=try LocalMedia.transform(source,format:.jpeg,maxDimension:128,quality:80,whiteMatte:true,watermark:"MooTool")
        XCTAssertLessThanOrEqual(converted.width,128);XCTAssertEqual(converted.format,.jpeg)
        XCTAssertEqual(try LocalMedia.decode(converted.data).width,converted.width)
        XCTAssertThrowsError(try LocalMedia.transform(source,format:.png,maxDimension:0,quality:80,whiteMatte:false))
        XCTAssertThrowsError(try LocalMedia.decode(Data("invalid".utf8)))
        let link=root.appendingPathComponent("link.png");try FileManager.default.createSymbolicLink(at:link,withDestinationURL:path)
        XCTAssertThrowsError(try LocalMedia.readSelected(link))
        XCTAssertEqual(try Data(contentsOf:path),source)
    }
    func testIsolatedMediaWorker()async throws{
        let source=try LocalMedia.generateQR("synthetic local worker 中文",level:"M")
        let values=try await PDFWorker.recognizeQR(source)
        XCTAssertEqual(values,["synthetic local worker 中文"])
        let request=PDFWorker.MediaRequest(format:.jpeg,maxDimension:128,quality:80,whiteMatte:true,watermark:"MooTool")
        let result=try await PDFWorker.transformMedia(source,request:request)
        XCTAssertEqual(result.originalBytes,source.count)
        XCTAssertEqual(result.previewRGBA.count,result.previewWidth*result.previewHeight*4)
        XCTAssertLessThanOrEqual(result.width,128)
        XCTAssertEqual(try LocalMedia.decode(result.data).width,result.width)
        do{_ = try await PDFWorker.recognizeQR(Data("invalid".utf8));XCTFail("Invalid source accepted")}catch{}
        do{_ = try await PDFWorker.transformMedia(source,request:request,timeout:0.001);XCTFail("Timed out worker succeeded")}catch{}
        let pending=Task{try await PDFWorker.recognizeQR(source)}
        pending.cancel()
        do{_ = try await pending.value;XCTFail("Canceled worker succeeded")}catch{}
    }
    func testAlphaIsExplicitAndOrientationApplied()async throws{
        let ctx=try XCTUnwrap(CGContext(data:nil,width:64,height:32,bitsPerComponent:8,bytesPerRow:64*4,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue))
        ctx.setFillColor(CGColor(red:0.8,green:0.2,blue:0.1,alpha:0.4));ctx.fill(CGRect(x:0,y:0,width:64,height:32))
        let img=try XCTUnwrap(ctx.makeImage()),data=NSMutableData()
        let output=try XCTUnwrap(CGImageDestinationCreateWithData(data as CFMutableData,"public.png" as CFString,1,nil))
        CGImageDestinationAddImage(output,img,nil);XCTAssertTrue(CGImageDestinationFinalize(output))
        let source=data as Data
        do{_ = try await PDFWorker.transformMedia(source,request:.init(format:.jpeg,maxDimension:64,quality:85,whiteMatte:false));XCTFail("Alpha discarded without consent")}catch{}
        let result=try await PDFWorker.transformMedia(source,request:.init(format:.jpeg,maxDimension:64,quality:85,whiteMatte:true))
        XCTAssertEqual(result.width,64);XCTAssertEqual(result.height,32)
        let preview=Array(result.previewRGBA.prefix(4));XCTAssertEqual(preview[3],255)
        let jpg=NSMutableData(),dest=try XCTUnwrap(CGImageDestinationCreateWithData(jpg as CFMutableData,"public.jpeg" as CFString,1,nil))
        CGImageDestinationAddImage(dest,img,[kCGImagePropertyOrientation:6] as CFDictionary);XCTAssertTrue(CGImageDestinationFinalize(dest))
        let rotated=try await PDFWorker.transformMedia(jpg as Data,request:.init(format:.png,maxDimension:64,quality:85,whiteMatte:true))
        XCTAssertEqual(rotated.width,32);XCTAssertEqual(rotated.height,64)
    }
    func testAnimatedContainerAndOversizePreflight()throws{
        let apng=try XCTUnwrap(Data(base64Encoded:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACGFjVEwAAAABAAAAAQAAAAAAAAAAAAEACgAAWn8w0AAAAA1JREFUeJxj+M/A8B8ABQAB/4mZPR0AAAAaZmNUTAAAAAAAAAABAAAAAQAAAAAAAAAAAAEACgAAwQzaBAAAABFmZEFUAAAAAnicY2D4z/AfAAQBAf9i5+mcAAAAAElFTkSuQmCC"))
        XCTAssertThrowsError(try LocalMedia.decode(apng)){XCTAssertTrue($0.localizedDescription.contains("Animated PNG"))}
        let webp=Data([82,73,70,70,22,0,0,0,87,69,66,80,86,80,56,88,10,0,0,0,2,0,0,0,0,0,0,0,0,0])
        XCTAssertThrowsError(try LocalMedia.decode(webp)){XCTAssertTrue($0.localizedDescription.contains("Animated WebP"))}
        var png=try LocalMedia.generateQR("synthetic dimension",level:"M")
        png.replaceSubrange(16..<20,with:[0,0,32,1])
        XCTAssertThrowsError(try LocalMedia.decode(png)){XCTAssertTrue($0.localizedDescription.contains("dimensions"))}
    }
}

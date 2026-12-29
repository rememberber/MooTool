import Foundation
import ImageIO
import CoreGraphics
import CoreImage
import CoreImage.CIFilterBuiltins
import CoreText
import Vision
import UniformTypeIdentifiers
import Darwin

/// Explicit local image bytes. No file URL is passed to an image decoder or Vision.
public enum LocalMedia {
    public static let maxInput=32*1024*1024
    public static let maxOutput=64*1024*1024
    public static let maxSide=8192
    public static let maxPixels=24_000_000
    public enum Format:String,CaseIterable,Sendable,Codable {case png,jpeg,tiff
        public var extensionName:String{self == .jpeg ? "jpg":rawValue}
        var type:UTType{switch self{case .png:return .png;case .jpeg:return .jpeg;case .tiff:return .tiff}}
    }
    public struct Result:Sendable {
        public let data:Data,originalBytes:Int,width:Int,height:Int,format:Format
        public let previewWidth:Int,previewHeight:Int,previewRGBA:Data
    }
    public static func readSelected(_ url:URL)throws->Data {
        guard url.isFileURL else{throw ToolError("Choose a local image.")}
        let fd=open(url.path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
        guard fd>=0 else{throw ToolError("Cannot open a regular local image.")}
        let input=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? input.close()}
        var before=stat(),after=stat()
        guard fstat(fd,&before)==0,before.st_mode&S_IFMT==S_IFREG,
              before.st_size>0,before.st_size<=maxInput else{throw ToolError("Choose a regular image up to 32 MiB.")}
        var data=Data()
        while data.count<=Int(before.st_size){
            try Task.checkCancellation()
            let remaining=Int(before.st_size)+1-data.count
            guard remaining>0 else{break}
            let chunk=try input.read(upToCount:min(65536,remaining)) ?? Data()
            if chunk.isEmpty{break};data.append(chunk)
        }
        guard data.count==Int(before.st_size),fstat(fd,&after)==0,before.st_dev==after.st_dev,before.st_ino==after.st_ino,
              before.st_size==after.st_size,before.st_mtimespec.tv_sec==after.st_mtimespec.tv_sec,before.st_mtimespec.tv_nsec==after.st_mtimespec.tv_nsec
        else{throw ToolError("Image changed while reading.")}
        return data
    }
    private static func rejectAnimated(_ data:Data)throws{
        // ImageIO may report only a first image for some animated containers.
        // Check container chunks before creating the decoder.
        if data.starts(with:[137,80,78,71,13,10,26,10]){
            var offset=8,count=0
            while offset+12<=data.count{
                count+=1;guard count<=4096 else{throw ToolError("Too many PNG chunks.")}
                let length=data[offset..<offset+4].reduce(0){($0<<8)|Int($1)}
                guard length<=data.count-offset-12 else{throw ToolError("Truncated PNG.")}
                let kind=String(decoding:data[offset+4..<offset+8],as:UTF8.self)
                if ["acTL","fcTL","fdAT"].contains(kind){throw ToolError("Animated PNG unsupported.")}
                if kind=="IHDR" && length==13{
                    let w=data[offset+8..<offset+12].reduce(0){($0<<8)|Int($1)}
                    let h=data[offset+12..<offset+16].reduce(0){($0<<8)|Int($1)}
                    guard (1...maxSide).contains(w),(1...maxSide).contains(h),w*h<=maxPixels else{throw ToolError("Image dimensions exceed limit.")}
                }
                offset+=12+length
                if kind=="IEND"{return}
            }
            throw ToolError("Incomplete PNG.")
        }
        if data.count>=12,data.starts(with:[82,73,70,70]),data[8..<12].elementsEqual([87,69,66,80]){
            var offset=12,count=0
            while offset+8<=data.count{
                count+=1;guard count<=4096 else{throw ToolError("Too many WebP chunks.")}
                let length=(0..<4).reduce(0){$0 | Int(data[offset+4+$1])<<($1*8)}
                guard length<=data.count-offset-8 else{throw ToolError("Truncated WebP.")}
                let kind=String(decoding:data[offset..<offset+4],as:UTF8.self)
                if ["ANIM","ANMF"].contains(kind)||(kind=="VP8X"&&length>0&&data[offset+8]&2 != 0){throw ToolError("Animated WebP unsupported.")}
                offset+=8+length+(length&1)
            }
            guard offset==data.count else{throw ToolError("Incomplete WebP.")}
        }
    }
    public static func decode(_ data:Data,maxDimension:Int=maxSide)throws->CGImage{
        try Task.checkCancellation()
        guard !data.isEmpty,data.count<=maxInput else{throw ToolError("Image exceeds input limit.")}
        try rejectAnimated(data)
        guard (1...maxSide).contains(maxDimension),
              let source=CGImageSourceCreateWithData(data as CFData,[kCGImageSourceShouldCache:false] as CFDictionary),
              CGImageSourceGetCount(source)==1,
              let format=CGImageSourceGetType(source) as String?,
              ["public.png","public.jpeg","public.tiff","com.microsoft.bmp","org.webmproject.webp"].contains(format),
              let props=CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any],
              let w=props[kCGImagePropertyPixelWidth] as? Int,let h=props[kCGImagePropertyPixelHeight] as? Int,
              (1...maxSide).contains(w),(1...maxSide).contains(h),w*h<=maxPixels
        else{throw ToolError("Unsupported, animated or oversized image (32 MiB, 8192 px, 24 MP).")}
        // ImageIO's thumbnail path applies EXIF orientation before returning the
        // decoded raster. Dimensions are explicitly checked before decoding.
        let config:[CFString:Any]=[kCGImageSourceCreateThumbnailFromImageAlways:true,
            kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceShouldCacheImmediately:true,
            kCGImageSourceThumbnailMaxPixelSize:min(maxDimension,max(w,h))]
        guard let image=CGImageSourceCreateThumbnailAtIndex(source,0,config as CFDictionary),
              image.width>0,image.height>0,image.width<=maxSide,image.height<=maxSide,image.width*image.height<=maxPixels
        else{throw ToolError("Image decode failed.")}
        try Task.checkCancellation();return image
    }
    private static func encode(_ image:CGImage,format:Format,quality:Int=90)throws->Data{
        let data=NSMutableData()
        guard let output=CGImageDestinationCreateWithData(data as CFMutableData,format.type.identifier as CFString,1,nil) else{throw ToolError("Image encoder unavailable.")}
        let options:[CFString:Any] = format == .jpeg ? [kCGImageDestinationLossyCompressionQuality:Double(quality)/100] : [:]
        CGImageDestinationAddImage(output,image,options as CFDictionary)
        guard CGImageDestinationFinalize(output),data.length>0,data.length<=maxOutput else{throw ToolError("Image encoding exceeds output limit.")}
        return data as Data
    }
    public static func transform(_ source:Data,format:Format,maxDimension:Int,quality:Int,
                                 whiteMatte:Bool,watermark:String="")throws->Result{
        guard (1...100).contains(quality),watermark.utf8.count<=256,(1...maxSide).contains(maxDimension)else{throw ToolError("Invalid image settings.")}
        let image=try decode(source,maxDimension:maxDimension)
        let alpha=[CGImageAlphaInfo.first,.last,.premultipliedFirst,.premultipliedLast,.alphaOnly].contains(image.alphaInfo)
        if format == .jpeg && alpha && !whiteMatte{throw ToolError("JPEG does not support alpha; explicitly choose a white background.")}
        let width=image.width,height=image.height
        guard let context=CGContext(data:nil,width:width,height:height,bitsPerComponent:8,bytesPerRow:0,
                                    space:CGColorSpace(name:CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
                                    bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)else{throw ToolError("Cannot create bounded image canvas.")}
        if format == .jpeg{context.setFillColor(CGColor(gray:1,alpha:1));context.fill(CGRect(x:0,y:0,width:width,height:height))}
        context.interpolationQuality = .high
        context.draw(image,in:CGRect(x:0,y:0,width:width,height:height))
        if !watermark.isEmpty{
            let size=max(12,min(100,CGFloat(width)/30))
            let attrs:[NSAttributedString.Key:Any]=[
                NSAttributedString.Key(kCTFontAttributeName as String):CTFontCreateWithName("Helvetica-Bold" as CFString,size,nil),
                NSAttributedString.Key(kCTForegroundColorAttributeName as String):CGColor(gray:1,alpha:0.85)]
            let line=CTLineCreateWithAttributedString(NSAttributedString(string:watermark,attributes:attrs))
            context.setShadow(offset:CGSize(width:1,height:1),blur:2,color:CGColor(gray:0,alpha:0.6))
            context.textPosition=CGPoint(x:CGFloat(width)*0.035,y:CGFloat(height)*0.04+size)
            CTLineDraw(line,context)
        }
        try Task.checkCancellation()
        guard let result=context.makeImage()else{throw ToolError("Image rendering failed.")}
        let data=try encode(result,format:format,quality:quality)
        try Task.checkCancellation()
        let ratio=min(1,320.0/Double(max(width,height)))
        let pw=max(1,Int(Double(width)*ratio)),ph=max(1,Int(Double(height)*ratio))
        guard let preview=CGContext(data:nil,width:pw,height:ph,bitsPerComponent:8,bytesPerRow:pw*4,
            space:CGColorSpace(name:CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
            bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue|CGBitmapInfo.byteOrder32Big.rawValue),
            let raw=preview.data else{throw ToolError("Cannot render image preview.")}
        preview.interpolationQuality = .high
        preview.draw(result,in:CGRect(x:0,y:0,width:pw,height:ph))
        return Result(data:data,originalBytes:source.count,width:width,height:height,format:format,
            previewWidth:pw,previewHeight:ph,previewRGBA:Data(bytes:raw,count:pw*ph*4))
    }
    public static func generateQR(_ content:String,level:String)throws->Data{
        let bytes=Data(content.utf8)
        guard !bytes.isEmpty,bytes.count<=2953,["L","M","Q","H"].contains(level)else{throw ToolError("Invalid QR content or correction level.")}
        let filter=CIFilter.qrCodeGenerator();filter.message=bytes;filter.correctionLevel=level
        guard let output=filter.outputImage else{throw ToolError("QR exceeds capacity.")}
        let scaled=output.transformed(by:CGAffineTransform(scaleX:8,y:8))
        guard scaled.extent.width<=1600,let qr=CIContext().createCGImage(scaled,from:scaled.extent)else{throw ToolError("QR generation failed.")}
        let size=qr.width+64
        guard let context=CGContext(data:nil,width:size,height:size,bitsPerComponent:8,bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)else{throw ToolError("Cannot create QR image.")}
        context.setFillColor(CGColor(gray:1,alpha:1));context.fill(CGRect(x:0,y:0,width:size,height:size));context.interpolationQuality = .none
        context.draw(qr,in:CGRect(x:32,y:32,width:qr.width,height:qr.height))
        guard let rendered=context.makeImage()else{throw ToolError("QR rendering failed.")}
        return try encode(rendered,format:.png)
    }
    public static func recognizeQR(_ data:Data)throws->[String]{
        let image=try decode(data,maxDimension:2048)
        let request=VNDetectBarcodesRequest();request.symbologies=[.qr]
        request.usesCPUOnly=true
        try VNImageRequestHandler(cgImage:image,options:[:]).perform([request])
        try Task.checkCancellation()
        let texts=(request.results ?? []).prefix(16).compactMap(\.payloadStringValue)
        guard !texts.isEmpty,texts.allSatisfy({$0.utf8.count<=4096}) else{throw ToolError("No supported QR code found or payload exceeds bounds.")}
        return Array(texts)
    }
    public enum OCRLanguage:String,CaseIterable,Codable,Sendable {
        case english="en-US", simplifiedChinese="zh-Hans", traditionalChinese="zh-Hant", japanese="ja-JP"
    }
    public static let maxOCRTextBytes=256*1024
    /// The platform's on-device Vision model receives only explicitly selected,
    /// bounded image bytes inside the isolated worker. No network or file path.
    public static func recognizeText(_ data:Data,language:OCRLanguage)throws->String{
        let image=try decode(data,maxDimension:4096)
        let request=VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesCPUOnly=true
        request.usesLanguageCorrection=false
        // The enum is the strict allowlist; Vision rejects unavailable languages.
        request.recognitionLanguages=[language.rawValue]
        try VNImageRequestHandler(cgImage:image,options:[:]).perform([request])
        try Task.checkCancellation()
        var lines:[String]=[],bytes=0
        for observation in request.results ?? []{
            try Task.checkCancellation()
            guard let line=observation.topCandidates(1).first?.string,!line.isEmpty else{continue}
            guard lines.count<4096,line.utf8.count<=maxOCRTextBytes-bytes-(lines.isEmpty ? 0:1) else{throw ToolError("Recognized text exceeds 256 KiB or 4096 observations.")}
            bytes+=line.utf8.count+(lines.isEmpty ? 0:1);lines.append(line)
        }
        return lines.joined(separator:"\n")
    }
    public static func exportNew(_ bytes:Data,to url:URL)throws{
        guard bytes.count<=maxOutput else{throw ToolError("Output exceeds 64 MiB.")}
        try LocalPDFCompression.exportNew(bytes,to:url)
    }
}

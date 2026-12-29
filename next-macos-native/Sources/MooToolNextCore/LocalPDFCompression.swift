import Foundation
import PDFKit
import CoreGraphics
import Quartz
import Darwin

/// Native local PDF optimization. The optional Quartz pass redraws only
/// conservatively classified plain pages into a vector PDF context, never a
/// page-sized bitmap. Complex/unknown documents remain unchanged.
public enum LocalPDFCompression {
    public static let maxSourceBytes = 128 * 1024 * 1024
    public static let maxPages = 500

    public enum Profile: String, CaseIterable, Codable, Sendable {
        case repackage, jpegImages, screenImages, screenJPEG
        var options: [PDFDocumentWriteOption: Any] {
            var result: [PDFDocumentWriteOption: Any] = [
                .burnInAnnotationsOption: false,
                .saveTextFromOCROption: false
            ]
            if self == .jpegImages || self == .screenJPEG { result[.saveImagesAsJPEGOption] = true }
            if self == .screenImages || self == .screenJPEG { result[.optimizeImagesForScreenOption] = true }
            return result
        }
    }

    /// Quartz redraw is only eligible for plain, upright, uncropped pages.
    /// Do not flatten interactive documents or discard unknown catalog/page
    /// tree extensions. All recognized complex structures retain original bytes.
    private static func plainPDF(_ data: Data, document: PDFDocument) -> CGPDFDocument? {
        guard let provider=CGDataProvider(data:data as CFData),
              let pdf=CGPDFDocument(provider), let catalog=pdf.catalog,
              pdf.numberOfPages==document.pageCount, document.outlineRoot==nil else { return nil }
        func hasOnly(_ dict: CGPDFDictionaryRef, _ allowed: Set<String>) -> Bool {
            var valid=true
            CGPDFDictionaryApplyBlock(dict, { key,_,_ in
                valid=allowed.contains(String(cString:key)); return valid
            },nil)
            return valid
        }
        func named(_ dict:CGPDFDictionaryRef,_ key:String)->String? {
            var value:UnsafePointer<CChar>?=nil
            guard CGPDFDictionaryGetName(dict,key,&value),let value else{return nil}
            return String(cString:value)
        }
        func safeResources(_ parent:CGPDFDictionaryRef)->Bool {
            var resource:CGPDFDictionaryRef?=nil
            guard CGPDFDictionaryGetDictionary(parent,"Resources",&resource),let resource else{return true}
            guard hasOnly(resource,["XObject","Font","ColorSpace","ProcSet"]) else{return false}
            var colors:CGPDFDictionaryRef?=nil
            if CGPDFDictionaryGetDictionary(resource,"ColorSpace",&colors),let colors {
                var defaults=false
                CGPDFDictionaryApplyBlock(colors,{key,_,_ in
                    if ["DefaultRGB","DefaultGray","DefaultCMYK"].contains(String(cString:key)){defaults=true;return false}
                    return true
                },nil)
                if defaults{return false}
            }
            var images:CGPDFDictionaryRef?=nil
            if CGPDFDictionaryGetDictionary(resource,"XObject",&images),let images {
                var valid=true
                CGPDFDictionaryApplyBlock(images,{_,object,_ in
                    var stream:CGPDFStreamRef?=nil
                    guard CGPDFObjectGetValue(object,.stream,&stream),let stream,
                          let dictionary=CGPDFStreamGetDictionary(stream),
                          named(dictionary,"Subtype")=="Image",
                          hasOnly(dictionary,["Type","Subtype","Width","Height","ColorSpace","BitsPerComponent","Filter","DecodeParms","Length","Interpolate","Name","Intent"]) else {valid=false;return false}
                    var width:CGPDFInteger=0,height:CGPDFInteger=0,bits:CGPDFInteger=0
                    guard CGPDFDictionaryGetInteger(dictionary,"Width",&width),
                          CGPDFDictionaryGetInteger(dictionary,"Height",&height),
                          CGPDFDictionaryGetInteger(dictionary,"BitsPerComponent",&bits),
                          (1...8192).contains(width),(1...8192).contains(height),width*height<=24_000_000,bits==8
                    else{valid=false;return false}
                    return true
                },nil)
                if !valid{return false}
            }
            var fonts:CGPDFDictionaryRef?=nil
            if CGPDFDictionaryGetDictionary(resource,"Font",&fonts),let fonts {
                var valid=true
                CGPDFDictionaryApplyBlock(fonts,{_,object,_ in
                    var font:CGPDFDictionaryRef?=nil
                    guard CGPDFObjectGetValue(object,.dictionary,&font),let font,named(font,"Subtype") != "Type3"
                    else{valid=false;return false}
                    return true
                },nil)
                if !valid{return false}
            }
            return true
        }
        guard hasOnly(catalog,["Type","Pages","Version"]) else { return nil }
        for index in 1...pdf.numberOfPages {
            guard let page=pdf.page(at:index), let dictionary=page.dictionary,
                  let native=document.page(at:index-1), native.annotations.isEmpty,
                  page.rotationAngle==0, native.rotation==0,
                  hasOnly(dictionary,["Type","Parent","MediaBox","CropBox","BleedBox","TrimBox","ArtBox","Resources","Contents","Rotate"]),
                  safeResources(dictionary),
                  page.getBoxRect(.mediaBox).width.isFinite,page.getBoxRect(.mediaBox).height.isFinite,
                  (1...14400).contains(page.getBoxRect(.mediaBox).width),(1...14400).contains(page.getBoxRect(.mediaBox).height),
                  page.getBoxRect(.mediaBox).origin == .zero,
                  [.cropBox,.bleedBox,.trimBox,.artBox].allSatisfy({ page.getBoxRect($0)==page.getBoxRect(.mediaBox) })
            else { return nil }
            var parent: CGPDFDictionaryRef?=nil
            var current=dictionary, depth=0
            while CGPDFDictionaryGetDictionary(current,"Parent",&parent) {
                guard let next=parent, depth<32,
                      hasOnly(next,["Type","Parent","Kids","Count","MediaBox","CropBox","Resources","Rotate"]),
                      safeResources(next) else { return nil }
                depth+=1;current=next;parent=nil
            }
        }
        return pdf
    }

    private static func quartzCandidate(_ pdf: CGPDFDocument, document: PDFDocument,
                                        quality: Double, dpi: Int) throws -> Data? {
        // Independent in-memory filter, in the same format as the public
        // system Quartz filter; never edits a user or system filter.
        let properties: [String:Any] = [
            "Name":"MooTool local image compression","FilterType":1,
            "Domains":["Applications":true,"Printing":true],
            "FilterData":["ColorSettings":["ImageSettings":[
                "Compression Quality":quality, "ImageCompression":"ImageJPEGCompress",
                "ImageScaleSettings":["ImageResolution":dpi,"ImageScaleInterpolate":true,
                                      "ImageSizeMax":8192,"ImageSizeMin":0]
            ]]]
        ]
        guard let filter=QuartzFilter(properties:properties),
              let first=pdf.page(at:1) else { return nil }
        var box=first.getBoxRect(.mediaBox)
        // Preserve standard descriptive metadata; creation/producer necessarily
        // reflect the new file. Custom catalog-level metadata is ineligible.
        let attrs=document.documentAttributes ?? [:]
        var info: [String:Any]=[:]
        for (source,target) in [(PDFDocumentAttribute.titleAttribute,kCGPDFContextTitle),
                                (.authorAttribute,kCGPDFContextAuthor),(.subjectAttribute,kCGPDFContextSubject),
                                (.creatorAttribute,kCGPDFContextCreator),(.keywordsAttribute,kCGPDFContextKeywords)] {
            if let value=attrs[source] { info[target as String]=value }
        }
        let data=NSMutableData()
        guard let consumer=CGDataConsumer(data:data as CFMutableData),
              let context=CGContext(consumer:consumer,mediaBox:&box,info as CFDictionary),
              filter.apply(to:context) else { return nil }
        for index in 1...pdf.numberOfPages {
            try Task.checkCancellation()
            guard let page=pdf.page(at:index) else { return nil }
            var bounds=page.getBoxRect(.mediaBox)
            guard bounds.width.isFinite,bounds.height.isFinite,
                  bounds.width>0,bounds.height>0,bounds.width<=14400,bounds.height<=14400 else {return nil}
            let media=Data(bytes:&bounds,count:MemoryLayout<CGRect>.size)
            context.beginPDFPage([kCGPDFContextMediaBox as String:media] as CFDictionary)
            context.drawPDFPage(page)
            context.endPDFPage()
            if data.length>maxSourceBytes { return nil }
        }
        context.closePDF()
        guard data.length>0,data.length<=maxSourceBytes else {return nil}
        return data as Data
    }

    public struct Parameters: Codable, Sendable, Equatable {
        public let quality: Int
        public let dpi: Int
        public init(quality:Int,dpi:Int){self.quality=quality;self.dpi=dpi}
        public var isValid:Bool{(1...100).contains(quality) && (72...600).contains(dpi)}
    }
    public struct Result: Sendable {
        public let data: Data
        public let originalBytes: Int
        public let profile: Profile?
        public let targetBytes: Int?
        public let attempted: Int
        public let parameters: Parameters?
        public init(data:Data,originalBytes:Int,profile:Profile?,targetBytes:Int?,attempted:Int,parameters:Parameters?=nil){
            self.data=data;self.originalBytes=originalBytes;self.profile=profile;self.targetBytes=targetBytes;self.attempted=attempted;self.parameters=parameters
        }
        public var reachedTarget: Bool {
            guard let targetBytes else { return data.count < originalBytes }
            return data.count <= targetBytes
        }
        public var reduced: Bool { data.count < originalBytes }
    }

    /// Read the explicitly selected local file as frozen bounded bytes. Never
    /// follow a symlink/FIFO, or parse a document while it is changing.
    public static func readSelected(_ url: URL) throws -> Data {
        guard url.isFileURL else { throw ToolError("Select a local PDF file.") }
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw ToolError("Could not open regular PDF.") }
        let input = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? input.close() }
        var before = stat(), after = stat()
        guard fstat(fd, &before) == 0, before.st_mode & S_IFMT == S_IFREG,
              before.st_size > 0, before.st_size <= maxSourceBytes else {
            throw ToolError("PDF must be a regular file no larger than 128 MiB.")
        }
        var bytes = Data()
        while bytes.count <= Int(before.st_size) {
            try Task.checkCancellation()
            let remaining = Int(before.st_size) + 1 - bytes.count
            guard remaining > 0 else { break }
            let chunk = try input.read(upToCount: min(remaining, 64 * 1024)) ?? Data()
            if chunk.isEmpty { break }
            bytes.append(chunk)
        }
        guard bytes.count == Int(before.st_size), fstat(fd,&after) == 0,
              before.st_dev == after.st_dev, before.st_ino == after.st_ino,
              before.st_size == after.st_size,
              before.st_mtimespec.tv_sec == after.st_mtimespec.tv_sec,
              before.st_mtimespec.tv_nsec == after.st_mtimespec.tv_nsec else {
            throw ToolError("PDF changed while reading.")
        }
        return bytes
    }

    public static func checkedDocument(_ data: Data) throws -> PDFDocument {
        guard !data.isEmpty, data.count <= maxSourceBytes, let document = PDFDocument(data: data),
              !document.isEncrypted, !document.isLocked,
              document.allowsCopying, document.allowsDocumentChanges,
              (1...maxPages).contains(document.pageCount) else {
            throw ToolError("PDF is invalid, restricted, encrypted or exceeds 500 pages.")
        }
        // Refuse recognizable signed documents. Native re-encoding invalidates
        // signatures; an indirect/opaque signature may not be detectable.
        guard data.range(of: Data("/ByteRange".utf8)) == nil,
              data.range(of: Data("/Type/Sig".utf8)) == nil,
              data.range(of: Data("/Type /Sig".utf8)) == nil else {
            throw ToolError("Digitally signed PDF is not eligible for compression.")
        }
        return document
    }

    private struct PageRecord: Equatable {
        let media: CGRect
        let crop: CGRect
        let otherBoxes: [CGRect]
        let rotation: Int
        let text: String
        let annotations: [String]
    }
    private struct OutlineRecord: Equatable {
        let depth: Int
        let label: String
        let index: Int?
    }
    private struct Structure: Equatable {
        let pages: [PageRecord]
        let outline: [OutlineRecord]
    }
    private static func structure(_ document: PDFDocument) throws -> Structure {
        var pages: [PageRecord] = [], outline: [OutlineRecord] = []
        var totalText = 0
        var totalAnnotations = 0
        for index in 0..<document.pageCount {
            try Task.checkCancellation()
            guard let page = document.page(at: index) else { throw ToolError("Could not read PDF page.") }
            let str = page.string ?? ""
            totalText += str.utf8.count
            totalAnnotations += page.annotations.count
            guard totalText <= 4 * 1024 * 1024, totalAnnotations <= 10_000 else {
                throw ToolError("PDF structure exceeds the comparison limit.")
            }
            // Text, media/crop rectangles, rotations and visible annotation
            // descriptors are checked across each candidate. This is not a
            // proof of identical rendering/structure for all PDF features.
            let annotations = page.annotations.map {
                "\($0.type ?? "")|\($0.bounds)|\($0.contents ?? "")"
            }.sorted()
            pages.append(.init(media:page.bounds(for:.mediaBox), crop:page.bounds(for:.cropBox),
                               otherBoxes:[page.bounds(for:.bleedBox),page.bounds(for:.trimBox),page.bounds(for:.artBox)],
                               rotation:page.rotation, text:str, annotations:annotations))
        }
        func walk(_ node: PDFOutline, depth: Int) throws {
            guard depth <= 32, node.numberOfChildren <= 2048, outline.count <= 4096 else {
                throw ToolError("PDF bookmarks exceed the comparison limit.")
            }
            for i in 0..<node.numberOfChildren {
                try Task.checkCancellation()
                guard let child=node.child(at:i) else { throw ToolError("Invalid PDF bookmark.") }
                outline.append(.init(depth:depth,label:child.label ?? "",
                                     index:child.destination?.page.map{document.index(for:$0)}))
                try walk(child,depth:depth+1)
            }
        }
        if let root=document.outlineRoot { try walk(root,depth:0) }
        return Structure(pages:pages,outline:outline)
    }

    private static func descriptiveMetadataMatches(_ original:PDFDocument,_ candidate:PDFDocument)->Bool {
        let keys:[PDFDocumentAttribute]=[.titleAttribute,.authorAttribute,.subjectAttribute,.creatorAttribute,.keywordsAttribute]
        let before=original.documentAttributes ?? [:],after=candidate.documentAttributes ?? [:]
        return keys.allSatisfy { key in
            guard let previous=before[key] else {return true}
            guard let next=after[key],let object=previous as? NSObject else{return false}
            return object.isEqual(next)
        }
    }

    /// For a target, try progressively more aggressive built-in options and
    /// stop at the first validated reduction meeting the target. If none can
    /// reach it, honestly return the smallest validated candidate or input.
    public static func compress(_ source: Data, profile: Profile = .screenJPEG,
                                targetBytes: Int? = nil, parameters: Parameters? = nil) throws -> Result {
        if let parameters { guard parameters.isValid,targetBytes==nil else {throw ToolError("Invalid custom JPEG quality or DPI.")} }
        if let targetBytes { guard targetBytes > 0, targetBytes <= maxSourceBytes else { throw ToolError("Invalid target size.") } }
        let document = try checkedDocument(source)
        let original = try structure(document)
        var best = source, chosen: Profile?, attempted = 0
        if let targetBytes, source.count <= targetBytes {
            return Result(data:source, originalBytes:source.count, profile:nil, targetBytes:targetBytes, attempted:0)
        }
        // Unsupported or interactive PDFs must remain byte-identical.
        guard let plain=plainPDF(source,document:document) else {
            return Result(data:source,originalBytes:source.count,profile:nil,targetBytes:targetBytes,attempted:0)
        }
        let modes = parameters != nil ? [.screenImages] : (targetBytes == nil ? [profile] : Profile.allCases)
        for mode in modes {
            try Task.checkCancellation()
            attempted += 1
            // Each attempt starts with the exact original, never recompresses
            // a preceding lossy candidate.
            let bytes: Data? = try autoreleasepool {
                if let parameters {
                    return try quartzCandidate(plain,document:document,quality:Double(parameters.quality)/100,dpi:parameters.dpi)
                }
                switch mode {
                case .repackage: return PDFDocument(data:source)?.dataRepresentation(options:mode.options)
                case .jpegImages: return try quartzCandidate(plain,document:document,quality:0.9,dpi:300)
                case .screenImages: return try quartzCandidate(plain,document:document,quality:0.75,dpi:180)
                case .screenJPEG: return try quartzCandidate(plain,document:document,quality:0.5,dpi:100)
                }
            }
            guard let bytes, bytes.count < best.count,
                  let candidate=try? checkedDocument(bytes),
                  let snapshot=try? structure(candidate),
                  snapshot == original,
                  descriptiveMetadataMatches(document,candidate) else { continue }
            best = bytes; chosen = mode
            if let targetBytes, best.count <= targetBytes { break }
        }
        try Task.checkCancellation()
        return Result(data:best,originalBytes:source.count,profile:parameters == nil ? chosen:nil,targetBytes:targetBytes,attempted:attempted,parameters: chosen == nil ? nil:parameters)
    }

    public struct PageSelection: Codable,Sendable {
        public let bytes:Int
        public let range:String
        public init(bytes:Int,range:String=""){self.bytes=bytes;self.range=range}
    }
    public struct Organization: Sendable {
        public let data:Data
        public let text:String
        public let pages:Int
        public let previewWidth:Int
        public let previewHeight:Int
        public let previewRGBA:Data
    }
    private static func pageOrder(_ range:String,count:Int)throws->[Int]{
        if range.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty{return Array(0..<count)}
        var ordered:[Int]=[],seen=Set<Int>()
        for part in range.split(separator:",",omittingEmptySubsequences:false){
            let values=part.split(separator:"-",omittingEmptySubsequences:false)
            guard (1...2).contains(values.count),let start=Int(values[0].trimmingCharacters(in:.whitespaces)),
                  let end=Int(values.last!.trimmingCharacters(in:.whitespaces)),(1...count).contains(start),(1...count).contains(end)
            else{throw ToolError("Invalid page range.")}
            let step=start<=end ? 1 : -1
            for page in stride(from:start,through:end,by:step){
                guard seen.insert(page).inserted,ordered.count<maxPages else{throw ToolError("Repeated or excessive pages.")}
                ordered.append(page-1)
            }
        }
        return ordered
    }
    /// A conservative native page-copy operation. All original PDF parsing,
    /// text extraction and serialization run inside the worker process.
    /// Complex or unsupported features are rejected rather than flattened.
    public static func organize(_ data:Data,selections:[PageSelection])throws->Organization{
        guard (1...20).contains(selections.count),data.count<=maxSourceBytes else{throw ToolError("Select up to 20 PDFs totaling 128 MiB.")}
        let result=PDFDocument()
        var offset=0,totalPages=0,expected:[PageRecord]=[],textBytes=0
        for selection in selections{
            try Task.checkCancellation()
            guard selection.bytes>0,selection.bytes<=data.count-offset else{throw ToolError("Invalid source boundaries.")}
            let bytes=data.subdata(in:offset..<(offset+selection.bytes));offset+=selection.bytes
            let document=try checkedDocument(bytes)
            guard plainPDF(bytes,document:document) != nil else{throw ToolError("PDF contains complex or unsupported page structures.")}
            totalPages+=document.pageCount
            guard totalPages<=maxPages else{throw ToolError("Source documents exceed 500 pages.")}
            let records=try structure(document).pages
            for index in try pageOrder(selection.range,count:document.pageCount){
                try Task.checkCancellation()
                guard let page=document.page(at:index)?.copy() as? PDFPage,expected.count<maxPages else{throw ToolError("Could not copy PDF page.")}
                textBytes+=records[index].text.utf8.count
                guard textBytes<=4*1024*1024 else{throw ToolError("Extracted PDF text exceeds 4 MiB.")}
                expected.append(records[index]);result.insert(page,at:result.pageCount)
            }
        }
        guard offset==data.count,!expected.isEmpty,
              let encoded=result.dataRepresentation(),encoded.count<=maxSourceBytes,
              let verified=try? checkedDocument(encoded),try structure(verified).pages==expected
        else{throw ToolError("PDF page order or semantic verification failed.")}
        let text=expected.map(\.text).joined(separator:"\n\n")
        guard text.utf8.count<=4*1024*1024,
              let provider=CGDataProvider(data:encoded as CFData),
              let checked=CGPDFDocument(provider),let page=checked.page(at:1)
        else{throw ToolError("PDF preview could not be validated.")}
        let size=page.getBoxRect(.mediaBox)
        let scale=min(320/size.width,420/size.height)
        let width=max(1,Int((size.width*scale).rounded())),height=max(1,Int((size.height*scale).rounded()))
        guard width<=320,height<=420 else{throw ToolError("PDF preview dimensions exceed limit.")}
        var rgba=Data(count:width*height*4)
        let rendered=rgba.withUnsafeMutableBytes{buffer->Bool in
            guard let context=CGContext(data:buffer.baseAddress,width:width,height:height,bitsPerComponent:8,bytesPerRow:width*4,space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)else{return false}
            context.setFillColor(CGColor(gray:1,alpha:1));context.fill(CGRect(x:0,y:0,width:width,height:height))
            context.concatenate(page.getDrawingTransform(.mediaBox,rect:CGRect(x:0,y:0,width:width,height:height),rotate:0,preserveAspectRatio:true))
            context.drawPDFPage(page)
            return true
        }
        guard rendered,encoded.count+text.utf8.count+rgba.count<=maxSourceBytes else{throw ToolError("Combined PDF preview exceeds limit.")}
        return Organization(data:encoded,text:text,pages:expected.count,previewWidth:width,previewHeight:height,previewRGBA:rgba)
    }

    /// No replacement: atomic publication from an exclusive private staging
    /// file in the destination directory, even if another entry appears.
    public static func exportNew(_ data: Data, to url: URL) throws {
        guard url.isFileURL, !data.isEmpty, data.count <= maxSourceBytes else { throw ToolError("Invalid PDF export.") }
        let parent=url.deletingLastPathComponent().resolvingSymlinksInPath()
        let target=parent.appendingPathComponent(url.lastPathComponent)
        let staging=parent.appendingPathComponent(".mootool-pdf-" + UUID().uuidString)
        let fd=open(staging.path,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,S_IRUSR|S_IWUSR)
        guard fd>=0 else { throw ToolError("Cannot create private PDF staging file.") }
        let handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        defer { try? handle.close();try? FileManager.default.removeItem(at:staging) }
        try handle.write(contentsOf:data);try handle.synchronize()
        try Task.checkCancellation()
        guard link(staging.path,target.path)==0 else { throw ToolError("Choose a new export filename; existing files are protected.") }
    }
}

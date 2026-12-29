import Foundation
import Darwin

/// Uses the same trusted bundled helper as the JSON engine, with a distinct
/// bounded binary protocol. No user file path or host environment is passed to
/// the PDF parser. Private input/output handles are unlinked before launch.
public enum PDFWorker {
    private static let maxFrame = LocalPDFCompression.maxSourceBytes + 8192
    public struct Request: Codable, Sendable {
        public var profile: LocalPDFCompression.Profile
        public var targetBytes: Int?
        public var parameters: LocalPDFCompression.Parameters?
        public init(profile: LocalPDFCompression.Profile, targetBytes: Int? = nil, parameters:LocalPDFCompression.Parameters?=nil) {
            self.profile=profile;self.targetBytes=targetBytes;self.parameters=parameters
        }
    }
    private struct Reply: Codable {
        let originalBytes: Int
        let profile: LocalPDFCompression.Profile?
        let targetBytes: Int?
        let attempted: Int
        let parameters: LocalPDFCompression.Parameters?
    }
    private static func frame<T: Encodable>(_ metadata: T, _ body: Data) throws -> Data {
        let header=try JSONEncoder().encode(metadata)
        guard header.count<=4096,body.count<=LocalPDFCompression.maxSourceBytes else {throw ToolError("PDF worker frame exceeds bounds.")}
        var n=UInt32(header.count).bigEndian
        var framed=Data(bytes:&n,count:4)
        framed.append(header);framed.append(body)
        return framed
    }
    private static func unframe<T: Decodable>(_ type: T.Type, _ frame: Data) throws -> (T,Data) {
        guard frame.count>=4, frame.count<=maxFrame else {throw ToolError("Invalid PDF worker frame.")}
        let length=frame.prefix(4).reduce(0){($0<<8)|Int($1)}
        guard length>0,length<=4096,frame.count>=4+length else {throw ToolError("Invalid PDF worker header.")}
        let metadata=try JSONDecoder().decode(type, from:frame.subdata(in:4..<(4+length)))
        let body=frame.subdata(in:(4+length)..<frame.count)
        guard !body.isEmpty,body.count<=LocalPDFCompression.maxSourceBytes else {throw ToolError("Invalid PDF worker body.")}
        return (metadata,body)
    }
    public static func readBounded(_ input: FileHandle, maximum:Int?=nil) throws -> Data {
        let maximum=maximum ?? maxFrame
        var bytes=Data()
        while bytes.count<=maximum {
            try Task.checkCancellation()
            let remaining=maximum+1-bytes.count
            let chunk=try input.read(upToCount:min(64*1024,remaining)) ?? Data()
            if chunk.isEmpty {return bytes}
            bytes.append(chunk)
        }
        throw ToolError("PDF worker data exceeds bounds.")
    }
    /// Synchronous helper entry point; the application never invokes this on
    /// a user document in-process. This is also usable by deterministic tests.
    public static func evaluate(_ framed: Data) throws -> Data {
        let (request,source)=try unframe(Request.self,framed)
        let result=try LocalPDFCompression.compress(source,profile:request.profile,targetBytes:request.targetBytes,parameters:request.parameters)
        return try frame(Reply(originalBytes:result.originalBytes,profile:result.profile,
                               targetBytes:result.targetBytes,attempted:result.attempted,parameters:result.parameters),result.data)
    }
    private struct OrganizeReply:Codable{
        let originalBytes:Int
        let pdfBytes:Int
        let textBytes:Int
        let pages:Int
        let width:Int
        let height:Int
    }
    public static func evaluateOrganization(_ framed:Data)throws->Data{
        let (selections,source)=try unframe([LocalPDFCompression.PageSelection].self,framed)
        let result=try LocalPDFCompression.organize(source,selections:selections)
        let text=Data(result.text.utf8)
        var body=result.data;body.append(text);body.append(result.previewRGBA)
        return try frame(OrganizeReply(originalBytes:source.count,pdfBytes:result.data.count,textBytes:text.count,
            pages:result.pages,width:result.previewWidth,height:result.previewHeight),body)
    }
    public struct MediaRequest: Codable, Sendable{
        public let format:LocalMedia.Format,maxDimension:Int,quality:Int,whiteMatte:Bool,watermark:String
        public init(format:LocalMedia.Format,maxDimension:Int,quality:Int,whiteMatte:Bool,watermark:String=""){
            self.format=format;self.maxDimension=maxDimension;self.quality=quality;self.whiteMatte=whiteMatte;self.watermark=watermark
        }
    }
    private struct MediaReply:Codable{
        let originalBytes:Int,width:Int,height:Int,format:LocalMedia.Format,encodedBytes:Int,previewWidth:Int,previewHeight:Int
    }
    private struct QRRequest:Codable{let version:Int}
    private struct OCRRequest:Codable{let version:Int;let language:LocalMedia.OCRLanguage}
    public static func evaluateMedia(_ framed:Data)throws->Data{
        let (request,source)=try unframe(MediaRequest.self,framed)
        let r=try LocalMedia.transform(source,format:request.format,maxDimension:request.maxDimension,quality:request.quality,
            whiteMatte:request.whiteMatte,watermark:request.watermark)
        var body=r.data;body.append(r.previewRGBA)
        return try frame(MediaReply(originalBytes:r.originalBytes,width:r.width,height:r.height,format:r.format,
            encodedBytes:r.data.count,previewWidth:r.previewWidth,previewHeight:r.previewHeight),body)
    }
    public static func evaluateQR(_ framed:Data)throws->Data{
        let (request,source)=try unframe(QRRequest.self,framed)
        guard request.version==1 else{throw ToolError("Invalid QR request.")}
        return try frame(QRRequest(version:1),JSONEncoder().encode(LocalMedia.recognizeQR(source)))
    }
    public static func evaluateOCR(_ framed:Data)throws->Data{
        let (request,source)=try unframe(OCRRequest.self,framed)
        guard request.version==1 else{throw ToolError("Invalid OCR request.")}
        let text=try LocalMedia.recognizeText(source,language:request.language)
        // The JSON string also represents empty recognition without violating the
        // nonempty framed-body invariant.
        return try frame(request,JSONEncoder().encode(text))
    }
    public static func recognizeText(_ source:Data,language:LocalMedia.OCRLanguage,timeout:TimeInterval=75)async throws->String{
        guard !source.isEmpty,source.count<=LocalMedia.maxInput else{throw ToolError("Image exceeds input limit.")}
        let state=PDFWorkerCancellation(),request=OCRRequest(version:1,language:language)
        return try await withTaskCancellationHandler{
            try await Task.detached(priority:.userInitiated){
                let (reply,body)=try unframe(OCRRequest.self,exchange(try frame(request,source),operation:"--media-ocr-v1",timeout:timeout,state:state,resultLimit:LocalMedia.maxOCRTextBytes*6+8192))
                guard reply.version==1,reply.language==language else{throw ToolError("Invalid OCR worker response.")}
                let text=try JSONDecoder().decode(String.self,from:body)
                guard text.utf8.count<=LocalMedia.maxOCRTextBytes else{throw ToolError("OCR result exceeds bounds.")}
                return text
            }.value
        }onCancel:{state.cancel()}
    }
    public static func transformMedia(_ source:Data,request:MediaRequest,timeout:TimeInterval=25)async throws->LocalMedia.Result{
        guard source.count<=LocalMedia.maxInput else{throw ToolError("Image exceeds input limit.")}
        let state=PDFWorkerCancellation()
        return try await withTaskCancellationHandler{
            try await Task.detached(priority:.userInitiated){
                let (r,body)=try unframe(MediaReply.self,exchange(try frame(request,source),operation:"--media-transform-v1",timeout:timeout,state:state))
                guard r.originalBytes==source.count,r.format==request.format,
                    (1...LocalMedia.maxSide).contains(r.width),(1...LocalMedia.maxSide).contains(r.height),
                    max(r.width,r.height)<=request.maxDimension,r.width*r.height<=LocalMedia.maxPixels,
                    (1...320).contains(r.previewWidth),(1...320).contains(r.previewHeight),
                    r.encodedBytes>0,r.encodedBytes<=LocalMedia.maxOutput,r.encodedBytes<=body.count,
                    body.count-r.encodedBytes==r.previewWidth*r.previewHeight*4
                else{throw ToolError("Invalid image worker result.")}
                let data=body.subdata(in:0..<r.encodedBytes)
                switch r.format{
                case .png:guard data.starts(with:[137,80,78,71,13,10,26,10]) else{throw ToolError("Invalid PNG result.")}
                case .jpeg:guard data.starts(with:[255,216,255]) else{throw ToolError("Invalid JPEG result.")}
                case .tiff:guard data.starts(with:[73,73,42,0]) || data.starts(with:[77,77,0,42]) else{throw ToolError("Invalid TIFF result.")}
                }
                return LocalMedia.Result(data:data,originalBytes:r.originalBytes,width:r.width,height:r.height,format:r.format,
                    previewWidth:r.previewWidth,previewHeight:r.previewHeight,previewRGBA:body.subdata(in:r.encodedBytes..<body.count))
            }.value
        }onCancel:{state.cancel()}
    }
    public static func recognizeQR(_ source:Data,timeout:TimeInterval=25)async throws->[String]{
        guard source.count<=LocalMedia.maxInput else{throw ToolError("Image exceeds input limit.")}
        let state=PDFWorkerCancellation()
        return try await withTaskCancellationHandler{
            try await Task.detached(priority:.userInitiated){
                let (r,body)=try unframe(QRRequest.self,exchange(try frame(QRRequest(version:1),source),operation:"--media-qr-v1",timeout:timeout,state:state))
                guard r.version==1,body.count<=512*1024 else{throw ToolError("Invalid QR worker response.")}
                let values=try JSONDecoder().decode([String].self,from:body)
                guard (1...16).contains(values.count),values.allSatisfy({$0.utf8.count<=4096}) else{throw ToolError("Invalid QR results.")}
                return values
            }.value
        }onCancel:{state.cancel()}
    }
    public static func organize(_ source:Data,selections:[LocalPDFCompression.PageSelection],timeout:TimeInterval=40)async throws->LocalPDFCompression.Organization{
        let state=PDFWorkerCancellation()
        return try await withTaskCancellationHandler{
            try await Task.detached(priority:.userInitiated){
                let response=try exchange(try frame(selections,source),operation:"--pdf-organize-v1",timeout:timeout,state:state)
                let (reply,body)=try unframe(OrganizeReply.self,response)
                guard reply.originalBytes==source.count,(1...500).contains(reply.pages),
                      (1...320).contains(reply.width),(1...420).contains(reply.height),
                      reply.pdfBytes>0,reply.pdfBytes<=body.count,reply.textBytes>=0,reply.textBytes<=4*1024*1024,
                      reply.textBytes<=body.count-reply.pdfBytes,
                      body.count-reply.pdfBytes-reply.textBytes==reply.width*reply.height*4
                else{throw ToolError("Invalid PDF organization result.")}
                let pdf=body.subdata(in:0..<reply.pdfBytes)
                guard pdf.starts(with:Data("%PDF-".utf8)),let text=String(data:body.subdata(in:reply.pdfBytes..<(reply.pdfBytes+reply.textBytes)),encoding:.utf8)
                else{throw ToolError("Invalid PDF organization result.")}
                return LocalPDFCompression.Organization(data:pdf,text:text,pages:reply.pages,
                    previewWidth:reply.width,previewHeight:reply.height,previewRGBA:body.subdata(in:(reply.pdfBytes+reply.textBytes)..<body.count))
            }.value
        }onCancel:{state.cancel()}
    }
    public static func compress(_ source: Data, request: Request, timeout: TimeInterval = 40) async throws -> LocalPDFCompression.Result {
        let state=PDFWorkerCancellation()
        return try await withTaskCancellationHandler {
            try await Task.detached(priority:.userInitiated) { try run(source,request:request,timeout:timeout,state:state) }.value
        } onCancel: { state.cancel() }
    }
    public struct RegexRequest:Codable,Sendable{
        public let input:String,pattern:String,replacement:String?,flags:String,language:String
        public init(input:String,pattern:String,replacement:String?=nil,flags:String="",language:AppLanguage){
            self.input=input;self.pattern=pattern;self.replacement=replacement;self.flags=flags;self.language=language.rawValue
        }
        func validate()throws{
            guard input.utf8.count<=1024*1024,pattern.utf8.count<=16*1024,(replacement?.utf8.count ?? 0)<=64*1024,flags.utf8.count<=3,flags.allSatisfy({"ims".contains($0)}),Set(flags).count==flags.count,AppLanguage(rawValue:language) != nil else{
                throw ToolError(AppLocalization.string("regex.error.limits",language:AppLanguage.normalized(language)))
            }
        }
    }
    private struct RegexReply:Codable{let result:String?;let error:String?}
    public static func evaluateRegex(_ data:Data)throws->Data{
        guard data.count<=8*1024*1024 else{throw ToolError("Invalid regex request.")}
        let request=try JSONDecoder().decode(RegexRequest.self,from:data)
        do{try request.validate()
            let value=try TextServices.regex(request.input,pattern:request.pattern,replacement:request.replacement,flags:request.flags,language:AppLanguage.normalized(request.language))
            return try JSONEncoder().encode(RegexReply(result:value,error:nil))
        }catch{
            return try JSONEncoder().encode(RegexReply(result:nil,error:String(error.localizedDescription.prefix(1024))))
        }
    }
    public static func regex(_ request:RegexRequest,timeout:TimeInterval=3)async throws->String{
        try request.validate()
        let state=PDFWorkerCancellation()
        let lang=AppLanguage.normalized(request.language)
        do{
            return try await withTaskCancellationHandler{
                try await Task.detached(priority:.userInitiated){
                    let raw=try JSONEncoder().encode(request)
                    guard raw.count<=8*1024*1024 else{throw ToolError("Regex frame exceeds bound.")}
                    let response=try exchange(raw,operation:"--regex-v1",timeout:timeout,state:state,resultLimit:28*1024*1024)
                    let reply=try JSONDecoder().decode(RegexReply.self,from:response)
                    if let error=reply.error,reply.result==nil,error.utf8.count<=4096{throw ToolError(error)}
                    guard let result=reply.result,reply.error==nil,result.utf8.count<=4*1024*1024 else{throw ToolError("Invalid regex worker reply.")}
                    return result
                }.value
            }onCancel:{state.cancel()}
        }catch is CancellationError{throw CancellationError()}
        catch let error as ToolError{
            if error.localizedDescription.contains("worker") || error.localizedDescription.contains("helper") {
                throw ToolError(AppLocalization.string("regex.error.limits",language:lang))
            }
            throw error
        }
    }
    private static func anonymousHandles() throws -> (FileHandle,FileHandle) {
        let directory=FileManager.default.temporaryDirectory.appendingPathComponent("mootool-pdf-"+UUID().uuidString)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer {try? FileManager.default.removeItem(at:directory)}
        func make(_ name:String) throws -> FileHandle {
            let path=directory.appendingPathComponent(name).path
            let fd=open(path,O_RDWR|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,S_IRUSR|S_IWUSR)
            guard fd>=0 else {throw ToolError("Cannot create private PDF worker handle.")}
            guard unlink(path)==0 else {close(fd);throw ToolError("Cannot unlink private PDF worker handle.")}
            return FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        }
        let input=try make("input")
        do {return (input,try make("output"))} catch {try? input.close();throw error}
    }
    private static func exchange(_ framed:Data,operation:String,timeout:TimeInterval,state:PDFWorkerCancellation,resultLimit:Int=maxFrame)throws->Data {
        guard !framed.isEmpty,framed.count<=maxFrame,["--pdf-compress-v1","--pdf-organize-v1","--media-transform-v1","--media-qr-v1","--media-ocr-v1","--regex-v1"].contains(operation),
              timeout.isFinite,timeout>0,timeout<=(operation=="--media-ocr-v1" ? 75:40),
              FileManager.default.isExecutableFile(atPath:JSONEngine.workerURL.path)
        else {throw ToolError("Invalid PDF request or trusted helper unavailable.")}
        let (input,output)=try anonymousHandles()
        defer{try? input.close();try? output.close()}
        try input.write(contentsOf:framed);try input.seek(toOffset:0)
        let process=Process();process.executableURL=JSONEngine.workerURL
        process.arguments=[operation]
        process.standardInput=input;process.standardOutput=output;process.standardError=FileHandle.nullDevice
        var environment=["LANG":"en_US.UTF-8","MOOTOOL_NATIVE_WORKER":"1"]
        let scratch:URL? = operation=="--media-ocr-v1" ? FileManager.default.temporaryDirectory.appendingPathComponent("MooTool-ocr-"+UUID().uuidString,isDirectory:true):nil
        if let scratch{
            try FileManager.default.createDirectory(at:scratch,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
            environment["HOME"]=scratch.path;environment["CFFIXED_USER_HOME"]=scratch.path;environment["TMPDIR"]=scratch.path
            process.currentDirectoryURL=scratch
        }
        defer{if let scratch{try? FileManager.default.removeItem(at:scratch)}}
        process.environment=environment
        let deadline=ProcessInfo.processInfo.systemUptime+timeout
        try state.launch(process)
        var failure: Error?
        var missingSamples=0
        while process.isRunning {
            var info=stat()
            if state.cancelled {failure=CancellationError()}
            else if ProcessInfo.processInfo.systemUptime>=deadline {failure=ToolError("PDF worker timed out.")}
            else if fstat(output.fileDescriptor,&info) != 0 || info.st_size>resultLimit {failure=ToolError("PDF worker exceeded result limit.")}
            if failure==nil {
                var usage=rusage_info_v4()
                let sampled=withUnsafeMutablePointer(to:&usage) { ptr in
                    ptr.withMemoryRebound(to:rusage_info_t?.self,capacity:1) {
                        proc_pid_rusage(process.processIdentifier,RUSAGE_INFO_V4,$0)
                    }
                }
                if sampled==0 {
                    missingSamples=0
                    if usage.ri_resident_size > (operation=="--regex-v1" ? 256 : 768)*1024*1024 {failure=ToolError("PDF helper exceeded memory monitoring threshold.")}
                } else {
                    missingSamples+=1
                    if missingSamples>25 {failure=ToolError("Cannot monitor PDF helper memory.")}
                }
            }
            if failure != nil {kill(process.processIdentifier,SIGKILL);break}
            Thread.sleep(forTimeInterval:0.02)
        }
        process.waitUntilExit();state.finish()
        if state.cancelled {throw CancellationError()}
        if let failure {throw failure}
        guard ProcessInfo.processInfo.systemUptime<deadline else{throw ToolError("Local document worker timed out.")}
        guard process.terminationStatus==0 else {throw ToolError("PDF helper rejected the document or stopped.")}
        var finalInfo=stat()
        guard fstat(output.fileDescriptor,&finalInfo)==0,finalInfo.st_size<=resultLimit else{throw ToolError("Local worker exceeded result limit.")}
        try output.seek(toOffset:0)
        return try readBounded(output,maximum:resultLimit)
    }
    private static func run(_ source:Data,request:Request,timeout:TimeInterval,state:PDFWorkerCancellation)throws->LocalPDFCompression.Result{
        let bytes=try exchange(try frame(request,source),operation:"--pdf-compress-v1",timeout:timeout,state:state)
        let (reply,body)=try unframe(Reply.self,bytes)
        guard reply.originalBytes==source.count,reply.targetBytes==request.targetBytes,
              (0...LocalPDFCompression.Profile.allCases.count).contains(reply.attempted),
              reply.parameters==nil || reply.parameters==request.parameters,
              body.count<=source.count,body.starts(with:Data("%PDF-".utf8)),
              body.count<source.count || body==source else {throw ToolError("Invalid PDF helper result.")}
        return LocalPDFCompression.Result(data:body,originalBytes:reply.originalBytes,profile:reply.profile,
                                          targetBytes:reply.targetBytes,attempted:reply.attempted,parameters:reply.parameters)
    }
}
private final class PDFWorkerCancellation: @unchecked Sendable {
    private let lock=NSLock()
    private var stopped=false
    private var process:Process?
    var cancelled:Bool{lock.lock();defer{lock.unlock()};return stopped}
    func launch(_ child:Process)throws{lock.lock();defer{lock.unlock()};guard !stopped else{throw CancellationError()};try child.run();process=child}
    func finish(){lock.lock();process=nil;lock.unlock()}
    func cancel(){lock.lock();stopped=true;if let process,process.isRunning{kill(process.processIdentifier,SIGKILL)};lock.unlock()}
}

import Foundation
import Darwin
import MooToolNextCore

if CommandLine.arguments.dropFirst().contains(NativeUpdateTrialSupervisor.workerArgument) {
    do { try NativeUpdateTrialSupervisor.runProduction(); exit(0) } catch { exit(4) }
}

// PDF compression is intentionally isolated from the UI, with its own
// deadline and file-size guard. The helper only receives anonymous handles.
let pdfArguments=Array(CommandLine.arguments.dropFirst())
if pdfArguments.count==1 && ["--pdf-compress-v1","--pdf-organize-v1","--media-transform-v1","--media-qr-v1","--media-ocr-v1","--regex-v1"].contains(pdfArguments[0]) {
    guard ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_WORKER"]=="1" else {exit(2)}
    let isRegex=pdfArguments[0]=="--regex-v1"
    let isOCR=pdfArguments[0]=="--media-ocr-v1"
    _ = signal(SIGALRM,SIG_DFL);alarm(isRegex ? 4 : isOCR ? 80 : 45)
    // Vision may initialize model caches beyond the reply limit; the parent
    // independently monitors and caps the anonymous OCR result.
    let limit=isRegex ? 28*1024*1024 : isOCR ? 128*1024*1024 : LocalPDFCompression.maxSourceBytes+8192
    var outputLimit=rlimit(rlim_cur:rlim_t(limit),rlim_max:rlim_t(limit))
    var cpuLimit=rlimit(rlim_cur:isRegex ? 3 : isOCR ? 60 : 35,rlim_max:isRegex ? 4 : isOCR ? 65 : 40)
    var coreLimit=rlimit(rlim_cur:0,rlim_max:0)
    guard setrlimit(RLIMIT_FSIZE,&outputLimit)==0,setrlimit(RLIMIT_CPU,&cpuLimit)==0,setrlimit(RLIMIT_CORE,&coreLimit)==0 else {exit(3)}
    do {
        let bytes=try PDFWorker.readBounded(FileHandle.standardInput,maximum:isRegex ? 8*1024*1024 : isOCR ? LocalMedia.maxInput+8192 : nil)
        let result:Data
        switch pdfArguments[0]{
        case "--pdf-organize-v1":result=try PDFWorker.evaluateOrganization(bytes)
        case "--media-transform-v1":result=try PDFWorker.evaluateMedia(bytes)
        case "--media-qr-v1":result=try PDFWorker.evaluateQR(bytes)
        case "--media-ocr-v1":result=try PDFWorker.evaluateOCR(bytes)
        case "--regex-v1":result=try PDFWorker.evaluateRegex(bytes)
        default:result=try PDFWorker.evaluate(bytes)
        }
        try FileHandle.standardOutput.write(contentsOf:result)
        exit(0)
    } catch { exit(4) }
}
// The parent normally cancels at three seconds. This independent deadline also
// stops a pathological expression if the main application exits unexpectedly.
_ = signal(SIGALRM, SIG_DFL)
alarm(4)

do {
    let input = try FileHandle.standardInput.read(upToCount: 16 * 1024 * 1024 + 1) ?? Data()
    guard input.count <= 16 * 1024 * 1024 else { throw ToolError("输入超过 16 MB。") }
    let request = try JSONDecoder().decode(JSONEngineRequest.self, from: input)
    let reply = try JSONEngine.evaluateLocally(request)
    try FileHandle.standardOutput.write(contentsOf: JSONEncoder().encode(reply))
} catch {
    if let data = try? JSONSerialization.data(withJSONObject: ["error": error.localizedDescription]) { try? FileHandle.standardOutput.write(contentsOf: data) }
}

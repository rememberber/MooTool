// MooTool CPUI local OCR helper. Apple Vision only; no network or file paths.
import Foundation
import CoreGraphics
import ImageIO
import Vision
import Darwin

let limit = 16 * 1024 * 1024
func reject(_ message: String) -> Never {
    FileHandle.standardError.write(Data(message.utf8))
    exit(2)
}
guard CommandLine.arguments.count == 3,
      CommandLine.arguments[1] == "--cpui-ocr-v1",
      ["en-US", "zh-Hans", "zh-Hant", "ja-JP"].contains(CommandLine.arguments[2]),
      ProcessInfo.processInfo.environment["MOOTOOL_CPUI_OCR"] == "1" else {
    reject("Invalid OCR helper invocation")
}
func restrict(_ resource: Int32, _ value: rlim_t) {
    var bound = rlimit(rlim_cur: value, rlim_max: value)
    guard setrlimit(resource, &bound) == 0 else { reject("Cannot establish worker limits") }
}
restrict(RLIMIT_CPU, 60)
// Vision may initialize local model caches larger than the 512 KiB reply.
// The parent independently monitors and bounds the reply file.
restrict(RLIMIT_FSIZE, 128 * 1024 * 1024)
restrict(RLIMIT_CORE, 0)
alarm(75)
do {
    var bytes = Data()
    while bytes.count <= limit {
        guard let chunk = try FileHandle.standardInput.read(upToCount: min(65536, limit+1-bytes.count)), !chunk.isEmpty else { break }
        bytes.append(chunk)
    }
    guard !bytes.isEmpty && bytes.count <= limit,
          let imageSource = CGImageSourceCreateWithData(bytes as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
          CGImageSourceGetCount(imageSource) == 1,
          let format = CGImageSourceGetType(imageSource) as String?,
          ["public.png", "public.jpeg"].contains(format),
          let props = CGImageSourceCopyPropertiesAtIndex(imageSource, 0, nil) as? [CFString: Any],
          let width = props[kCGImagePropertyPixelWidth] as? Int,
          let height = props[kCGImagePropertyPixelHeight] as? Int,
          width > 0, height > 0, width <= 6000, height <= 6000,
          width * height <= 20_000_000 else { reject("Unsupported or oversized static PNG/JPEG") }
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 6000,
        kCGImageSourceShouldCacheImmediately: true
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(imageSource, 0, options as CFDictionary) else { reject("Cannot decode image") }
    FileHandle.standardError.write(Data("Vision: image decoded\n".utf8))
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    request.usesCPUOnly = true
    request.recognitionLanguages = [CommandLine.arguments[2]]
    FileHandle.standardError.write(Data("Vision: starting recognition\n".utf8))
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    FileHandle.standardError.write(Data("Vision: recognition finished\n".utf8))
    var output = Data()
    for item in request.results ?? [] {
        guard let candidate = item.topCandidates(1).first else { continue }
        let line = Data((candidate.string + "\n").utf8)
        guard output.count + line.count <= 512 * 1024 else { reject("Recognition text exceeds 512 KiB") }
        output.append(line)
    }
    FileHandle.standardOutput.write(output)
} catch {
    reject("Local Vision recognition failed")
}

import Foundation
import CoreGraphics
import Vision
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
for name in ["ascii", "unicode", "dense"] {
    let raw = try Data(contentsOf: root.appendingPathComponent(name + ".rgba"))
    let sideText = try String(contentsOf: root.appendingPathComponent(name + ".size"), encoding: .utf8)
    let expected = try String(contentsOf: root.appendingPathComponent(name + ".expected"), encoding: .utf8)
    guard let side = Int(sideText), raw.count == side * side * 4,
          let provider = CGDataProvider(data: raw as CFData),
          let image = CGImage(width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32,
                    bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.last.rawValue),
                    provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
          else { fatalError("Invalid synthetic raster") }
    let request = VNDetectBarcodesRequest()
    request.symbologies = [.qr]
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    guard request.results?.contains(where: { $0.payloadStringValue == expected }) == true else {
        fatalError("Independent QR decode mismatch: \(name)")
    }
    print("PASS: \(name) QR \(side) × \(side), \(expected.utf8.count) bytes")
}

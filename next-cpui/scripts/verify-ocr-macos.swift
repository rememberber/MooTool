import Foundation
import CoreGraphics
import CoreText
import ImageIO
import UniformTypeIdentifiers
let url = URL(fileURLWithPath: CommandLine.arguments[1])
let text=CommandLine.arguments.count>2 ? CommandLine.arguments[2] : "MooTool OCR 2026"
let font=CommandLine.arguments.count>3 ? CommandLine.arguments[3] : "Helvetica"
guard let context = CGContext(data: nil, width: 1200, height: 400, bitsPerComponent: 8, bytesPerRow: 4800, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { fatalError("context") }
context.setFillColor(CGColor(red:1,green:1,blue:1,alpha:1))
context.fill(CGRect(x:0,y:0,width:1200,height:400))
let attrs: [NSAttributedString.Key: Any] = [
    NSAttributedString.Key(kCTFontAttributeName as String): CTFontCreateWithName(font as CFString, 64, nil),
    NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red:0,green:0,blue:0,alpha:1)
]
let line=CTLineCreateWithAttributedString(NSAttributedString(string:text,attributes:attrs))
context.textPosition=CGPoint(x:55,y:200)
CTLineDraw(line,context)
guard let image=context.makeImage(),
      let destination=CGImageDestinationCreateWithURL(url as CFURL,UTType.png.identifier as CFString,1,nil) else { fatalError("fixture") }
CGImageDestinationAddImage(destination,image,nil)
guard CGImageDestinationFinalize(destination) else {fatalError("encode")}

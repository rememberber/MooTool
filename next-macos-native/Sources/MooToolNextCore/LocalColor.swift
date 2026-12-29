import Foundation

/// A canonical 8-bit sRGB color, independent of the device color space.
public struct LocalColor: Equatable, Sendable {
    public let red, green, blue: UInt8
    public init(red: UInt8, green: UInt8, blue: UInt8) {
        self.red=red;self.green=green;self.blue=blue
    }
    public init?(hex:String){
        var raw=hex.trimmingCharacters(in:.whitespacesAndNewlines)
        if raw.hasPrefix("#"){raw.removeFirst()}
        guard raw.utf8.count==raw.count,raw.utf8.allSatisfy({(48...57).contains($0)||(65...70).contains($0)||(97...102).contains($0)}) else{return nil}
        if raw.count==3{raw=raw.map{String(repeating:String($0),count:2)}.joined()}
        guard raw.count==6,let value=UInt32(raw,radix:16) else{return nil}
        self.init(red:UInt8((value>>16)&255),green:UInt8((value>>8)&255),blue:UInt8(value&255))
    }
    public init?(red:Double,green:Double,blue:Double){
        guard red.isFinite,green.isFinite,blue.isFinite else{return nil}
        func component(_ n:Double)->UInt8{UInt8((min(1,max(0,n))*255).rounded())}
        self.init(red:component(red),green:component(green),blue:component(blue))
    }
    public var hex:String{String(format:"#%02X%02X%02X",Int(red),Int(green),Int(blue))}
    public var normalized:(Double,Double,Double){(Double(red)/255,Double(green)/255,Double(blue)/255)}
    public var luminance:Double{
        func linear(_ value:Double)->Double{value<=0.04045 ? value/12.92 : pow((value+0.055)/1.055,2.4)}
        let (r,g,b)=normalized
        return 0.2126*linear(r)+0.7152*linear(g)+0.0722*linear(b)
    }
    public var blackContrast:Double{(luminance+0.05)/0.05}
    public var whiteContrast:Double{1.05/(luminance+0.05)}
    public var prefersBlack:Bool{blackContrast>=whiteContrast}
    public var bestContrast:Double{max(blackContrast,whiteContrast)}
    public var hsl:(Double,Double,Double){
        let (r,g,b)=normalized
        let high=max(r,g,b),low=min(r,g,b),delta=high-low,light=(high+low)/2
        var hue=0.0
        if delta>0 {hue=high==r ? ((g-b)/delta).truncatingRemainder(dividingBy:6) : high==g ? (b-r)/delta+2 : (r-g)/delta+4;hue *= 60;if hue<0{hue += 360}}
        return (hue,delta==0 ? 0 : delta/(1-abs(2*light-1)),light)
    }
}

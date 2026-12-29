import Foundation

/// Bounded exact integer conversion, independent of binary floating point.
/// Little-endian base-1e9 limbs keep every intermediate in UInt64.
public struct RadixInteger {
    private static let limbBase:UInt64=1_000_000_000
    private var limbs:[UInt32]=[0]
    private let negative:Bool
    public init(_ raw:String,radix:Int,language:AppLanguage=AppLocalization.preferredLanguage())throws{
        func invalid()->ToolError{ToolError(AppLocalization.string("calculator.error.largeInteger",language:language))}
        guard (2...36).contains(radix) else{throw invalid()}
        var text=raw.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !text.isEmpty,text.utf8.count<=2051 else{throw invalid()}
        let minus=text.first=="-"
        if minus || text.first=="+"{text.removeFirst()}
        if radix==16 && text.lowercased().hasPrefix("0x"){text.removeFirst(2)}
        if radix==2 && text.lowercased().hasPrefix("0b"){text.removeFirst(2)}
        if radix==8 && text.lowercased().hasPrefix("0o"){text.removeFirst(2)}
        guard !text.isEmpty,text.utf8.count<=2048 else{throw invalid()}
        negative=minus
        for byte in text.utf8{
            let digit:Int
            switch byte{case 48...57:digit=Int(byte-48);case 65...90:digit=Int(byte-65)+10;case 97...122:digit=Int(byte-97)+10;default:throw invalid()}
            guard digit<radix else{throw invalid()}
            var carry=UInt64(digit)
            for i in limbs.indices{
                let part=UInt64(limbs[i])*UInt64(radix)+carry
                limbs[i]=UInt32(part%Self.limbBase);carry=part/Self.limbBase
            }
            if carry>0{limbs.append(UInt32(carry))}
            guard limbs.count<=400 else{throw invalid()}
        }
    }
    public func rendered(radix:Int)throws->String{
        guard (2...36).contains(radix) else{throw ToolError("Unsupported radix")}
        if limbs.count==1 && limbs[0]==0{return "0"}
        let sign=negative ? "-" : ""
        if radix==10{
            let high=String(limbs.last!)
            return sign+high+limbs.dropLast().reversed().map{String(format:"%09u",$0)}.joined()
        }
        var copy=limbs, digits=[UInt8](),symbols=Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".utf8)
        while !(copy.count==1 && copy[0]==0){
            var remainder:UInt64=0
            for i in copy.indices.reversed(){
                let part=remainder*Self.limbBase+UInt64(copy[i])
                copy[i]=UInt32(part/UInt64(radix));remainder=part%UInt64(radix)
            }
            while copy.count>1 && copy.last==0{copy.removeLast()}
            digits.append(symbols[Int(remainder)])
            guard digits.count<=16384 else{throw ToolError("Radix output exceeds bound")}
        }
        return sign+String(decoding:digits.reversed(),as:UTF8.self)
    }
}

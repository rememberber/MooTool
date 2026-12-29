import Foundation
import CryptoKit

/// Independent Native update trust; only the public verification root is packaged.
/// An empty root disables real network and installer operations.
public enum NativeSignedUpdate {
    private static let rootHex="ee26b20b364009761c5bd1dfad2d9072746fb34fafd1ae1943795b5d95495945"
    public static let registry=URL(string:"https://github.com/rememberber/MooTool/releases/download/next-macos-native-updater/signed-release.json")!
    private static let base="https://github.com/rememberber/MooTool/releases/download/"
    public static let maximumEnvelope=64*1024
    public static let maximumAsset=256*1024*1024
    public enum Arch:String,Codable,CaseIterable,Sendable{case arm64,x86_64}
    public struct Version:Comparable,Equatable,Sendable{
        public let text:String
        private let values:[UInt32]
        public init(_ text:String)throws{
            guard text.utf8.count<=32 else{throw ToolError("Invalid stable version.")}
            let parts=text.split(separator:".",omittingEmptySubsequences:false)
            guard parts.count==3,parts.allSatisfy({ !$0.isEmpty && ($0.count==1 || $0.first != "0") && $0.utf8.allSatisfy{(48...57).contains($0)} }),
                  let a=UInt32(parts[0]),let b=UInt32(parts[1]),let c=UInt32(parts[2])else{throw ToolError("Invalid stable version.")}
            self.text=text;values=[a,b,c]
        }
        public static func <(lhs:Version,rhs:Version)->Bool{lhs.values.lexicographicallyPrecedes(rhs.values)}
    }
    public struct Asset:Codable,Equatable,Sendable{
        public let platform:String,arch:Arch,kind:String,name:String,size:Int,sha256:String,sha512:String
        public init(arch:Arch,version:Version,size:Int,sha256:String,sha512:String){
            platform="macos";self.arch=arch;kind="app_zip";name=NativeSignedUpdate.assetName(version,arch:arch);self.size=size
            self.sha256=sha256;self.sha512=sha512
        }
    }
    public struct Manifest:Codable,Sendable{
        public let schema:Int,product:String,bundle_id:String,channel:String,version:String,issued_at:Int64,expires_at:Int64,notes:String,assets:[Asset]
        public init(version:Version,issuedAt:Int64,expiresAt:Int64,notes:String,assets:[Asset]){
            schema=1;product=Product.id;bundle_id=Product.bundleID;channel="stable";self.version=version.text;issued_at=issuedAt;expires_at=expiresAt;self.notes=notes;self.assets=assets
        }
    }
    private struct Envelope:Decodable{let payload:String,signature:String}
    public struct Verified:Sendable{
        public let manifest:Manifest,asset:Asset,version:Version,rawEnvelope:Data
        public var url:URL {URL(string:base+"next-macos-native-v"+version.text+"/"+asset.name)!}
    }
    public static func assetName(_ version:Version,arch:Arch)->String{
        "MooTool-Next-macOS-Native-\(version.text)-mac-\(arch.rawValue).zip"
    }
    private static func hex(_ text:String,bytes:Int)throws->Data{
        let values=Array(text.utf8)
        guard values.count==bytes*2,values.allSatisfy({(48...57).contains($0)||(97...102).contains($0)})else{throw ToolError("Invalid canonical hex.")}
        func n(_ x:UInt8)->UInt8{x<=57 ? x-48:x-87}
        return Data(stride(from:0,to:values.count,by:2).map{n(values[$0])*16+n(values[$0+1])})
    }
    public static var configured:Bool{
        guard let root=try? hex(rootHex,bytes:32),root.contains(where:{$0 != 0})else{return false}
        return (try? Curve25519.Signing.PublicKey(rawRepresentation:root)) != nil
    }
    public static func verifyProduction(_ raw:Data,installed:Version,highest:Version?,arch:Arch,now:Int64)throws->Verified{
        guard configured else{throw ToolError("Independent Native production trust root is not configured.")}
        return try verify(raw,root:hex(rootHex,bytes:32),installed:installed,highest:highest,arch:arch,now:now)
    }
    static func verify(_ raw:Data,root:Data,installed:Version,highest:Version?,arch:Arch,now:Int64)throws->Verified{
        guard !raw.isEmpty,raw.count<=maximumEnvelope,root.count==32,root.contains(where:{$0 != 0}),
              now>0,now<Int64.max-300 else{throw ToolError("Invalid signed envelope bounds.")}
        let envelopeObject=try strictObject(raw,keys:["payload","signature"])
        _=envelopeObject
        let envelope=try JSONDecoder().decode(Envelope.self,from:raw)
        guard let payload=Data(base64Encoded:envelope.payload),!payload.isEmpty,payload.count<=maximumEnvelope/2,
              payload.base64EncodedString()==envelope.payload else{throw ToolError("Invalid signed payload encoding.")}
        let signature=try hex(envelope.signature,bytes:64),publicKey=try Curve25519.Signing.PublicKey(rawRepresentation:root)
        guard publicKey.isValidSignature(signature,for:payload)else{throw ToolError("Untrusted Native update signature.")}
        let object=try strictObject(payload,keys:["schema","product","bundle_id","channel","version","issued_at","expires_at","notes","assets"])
        guard let entries=object["assets"] as? [[String:Any]],entries.count==Arch.allCases.count,
              entries.allSatisfy({Set($0.keys)==Set(["platform","arch","kind","name","size","sha256","sha512"])})else{throw ToolError("Invalid Native asset schema.")}
        let manifest=try JSONDecoder().decode(Manifest.self,from:payload),version=try Version(manifest.version)
        guard manifest.schema==1,manifest.product==Product.id,manifest.bundle_id==Product.bundleID,manifest.channel=="stable",
              version>=installed,highest.map({version >= $0}) ?? true,
              manifest.issued_at>0,manifest.issued_at<=now+300,manifest.expires_at>now,manifest.expires_at>manifest.issued_at,
              manifest.expires_at-manifest.issued_at<=366*86400,manifest.notes.utf8.count<=8192 else{throw ToolError("Native release identity, lifetime or version rejected.")}
        var seen=Set<Arch>()
        for asset in manifest.assets{
            guard asset.platform=="macos",asset.kind=="app_zip",seen.insert(asset.arch).inserted,
                  asset.name==assetName(version,arch:asset.arch),(1...maximumAsset).contains(asset.size)else{throw ToolError("Invalid or duplicate Native package.")}
            _=try hex(asset.sha256,bytes:32);_=try hex(asset.sha512,bytes:64)
        }
        guard let asset=manifest.assets.first(where:{$0.arch==arch})else{throw ToolError("No verified Native package for this architecture.")}
        return Verified(manifest:manifest,asset:asset,version:version,rawEnvelope:raw)
    }
    private static func strictObject(_ raw:Data,keys:Set<String>)throws->[String:Any]{
        var scanner=StrictKeyScanner(raw)
        try scanner.scan()
        guard let object=try JSONSerialization.jsonObject(with:raw) as? [String:Any],Set(object.keys)==keys else{throw ToolError("Unknown or missing signed JSON keys.")}
        return object
    }
    /// JSONSerialization/JSONDecoder can collapse repeated keys. Reject them
    /// before schema decoding, including keys differing only by JSON escapes.
    private struct StrictKeyScanner{
        let bytes:[UInt8];var i=0,tokens=0
        init(_ data:Data){bytes=Array(data)}
        func invalid()->ToolError{ToolError("Malformed or ambiguous signed JSON.")}
        mutating func ws(){while i<bytes.count && [9,10,13,32].contains(bytes[i]){i+=1}}
        mutating func consume(_ c:UInt8)->Bool{ws();guard i<bytes.count,bytes[i]==c else{return false};i+=1;return true}
        mutating func string()throws->String{
            ws();let start=i;guard consume(34)else{throw invalid()}
            var escaped=false
            while i<bytes.count{
                let c=bytes[i];i+=1
                if escaped{escaped=false;continue}
                if c==92{escaped=true;continue}
                if c==34{
                    guard let decoded=try JSONSerialization.jsonObject(with:Data(bytes[start..<i]),options:[.fragmentsAllowed]) as? String else{throw invalid()}
                    return decoded
                }
                if c<32{throw invalid()}
            }
            throw invalid()
        }
        mutating func value(_ depth:Int)throws{
            tokens+=1;guard depth<=24,tokens<=4096 else{throw invalid()};ws()
            guard i<bytes.count else{throw invalid()}
            if consume(123){
                var keys=Set<String>()
                if consume(125){return}
                repeat{
                    let key=try string()
                    guard keys.insert(key).inserted,consume(58)else{throw invalid()}
                    try value(depth+1)
                }while consume(44)
                guard consume(125)else{throw invalid()}
            }else if consume(91){
                if consume(93){return}
                repeat{try value(depth+1)}while consume(44)
                guard consume(93)else{throw invalid()}
            }else if bytes[i]==34{_=try string()}
            else{
                let start=i
                while i<bytes.count && ![9,10,13,32,44,93,125].contains(bytes[i]){i+=1}
                guard i>start else{throw invalid()}
            }
        }
        mutating func scan()throws{try value(0);ws();guard i==bytes.count else{throw invalid()}}
    }
}

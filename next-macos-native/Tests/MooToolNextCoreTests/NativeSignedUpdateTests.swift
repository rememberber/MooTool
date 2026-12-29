import XCTest
import Foundation
import CryptoKit
@testable import MooToolNextCore

final class NativeSignedUpdateTests:XCTestCase{
    private func hex(_ data:Data)->String{data.map{String(format:"%02x",$0)}.joined()}
    func testIndependentSignatureBothArchitecturesAndRejection()throws{
        let key=Curve25519.Signing.PrivateKey(),other=Curve25519.Signing.PrivateKey()
        let payload=Data("synthetic package only".utf8),v=try NativeSignedUpdate.Version("1.0.0"),old=try NativeSignedUpdate.Version("0.9.0")
        let assets=NativeSignedUpdate.Arch.allCases.map{NativeSignedUpdate.Asset(arch:$0,version:v,size:payload.count,sha256:hex(Data(SHA256.hash(data:payload))),sha512:hex(Data(SHA512.hash(data:payload))))}
        let manifest=NativeSignedUpdate.Manifest(version:v,issuedAt:1000,expiresAt:2000,notes:"Synthetic",assets:assets)
        let bytes=try JSONEncoder().encode(manifest)
        func signed(_ body:Data,key signer:Curve25519.Signing.PrivateKey=key)throws->Data{
            try JSONSerialization.data(withJSONObject:["payload":body.base64EncodedString(),"signature":hex(try signer.signature(for:body))])
        }
        func verify(_ raw:Data,arch:NativeSignedUpdate.Arch = .arm64,root:Data=key.publicKey.rawRepresentation,highest:NativeSignedUpdate.Version?=nil,now:Int64=1500)throws->NativeSignedUpdate.Verified{
            try NativeSignedUpdate.verify(raw,root:root,installed:old,highest:highest,arch:arch,now:now)
        }
        let envelope=try signed(bytes)
        for arch in NativeSignedUpdate.Arch.allCases{
            let result=try verify(envelope,arch:arch)
            XCTAssertEqual(result.asset.arch,arch);XCTAssertEqual(result.version,v)
            XCTAssertEqual(result.url.absoluteString,"https://github.com/rememberber/MooTool/releases/download/next-macos-native-v1.0.0/"+result.asset.name)
        }
        XCTAssertThrowsError(try verify(envelope,root:other.publicKey.rawRepresentation))
        XCTAssertThrowsError(try verify(envelope,highest:.init("1.0.1")))
        XCTAssertThrowsError(try verify(envelope,now:2000))
        XCTAssertThrowsError(try verify(envelope,now:600))
        XCTAssertThrowsError(try NativeSignedUpdate.Version("01.0.0"))
        var dict=try XCTUnwrap(JSONSerialization.jsonObject(with:bytes) as? [String:Any])
        dict["product"]="other";XCTAssertThrowsError(try verify(signed(JSONSerialization.data(withJSONObject:dict))))
        dict["product"]=Product.id;dict["extra"]=true;XCTAssertThrowsError(try verify(signed(JSONSerialization.data(withJSONObject:dict))))
        dict.removeValue(forKey:"extra")
        var entries=try XCTUnwrap(dict["assets"] as? [[String:Any]]);entries[0]["name"]="arbitrary.zip";dict["assets"]=entries
        XCTAssertThrowsError(try verify(signed(JSONSerialization.data(withJSONObject:dict))))
        let duplicate=Data((String(decoding:bytes,as:UTF8.self).dropLast()+",\"pro\\u0064uct\":\"next-macos-native\"}").utf8)
        XCTAssertThrowsError(try verify(signed(duplicate)))
        XCTAssertTrue(NativeSignedUpdate.configured, "Stable candidate must carry an independent production verification root")
        XCTAssertThrowsError(try NativeSignedUpdate.verifyProduction(envelope,installed:old,highest:nil,arch:.arm64,now:1500))
    }
    func testWatermarkPersistsAndRejectsRollbackAndLinks()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:parent,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:parent)}
        let profile=parent.appendingPathComponent("profile"),key=Curve25519.Signing.PrivateKey()
        func verified(_ version:String)throws->NativeSignedUpdate.Verified{
            let v=try NativeSignedUpdate.Version(version),payload=Data("fixture".utf8)
            let assets=NativeSignedUpdate.Arch.allCases.map{NativeSignedUpdate.Asset(arch:$0,version:v,size:payload.count,sha256:hex(Data(SHA256.hash(data:payload))),sha512:hex(Data(SHA512.hash(data:payload))))}
            let bytes=try JSONEncoder().encode(NativeSignedUpdate.Manifest(version:v,issuedAt:1000,expiresAt:2000,notes:"",assets:assets))
            let raw=try JSONSerialization.data(withJSONObject:["payload":bytes.base64EncodedString(),"signature":hex(try key.signature(for:bytes))])
            return try NativeSignedUpdate.verify(raw,root:key.publicKey.rawRepresentation,installed:.init("0.9.0"),highest:nil,arch:.arm64,now:1500)
        }
        do{
            let lock=try WorkspaceLease(directory:profile)
            XCTAssertNil(try lock.highestAcceptedUpdate())
            try lock.acceptVerifiedUpdate(verified("1.0.0"))
            try lock.acceptVerifiedUpdate(verified("1.1.0"))
            XCTAssertThrowsError(try lock.acceptVerifiedUpdate(verified("1.0.0")))
        }
        let watermark=parent.appendingPathComponent(".profile.native-update-highwater")
        XCTAssertEqual(try String(contentsOf:watermark,encoding:.utf8),"1.1.0")
        do{
            let lock=try WorkspaceLease(directory:profile)
            XCTAssertEqual(try lock.highestAcceptedUpdate()?.text,"1.1.0")
            try lock.acceptVerifiedUpdate(verified("1.1.0"))
            let pending=try WorkspaceRestore.prepare(WorkspaceSnapshot(),lease:lock)
            try WorkspaceRestore.commit(pending,lease:lock)
            XCTAssertFalse(lock.isCurrent())
        }
        do{
            let lock=try WorkspaceLease(directory:profile)
            XCTAssertEqual(try lock.highestAcceptedUpdate()?.text,"1.1.0")
            XCTAssertThrowsError(try lock.acceptVerifiedUpdate(verified("1.0.0")))
        }
        try FileManager.default.removeItem(at:watermark)
        let sentinel=parent.appendingPathComponent("sentinel")
        try Data("1.0.0".utf8).write(to:sentinel)
        try FileManager.default.createSymbolicLink(at:watermark,withDestinationURL:sentinel)
        let lock=try WorkspaceLease(directory:profile)
        XCTAssertThrowsError(try lock.highestAcceptedUpdate())
        XCTAssertThrowsError(try lock.acceptVerifiedUpdate(verified("1.2.0")))
        XCTAssertEqual(try String(contentsOf:sentinel,encoding:.utf8),"1.0.0")
    }
}

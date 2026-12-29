import XCTest
import Foundation
import CryptoKit
import Darwin
@testable import MooToolNextCore

final class NativeUpdateHandoffPlanTests:XCTestCase{
    func testSignedPlanExactPrivateDownloadAndSubstitutionRejection()throws{
        let root=URL(fileURLWithPath:"/private/tmp",isDirectory:true).appendingPathComponent("native-plan-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700]);defer{try? FileManager.default.removeItem(at:root)}
        let profile=root.appendingPathComponent("profile",isDirectory:true),stage=root.appendingPathComponent(".profile.native-download-"+UUID().uuidString,isDirectory:true)
        for d in [profile,stage]{try FileManager.default.createDirectory(at:d,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
        let key=Curve25519.Signing.PrivateKey(),old=try NativeSignedUpdate.Version("0.13.0"),target=try NativeSignedUpdate.Version("0.14.0"),bytes=Data("Not executable: synthetic archive fixture".utf8)
        func hex(_ data:Data)->String{data.map{String(format:"%02x",$0)}.joined()}
        let assets=NativeSignedUpdate.Arch.allCases.map{NativeSignedUpdate.Asset(arch:$0,version:target,size:bytes.count,sha256:hex(Data(SHA256.hash(data:bytes))),sha512:hex(Data(SHA512.hash(data:bytes))))}
        let body=try JSONEncoder().encode(NativeSignedUpdate.Manifest(version:target,issuedAt:1000,expiresAt:2000,notes:"synthetic",assets:assets))
        let raw=try JSONSerialization.data(withJSONObject:["payload":body.base64EncodedString(),"signature":hex(try key.signature(for:body))])
        let checked=try NativeSignedUpdate.verify(raw,root:key.publicKey.rawRepresentation,installed:old,highest:nil,arch:.arm64,now:1500)
        let archive=stage.appendingPathComponent(checked.asset.name);try bytes.write(to:archive);try FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:archive.path)
        // Pure fixture identity; no real process is inspected or signaled.
        let fake=NativeUpdateProcessIdentity(pid:123,birth:.init(seconds:123,microseconds:0,uid:getuid()),path:"/synthetic/old.app/Contents/MacOS/MooToolNextNative",device:1,inode:1)
        let nonce=try NativeUpdateHandoffPlan.newNonce();XCTAssertNotEqual(nonce,try NativeUpdateHandoffPlan.newNonce())
        func plan(leaf:String=stage.lastPathComponent,nonce:String=nonce,envelope:Data=raw,version:String=target.text,asset:String=checked.asset.name)->NativeUpdateHandoffPlan{
            .init(schema:1,product:Product.id,nonce:nonce,origin:fake,installedVersion:old.text,targetVersion:version,helperLeaf:".native-old-helper-"+UUID().uuidString,helperSHA256:String(repeating:"b",count:64),downloadLeaf:leaf,archiveName:asset,rawEnvelope:envelope)
        }
        let valid=plan(),encoded=try JSONEncoder().encode(valid)
        XCTAssertLessThan(encoded.count,NativeUpdateHandoffFrames.maximum)
        XCTAssertEqual(try JSONDecoder().decode(NativeUpdateHandoffPlan.self,from:encoded),valid)
        XCTAssertEqual(try valid.verifiedArchive(profile:profile,verified:checked),bytes)
        XCTAssertThrowsError(try plan(leaf:"../escape").verifiedArchive(profile:profile,verified:checked))
        XCTAssertThrowsError(try plan(nonce:"bad").verifiedArchive(profile:profile,verified:checked))
        XCTAssertThrowsError(try plan(envelope:Data("tampered".utf8)).verifiedArchive(profile:profile,verified:checked))
        XCTAssertThrowsError(try plan(version:old.text).verifiedArchive(profile:profile,verified:checked))
        XCTAssertThrowsError(try plan(asset:"foreign.zip").verifiedArchive(profile:profile,verified:checked))
        if !NativeSignedUpdate.configured{XCTAssertThrowsError(try valid.validateCurrentProductionHelper())}
        let symlink=root.appendingPathComponent(".profile.native-download-"+UUID().uuidString)
        try FileManager.default.createSymbolicLink(at:symlink,withDestinationURL:stage)
        XCTAssertThrowsError(try plan(leaf:symlink.lastPathComponent).verifiedArchive(profile:profile,verified:checked))
        try FileManager.default.setAttributes([.posixPermissions:0o644],ofItemAtPath:archive.path)
        XCTAssertThrowsError(try valid.verifiedArchive(profile:profile,verified:checked))
        try FileManager.default.setAttributes([.posixPermissions:0o600],ofItemAtPath:archive.path)
        try Data(repeating:0,count:bytes.count).write(to:archive)
        XCTAssertThrowsError(try valid.verifiedArchive(profile:profile,verified:checked))
    }
}

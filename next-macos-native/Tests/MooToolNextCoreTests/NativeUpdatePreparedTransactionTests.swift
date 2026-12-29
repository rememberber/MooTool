import XCTest
import Foundation
import CryptoKit
@testable import MooToolNextCore

final class NativeUpdatePreparedTransactionTests:XCTestCase{
    func testActualTwoSealedAppsAndCompleteProfileTrialRollback()throws{
        guard let oldPath=ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_PREPARED_OLD_APP"],let zipPath=ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_SYNTHETIC_ZIP"]else{throw XCTSkip("Explicit local synthetic sealed old/candidate packages required")}
        let root=URL(fileURLWithPath:"/private/tmp",isDirectory:true).appendingPathComponent("native-prepared-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700]);defer{try? FileManager.default.removeItem(at:root)}
        let active=root.appendingPathComponent("Native fixture.app",isDirectory:true),profile=root.appendingPathComponent("workspace",isDirectory:true)
        try FileManager.default.copyItem(at:URL(fileURLWithPath:oldPath),to:active)
        let old=try NativeUpdateInstalledBundle.inspect(app:active,version:.init("0.12.0")),target=try NativeSignedUpdate.Version("0.13.0")
        let archive=try Data(contentsOf:URL(fileURLWithPath:zipPath)),key=Curve25519.Signing.PrivateKey()
        func hex(_ data:Data)->String{data.map{String(format:"%02x",$0)}.joined()}
        let assets=NativeSignedUpdate.Arch.allCases.map{NativeSignedUpdate.Asset(arch:$0,version:target,size:archive.count,sha256:hex(Data(SHA256.hash(data:archive))),sha512:hex(Data(SHA512.hash(data:archive))))}
        let raw=try JSONEncoder().encode(NativeSignedUpdate.Manifest(version:target,issuedAt:1000,expiresAt:2000,notes:"synthetic",assets:assets))
        let envelope=try JSONSerialization.data(withJSONObject:["payload":raw.base64EncodedString(),"signature":hex(try key.signature(for:raw))])
        #if arch(arm64)
        let arch=NativeSignedUpdate.Arch.arm64
        #else
        let arch=NativeSignedUpdate.Arch.x86_64
        #endif
        let verified=try NativeSignedUpdate.verify(envelope,root:key.publicKey.rawRepresentation,installed:old.version,highest:nil,arch:arch,now:1500)
        let original=Data("Original unknown profile bytes".utf8);var journal:URL!,candidate:URL!,retained:URL!
        do{
            let lease=try WorkspaceLease(directory:profile)
            try original.write(to:profile.appendingPathComponent("unknown.bin"))
            let prepared=try NativeUpdatePreparedTransaction.prepare(old:old,verified:verified,archive:archive,lease:lease)
            journal=prepared.transaction.journal;candidate=prepared.candidate.app;retained=prepared.profile.candidate
            XCTAssertEqual(try NativeUpdateInstalledBundle.inspect(app:active,version:old.version).version,old.version)
            XCTAssertEqual(try Data(contentsOf:profile.appendingPathComponent("unknown.bin")),original)
            try prepared.exchangeForTrial(lease:lease);try prepared.validateExchangedCandidate()
            XCTAssertEqual(try NativeUpdateInstalledBundle.inspect(app:active,version:target).version,target)
            XCTAssertEqual(try Data(contentsOf:retained.appendingPathComponent("unknown.bin")),original)
            try Data("Failed trial retained".utf8).write(to:profile.appendingPathComponent("unknown.bin"))
        }
        do{
            let lock=try WorkspaceLease(directory:profile),tx=try NativeUpdateTransaction(journal:journal,lease:lock)
            try tx.rollbackStoppedCandidate(lease:lock)
            XCTAssertEqual(try tx.decision(),.rolledBack)
            XCTAssertEqual(try NativeUpdateInstalledBundle.inspect(app:active,version:old.version).version,old.version)
            XCTAssertEqual(try NativeUpdateInstalledBundle.inspect(app:candidate,version:target).version,target)
            XCTAssertEqual(try Data(contentsOf:profile.appendingPathComponent("unknown.bin")),original)
            XCTAssertEqual(try Data(contentsOf:retained.appendingPathComponent("unknown.bin")),Data("Failed trial retained".utf8))
        }
    }
}

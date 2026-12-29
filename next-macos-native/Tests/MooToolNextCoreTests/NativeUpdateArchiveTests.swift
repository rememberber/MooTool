import XCTest
import Foundation
import CryptoKit
@testable import MooToolNextCore

final class NativeUpdateArchiveTests:XCTestCase{
    private let root="MooTool Next Native.app/Contents/"
    private struct Record{let name:String,body:Data,mode:UInt16;init(_ n:String,_ b:Data=Data("fixture".utf8),_ m:UInt16=0o100644){name=n;body=b;mode=m}}
    private var standard:[Record]{[
        Record(root+"Info.plist"),Record(root+"_CodeSignature/CodeResources"),
        Record(root+"MacOS/MooToolNextNative",Data("thin fake".utf8),0o100755),
        Record(root+"MacOS/MooToolJSONWorker",Data("thin fake".utf8),0o100755)
    ]}
    private func zip(_ records:[Record])->Data{
        func w16(_ n:UInt16)->Data{Data([UInt8(truncatingIfNeeded:n),UInt8(truncatingIfNeeded:n>>8)])}
        func w32(_ n:UInt32)->Data{w16(UInt16(truncatingIfNeeded:n))+w16(UInt16(truncatingIfNeeded:n>>16))}
        var local=Data(),central=Data()
        for record in records{
            let n=Data(record.name.utf8),b=record.body,c=NativeUpdateArchive.crc(b),count=UInt32(b.count),offset=UInt32(local.count)
            for field in [w32(0x04034b50),w16(20),w16(0x0800),w16(0),w32(0),w32(c),w32(count),w32(count),w16(UInt16(n.count)),w16(0),n,b]{local.append(field)}
            for field in [w32(0x02014b50),w16(0x0314),w16(20),w16(0x0800),w16(0),w32(0),w32(c),w32(count),w32(count)]{central.append(field)}
            for field in [w16(UInt16(n.count)),w16(0),w16(0),w16(0),w16(0),w32(UInt32(record.mode)<<16),w32(offset),n]{central.append(field)}
        }
        var result=local+central
        for field in [w32(0x06054b50),w16(0),w16(0),w16(UInt16(records.count)),w16(UInt16(records.count)),w32(UInt32(central.count)),w32(UInt32(local.count)),w16(0)]{result.append(field)}
        return result
    }
    func testCanonicalStoredEntriesAndAmbiguousZipRejection()throws{
        let valid=zip(standard)
        XCTAssertEqual(try NativeUpdateArchive.inspect(valid).count,4)
        for record in [
            Record(root+"../escape"),Record(root+"Resources/../../escape"),Record("/absolute"),
            Record(root+"MacOS/Extra",Data(),0o100755),Record(root+"Link",Data("target".utf8),0o120777),
            Record(root+"Info.plist"),Record(root+"INFO.PLIST"),Record(root+"MacOS"),Record(root+"macos/new"),
            Record(root+"bad\\path"),Record(root+"bad:path"),Record(root+"bad\npath")
        ]{XCTAssertThrowsError(try NativeUpdateArchive.inspect(zip(standard+[record])),record.name)}
        var malformed=valid;malformed[8]=8
        XCTAssertThrowsError(try NativeUpdateArchive.inspect(malformed)) // local compressed mismatch
        var corrupt=valid;corrupt[30+standard[0].name.utf8.count] ^= 1
        XCTAssertThrowsError(try NativeUpdateArchive.inspect(corrupt))
        XCTAssertThrowsError(try NativeUpdateArchive.inspect(valid+Data([0])))
        XCTAssertThrowsError(try NativeUpdateArchive.inspect(zip(Array(standard.dropLast()))))
    }
    private func asset(_ data:Data)throws->NativeSignedUpdate.Asset{
        let h256=SHA256.hash(data:data).map{String(format:"%02x",$0)}.joined(),h512=SHA512.hash(data:data).map{String(format:"%02x",$0)}.joined()
        return try NativeSignedUpdate.Asset(arch:.arm64,version:.init("0.13.0"),size:data.count,sha256:h256,sha512:h512)
    }
    func testDescriptorSnapshotRejectsTamperAndSymlink()throws{
        let bytes=zip(standard),a=try asset(bytes),root=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer{try? FileManager.default.removeItem(at:root)}
        let file=root.appendingPathComponent("asset.zip"),link=root.appendingPathComponent("link.zip")
        try bytes.write(to:file)
        XCTAssertEqual(try NativeUpdateArchive.verifiedBytes(file:file,asset:a),bytes)
        try FileManager.default.createSymbolicLink(at:link,withDestinationURL:file)
        XCTAssertThrowsError(try NativeUpdateArchive.verifiedBytes(file:link,asset:a))
        var changed=bytes;changed[10]^=1;try changed.write(to:file)
        XCTAssertThrowsError(try NativeUpdateArchive.verifiedBytes(file:file,asset:a))
    }
    func testRealLocallySealedCanonicalZipIfProvided()throws{
        guard let path=ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_SYNTHETIC_ZIP"] else{throw XCTSkip("Explicit local package fixture not provided")}
        let file=URL(fileURLWithPath:path)
        guard file.path.hasPrefix("/tmp/mootool-native-") || file.path.hasPrefix("/private/tmp/mootool-native-") else{throw ToolError("Isolated fixture path required")}
        let bytes=try Data(contentsOf:file),a=try asset(bytes)
        let verified=try NativeUpdateArchive.verifiedBytes(file:file,asset:a)
        let records=try NativeUpdateArchive.inspect(verified)
        XCTAssertGreaterThan(records.count,12)
        XCTAssertEqual(Set(records.filter{$0.mode==0o755}.map{$0.path}),NativeUpdateArchive.executablePaths)
        let stage=FileManager.default.temporaryDirectory.appendingPathComponent("native-zip-extract-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:stage,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:stage)}
        let version=try NativeSignedUpdate.Version(ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_SYNTHETIC_VERSION"] ?? "0.13.0")
        #if arch(arm64)
        let architecture=NativeSignedUpdate.Arch.arm64
        #else
        let architecture=NativeSignedUpdate.Arch.x86_64
        #endif
        let app=try NativeUpdateArchive.extractAndVerify(verified,stage:stage,version:version,arch:architecture)
        XCTAssertTrue(FileManager.default.fileExists(atPath:app.path))
        XCTAssertThrowsError(try NativeUpdateArchive.extractAndVerify(verified,stage:stage,version:version,arch:architecture))
    }
}

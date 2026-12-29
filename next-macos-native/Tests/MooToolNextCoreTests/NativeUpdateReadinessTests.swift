import XCTest
import Foundation
@testable import MooToolNextCore

final class NativeUpdateReadinessTests:XCTestCase{
    func testActualChildReceiptRequiresMatchingChallengeAndLivePID()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-ready-"+UUID().uuidString)
        let profile=parent.appendingPathComponent("profile"),ready=parent.appendingPathComponent("ready")
        defer{try? FileManager.default.removeItem(at:parent)}
        let lease=try WorkspaceLease(directory:profile)
        try FileManager.default.createDirectory(at:ready,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        let version=try NativeSignedUpdate.Version("1.0.0"),challenge=try NativeUpdateReadiness.Challenge.create(version:version,transaction:UUID())
        XCTAssertNotEqual(challenge.nonce,try NativeUpdateReadiness.Challenge.create(version:version,transaction:UUID()).nonce)
        XCTAssertNil(try NativeUpdateReadiness.read(ready,challenge:challenge,expectedPID:getpid(),childIsStillRunning:{true}))
        XCTAssertThrowsError(try NativeUpdateReadiness.signal(challenge,directory:ready,lease:lease,painted:false,version:version))
        // Independent real process; it writes only synthetic receipt in the
        // private fixture and stays alive until the test stops/reaps it.
        let child=Process();child.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
        let encoded=try JSONEncoder().encode(challenge).base64EncodedString()
        child.arguments=["-c","import os,sys,json,base64,time; challenge=json.loads(base64.b64decode(sys.argv[1])); fd=os.open(sys.argv[2],os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600); os.write(fd,json.dumps({'challenge':challenge,'pid':os.getpid()}).encode()); os.fsync(fd);os.close(fd);time.sleep(20)",encoded,ready.appendingPathComponent("ready.json").path]
        child.environment=ProcessRunner.isolatedEnvironment(directory:parent,explicit:[:])
        try child.run();defer{if child.isRunning{child.terminate();child.waitUntilExit()}}
        let deadline=Date().addingTimeInterval(4)
        while !FileManager.default.fileExists(atPath:ready.appendingPathComponent("ready.json").path) && child.isRunning && Date()<deadline{Thread.sleep(forTimeInterval:0.025)}
        // The file may be visible just before the child flushes; await its
        // bounded complete record, not merely file existence.
        var verified:NativeUpdateReadiness.Verified?
        while verified==nil && Date()<deadline{
            verified=try? NativeUpdateReadiness.read(ready,challenge:challenge,expectedPID:child.processIdentifier,childIsStillRunning:{child.isRunning})
            if verified==nil{Thread.sleep(forTimeInterval:0.025)}
        }
        XCTAssertEqual(verified?.pid,child.processIdentifier)
        XCTAssertThrowsError(try NativeUpdateReadiness.read(ready,challenge:.create(version:version,transaction:UUID()),expectedPID:child.processIdentifier,childIsStillRunning:{child.isRunning}))
        XCTAssertThrowsError(try NativeUpdateReadiness.read(ready,challenge:challenge,expectedPID:getpid(),childIsStillRunning:{true}))
        child.terminate();child.waitUntilExit()
        XCTAssertThrowsError(try NativeUpdateReadiness.read(ready,challenge:challenge,expectedPID:child.processIdentifier,childIsStillRunning:{child.isRunning}))
    }
    func testExclusiveSignalAndSymlinkRefuse()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-ready-"+UUID().uuidString),profile=parent.appendingPathComponent("profile"),ready=parent.appendingPathComponent("ready")
        defer{try? FileManager.default.removeItem(at:parent)}
        let lease=try WorkspaceLease(directory:profile)
        try FileManager.default.createDirectory(at:ready,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        let version=try NativeSignedUpdate.Version("1.0.0"),challenge=try NativeUpdateReadiness.Challenge.create(version:version,transaction:UUID())
        XCTAssertThrowsError(try NativeUpdateReadiness.signal(challenge,directory:ready,lease:lease,painted:true,version:.init("2.0.0")))
        try NativeUpdateReadiness.signal(challenge,directory:ready,lease:lease,painted:true,version:version)
        XCTAssertThrowsError(try NativeUpdateReadiness.signal(challenge,directory:ready,lease:lease,painted:true,version:version))
        XCTAssertNotNil(try NativeUpdateReadiness.read(ready,challenge:challenge,expectedPID:getpid(),childIsStillRunning:{true}))
        let proof=ready.appendingPathComponent("ready.json"),sentinel=parent.appendingPathComponent("sentinel")
        try FileManager.default.moveItem(at:proof,to:sentinel);try FileManager.default.createSymbolicLink(at:proof,withDestinationURL:sentinel)
        XCTAssertThrowsError(try NativeUpdateReadiness.read(ready,challenge:challenge,expectedPID:getpid(),childIsStillRunning:{true}))
        XCTAssertThrowsError(try NativeUpdateReadiness.signal(challenge,directory:ready,lease:lease,painted:true,version:version))
    }
}

import XCTest
import Foundation
import Darwin
@testable import MooToolNextCore

final class WorkspaceLeaseTests:XCTestCase{
    func testSameWorkspaceExclusiveAndRelease()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-lock-"+UUID().uuidString)
        let root=parent.appendingPathComponent("profile")
        defer{try? FileManager.default.removeItem(at:parent)}
        var first:WorkspaceLease?=try WorkspaceLease(directory:root)
        XCTAssertNotNil(first)
        XCTAssertThrowsError(try WorkspaceLease(directory:root))
        first=nil
        let next=try WorkspaceLease(directory:root)
        withExtendedLifetime(next){XCTAssertTrue(FileManager.default.fileExists(atPath:WorkspaceLease.lockURL(for:root).path))}
    }
    func testActualSecondProcessCannotAcquireLease()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-lock-process-"+UUID().uuidString)
        let root=parent.appendingPathComponent("profile")
        defer{try? FileManager.default.removeItem(at:parent)}
        var lease:WorkspaceLease?=try WorkspaceLease(directory:root)
        XCTAssertNotNil(lease)
        func check()throws->Int32{
            let child=Process();child.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
            child.arguments=["-c","import os,fcntl,sys; fd=os.open(sys.argv[1],os.O_RDWR|os.O_NOFOLLOW);\ntry: fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)\nexcept BlockingIOError: sys.exit(7)\nsys.exit(0)",WorkspaceLease.lockURL(for:root).path]
            child.environment=["PATH":"/usr/bin:/bin","HOME":root.path,"CFFIXED_USER_HOME":root.path,"TMPDIR":root.path]
            child.currentDirectoryURL=root;child.standardOutput=FileHandle.nullDevice;child.standardError=FileHandle.nullDevice
            try child.run();let deadline=Date().addingTimeInterval(10)
            while child.isRunning && Date()<deadline {Thread.sleep(forTimeInterval:0.01)}
            if child.isRunning{kill(child.processIdentifier,SIGKILL);child.waitUntilExit();throw ToolError("Synthetic lease child timed out")}
            child.waitUntilExit();return child.terminationStatus
        }
        XCTAssertEqual(try check(),7)
        lease=nil
        XCTAssertEqual(try check(),0)
    }
    func testSiblingLockSurvivesAtomicRootExchangeAndInvalidatesOldIdentity()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-exchange-"+UUID().uuidString)
        let root=parent.appendingPathComponent("profile"),candidate=parent.appendingPathComponent("candidate")
        defer{try? FileManager.default.removeItem(at:parent)}
        var lease:WorkspaceLease?=try WorkspaceLease(directory:root)
        XCTAssertTrue(lease?.isCurrent()==true)
        try FileManager.default.createDirectory(at:candidate,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        XCTAssertEqual(renameatx_np(AT_FDCWD,root.path,AT_FDCWD,candidate.path,UInt32(RENAME_SWAP)),0)
        XCTAssertFalse(lease?.isCurrent()==true)
        XCTAssertThrowsError(try WorkspaceLease(directory:root))
        lease=nil
        let replacement=try WorkspaceLease(directory:root)
        XCTAssertTrue(replacement.isCurrent())
    }
    func testLockRejectsSymlinkAndNonregularSnapshot()throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-lock-"+UUID().uuidString)
        let root=parent.appendingPathComponent("profile")
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        defer{try? FileManager.default.removeItem(at:parent)}
        let original=root.appendingPathComponent("original.json")
        let bytes=try WorkspaceRepository.encode(WorkspaceSnapshot())
        try bytes.write(to:original)
        let lock=WorkspaceLease.lockURL(for:root)
        try FileManager.default.createSymbolicLink(at:lock,withDestinationURL:original)
        XCTAssertThrowsError(try WorkspaceLease(directory:root))
        let repo=WorkspaceRepository(directory:root)
        try FileManager.default.createSymbolicLink(at:repo.file,withDestinationURL:original)
        XCTAssertThrowsError(try repo.load())
        XCTAssertThrowsError(try WorkspaceRepository.readSnapshot(at:repo.file))
        XCTAssertThrowsError(try repo.save(WorkspaceSnapshot()))
        XCTAssertEqual(try Data(contentsOf:original),bytes)
        try FileManager.default.removeItem(at:repo.file)
        XCTAssertEqual(mkfifo(repo.file.path,0o600),0)
        XCTAssertThrowsError(try repo.load())
        XCTAssertThrowsError(try WorkspaceRepository.readSnapshot(at:repo.file))
        XCTAssertThrowsError(try repo.save(WorkspaceSnapshot()))
        try FileManager.default.removeItem(at:repo.file)
        var first=WorkspaceSnapshot();first.selectedTool="json";try repo.save(first)
        XCTAssertEqual(try repo.load().selectedTool,"json")
        var next=first;next.selectedTool="quickNote";try repo.save(next)
        XCTAssertEqual(try repo.load().selectedTool,"quickNote")
        let files=try FileManager.default.contentsOfDirectory(atPath:root.path)
        XCTAssertFalse(files.contains(where:{$0.hasPrefix(".workspace-save-")}))
    }
}

import XCTest
import Foundation
import Darwin
@testable import MooToolNextCore

final class NativeUpdateTrialSupervisorTests:XCTestCase {
    func testRootGateRejectsUnconfiguredWorkerBeforeInput() throws {
        if !NativeSignedUpdate.configured {
            XCTAssertThrowsError(try NativeUpdateTrialSupervisor.runProduction())
        }
    }

    func testOnlyExactDirectChildIsStoppedAndReaped() throws {
        let root = URL(fileURLWithPath:"/private/tmp",isDirectory:true).appendingPathComponent("native-trial-stop-"+UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer { try? FileManager.default.removeItem(at:root) }
        let canon=root
        let source=canon.appendingPathComponent("child.c"),binary=canon.appendingPathComponent("trial-child")
        try Data("#include <unistd.h>\nint main(void){sleep(12);return 0;}\n".utf8).write(to:source)
        let compiler=Process();compiler.executableURL=URL(fileURLWithPath:"/usr/bin/clang")
        compiler.arguments=[source.path,"-o",binary.path];compiler.environment=ProcessRunner.isolatedEnvironment(directory:root,explicit:[:]);try compiler.run();compiler.waitUntilExit()
        XCTAssertEqual(compiler.terminationStatus,0)
        try FileManager.default.setAttributes([.posixPermissions:0o700],ofItemAtPath:binary.path)
        let child=Process(),other=Process()
        child.executableURL=binary;child.environment=ProcessRunner.isolatedEnvironment(directory:root,explicit:[:]);try child.run()
        defer { for p in [child,other] where p.isRunning { p.terminate();p.waitUntilExit() } }
        let identity=try NativeUpdateProcessIdentity.capture(pid:child.processIdentifier,expectedExecutable:binary)
        other.executableURL=binary;other.environment=ProcessRunner.isolatedEnvironment(directory:root,explicit:[:]);try other.run()
        let otherIdentity=try NativeUpdateProcessIdentity.capture(pid:other.processIdentifier,expectedExecutable:binary)
        XCTAssertThrowsError(try NativeUpdateTrialSupervisor.stopAfterDecision(child,identity:otherIdentity,grace:0))
        XCTAssertTrue(child.isRunning);XCTAssertTrue(other.isRunning)
        XCTAssertThrowsError(try NativeUpdateTrialSupervisor.stopAfterDecision(child,identity:identity,grace:11))
        try NativeUpdateTrialSupervisor.stopAfterDecision(child,identity:identity,grace:0)
        XCTAssertFalse(child.isRunning);XCTAssertTrue(other.isRunning)
        XCTAssertTrue(try otherIdentity.matchesRunningProcess())
    }
}

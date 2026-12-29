import XCTest
import Foundation
@testable import MooToolNextCore

final class NativeUpdateProcessIdentityTests:XCTestCase{
    func testActualOwnedExecutableBirthAndExit()throws{
        let root=URL(fileURLWithPath:"/private/tmp",isDirectory:true).appendingPathComponent("native-proc-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700]);defer{try? FileManager.default.removeItem(at:root)}
        let binary=root.appendingPathComponent("fixture-sleep")
        // Copying an Apple platform binary changes its valid execution
        // context. Compile a harmless private test executable instead.
        let source=root.appendingPathComponent("fixture.c")
        try Data("#include <unistd.h>\nint main(void) { sleep(8); return 0; }\n".utf8).write(to:source)
        let compiler=Process();compiler.executableURL=URL(fileURLWithPath:"/usr/bin/clang");compiler.arguments=[source.path,"-o",binary.path]
        compiler.environment=ProcessRunner.isolatedEnvironment(directory:root,explicit:[:]);try compiler.run();compiler.waitUntilExit()
        XCTAssertEqual(compiler.terminationStatus,0)
        try FileManager.default.setAttributes([.posixPermissions:0o700],ofItemAtPath:binary.path)
        let child=Process();child.executableURL=binary
        child.environment=ProcessRunner.isolatedEnvironment(directory:root,explicit:[:]);try child.run()
        defer{if child.isRunning{child.terminate();child.waitUntilExit()}}
        let identity=try NativeUpdateProcessIdentity.capture(pid:child.processIdentifier,expectedExecutable:binary)
        XCTAssertTrue(try identity.matchesRunningProcess())
        XCTAssertThrowsError(try NativeUpdateProcessIdentity.capture(pid:child.processIdentifier,expectedExecutable:URL(fileURLWithPath:"/bin/sleep")))
        XCTAssertThrowsError(try identity.waitForOriginalExit(timeout:0.08))
        XCTAssertTrue(child.isRunning)
        child.terminate();child.waitUntilExit()
        try identity.waitForOriginalExit(timeout:2)
        XCTAssertFalse(try identity.matchesRunningProcess())
    }
}

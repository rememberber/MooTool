import XCTest
import Foundation
import Darwin
@testable import MooToolNextCore

final class NativeUpdateHandoffFramesTests:XCTestCase{
    func testActualChildPreparedThenExplicitCommit()throws{
        let input=Pipe(),output=Pipe(),child=Process()
        child.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
        let script="""
        import sys,struct,json,os,time
        def read():
          h=sys.stdin.buffer.read(4)
          if len(h)!=4: raise SystemExit(7)
          n=struct.unpack('>I',h)[0]; b=sys.stdin.buffer.read(n)
          if len(b)!=n: raise SystemExit(8)
          return json.loads(b)
        def write(a):
          b=json.dumps(a).encode(); sys.stdout.buffer.write(struct.pack('>I',len(b))+b);sys.stdout.buffer.flush()
        # Reproduce a cold interpreter/runner delay before the fixture is ready.
        time.sleep(3.25)
        write({'fixture':'ready'})
        p=read(); assert len(p['nonce'])==64 and len(p['payload'])==70_000
        write({'schema':1,'product':'next-macos-native','nonce':p['nonce'],'kind':'prepared'})
        c=read();assert c=={'schema':1,'product':'next-macos-native','nonce':p['nonce'],'kind':'commit'}
        write({'schema':1,'product':'next-macos-native','nonce':p['nonce'],'kind':'commit'})
        """
        child.arguments=["-c",script];child.standardInput=input;child.standardOutput=output
        child.environment=["PATH":"/usr/bin:/bin","PYTHONNOUSERSITE":"1"];try child.run();defer{if child.isRunning{child.terminate();child.waitUntilExit()}}
        try input.fileHandleForReading.close();try output.fileHandleForWriting.close()
        // Fixture readiness is deliberately not the production prepared frame. The
        // test's cold Python start must not consume the actual pipe exchange budget.
        // The explicit nonce-bound prepared/commit exchange and production
        // deadlines remain unchanged; the separate timeout rejection test stays strict.
        let startup=try NativeUpdateHandoffFrames.readFrame(output.fileHandleForReading.fileDescriptor,timeout:30)
        XCTAssertEqual(try JSONDecoder().decode([String:String].self,from:startup),["fixture":"ready"])
        let nonce=String(repeating:"b",count:64),payload=try JSONEncoder().encode(["nonce":nonce,"payload":String(repeating:"x",count:70_000)])
        try NativeUpdateHandoffFrames.writeFrame(input.fileHandleForWriting.fileDescriptor,bytes:payload,timeout:10)
        try NativeUpdateHandoffFrames.readControl(output.fileHandleForReading.fileDescriptor,expected:.prepared,nonce:nonce,timeout:10)
        XCTAssertTrue(child.isRunning)
        try NativeUpdateHandoffFrames.writeControl(input.fileHandleForWriting.fileDescriptor,kind:.commit,nonce:nonce,timeout:10)
        try NativeUpdateHandoffFrames.readControl(output.fileHandleForReading.fileDescriptor,expected:.commit,nonce:nonce,timeout:10)
        child.waitUntilExit();XCTAssertEqual(child.terminationStatus,0)
    }
    func testProductionUnconfiguredHelperRejectsBeforeReadingPipe()throws{
        guard !NativeSignedUpdate.configured else{throw XCTSkip("Production trust subsequently configured; do not inspect input or live paths")}
        let input=Pipe(),output=Pipe(),start=ProcessInfo.processInfo.systemUptime
        XCTAssertThrowsError(try NativeUpdateCommittedHandoff.receive(input:input.fileHandleForReading.fileDescriptor,output:output.fileHandleForWriting.fileDescriptor))
        XCTAssertLessThan(ProcessInfo.processInfo.systemUptime-start,1)
    }
    func testBoundedDeadlineCancelOversizeAndWrongNonce()throws{
        let pipe=Pipe(),r=pipe.fileHandleForReading.fileDescriptor,w=pipe.fileHandleForWriting.fileDescriptor
        XCTAssertThrowsError(try NativeUpdateHandoffFrames.readFrame(r,timeout:0.05))
        let nonce=String(repeating:"b",count:64)
        try NativeUpdateHandoffFrames.writeControl(w,kind:.prepared,nonce:nonce,timeout:1)
        XCTAssertThrowsError(try NativeUpdateHandoffFrames.readControl(r,expected:.prepared,nonce:String(repeating:"a",count:64),timeout:1))
        XCTAssertThrowsError(try NativeUpdateHandoffFrames.writeFrame(w,bytes:Data(count:NativeUpdateHandoffFrames.maximum+1),timeout:1))
        try pipe.fileHandleForWriting.write(contentsOf:Data([0,2,0,1]))
        XCTAssertThrowsError(try NativeUpdateHandoffFrames.readFrame(r,timeout:1))
        try pipe.fileHandleForWriting.close();XCTAssertThrowsError(try NativeUpdateHandoffFrames.readFrame(r,timeout:1))
        let closed=Pipe();try closed.fileHandleForReading.close()
        XCTAssertThrowsError(try NativeUpdateHandoffFrames.writeControl(closed.fileHandleForWriting.fileDescriptor,kind:.commit,nonce:nonce,timeout:1))
    }
}

import XCTest
@testable import MooToolNextCore
final class RegexWorkerTests:XCTestCase{
    func testRealWorkerMatchReplaceAndLimits()async throws{
        let match=try await PDFWorker.regex(.init(input:"🌍 hello@world.dev",pattern:#"(\w+)@([\w.]+)"#,language:.enUS))
        XCTAssertTrue(match.contains("world.dev") && match.contains("utf16Offset"))
        let replacement=try await PDFWorker.regex(.init(input:"abc123",pattern:"(?<letters>[a-z]+)(?<digits>[0-9]+)",replacement:"$2-$1",language:.enUS))
        XCTAssertEqual(replacement,"123-abc")
        let noMatch=try await PDFWorker.regex(.init(input:"abc",pattern:"[0-9]+",language:.enUS))
        XCTAssertEqual((try JSONSerialization.jsonObject(with:Data(noMatch.utf8)) as? [Any])?.count,0)
        do{_ = try await PDFWorker.regex(.init(input:"abc",pattern:"[",language:.enUS));XCTFail("Invalid pattern accepted")}catch{}
        let slow=PDFWorker.RegexRequest(input:String(repeating:"a",count:256_000)+"b",pattern:"(a+)+$",language:.enUS)
        let started=ProcessInfo.processInfo.systemUptime
        do{_ = try await PDFWorker.regex(slow,timeout:0.1);XCTFail("Slow expression not bounded")}catch{}
        XCTAssertLessThan(ProcessInfo.processInfo.systemUptime-started,2)
        let work=Task{try await PDFWorker.regex(slow)}
        work.cancel()
        do{_ = try await work.value;XCTFail("Cancelled regex completed")}catch is CancellationError{}catch{XCTFail("Unexpected cancellation: \(error)")}
        do{_ = try await PDFWorker.regex(.init(input:"abc",pattern:"a",flags:"x",language:.enUS));XCTFail("Unknown flags accepted")}catch{}
    }
}

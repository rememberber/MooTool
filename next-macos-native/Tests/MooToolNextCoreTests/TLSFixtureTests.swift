import XCTest
import Foundation
@testable import MooToolNextCore

final class TLSFixtureTests: XCTestCase {
    func testUntrustedLocalTLSRefusedBeforeRequest() async throws {
        guard let url = ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TLS_FIXTURE_URL"] else {
            throw XCTSkip("Use scripts/check-http-tls.sh to run the isolated TLS fixture.")
        }
        guard let parsed=URL(string:url),let origin=try? NativeHTTPOrigin(parsed),origin.literalLoopback,origin.scheme=="https" else {
            throw ToolError("Only a synthetic literal loopback TLS fixture is permitted.")
        }
        let request=try NetworkServices.request(method:"GET",url:url,headers:"Authorization: Bearer synthetic-fixture-only",body:"")
        do {
            _=try await NetworkServices.send(request,followRedirects:false)
            XCTFail("Untrusted TLS certificate was accepted")
        } catch { XCTAssertTrue(error.localizedDescription.contains("TLS")) }
    }
}

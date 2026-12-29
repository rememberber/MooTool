import XCTest
import Foundation
import CryptoKit
import Darwin
@testable import MooToolNextCore

private final class UpdateFixtureServer:@unchecked Sendable{
    let listener:Int32,base:URL
    init()throws{
        let s=socket(AF_INET,SOCK_STREAM,0);guard s>=0 else{throw ToolError("Cannot create fixture")}
        var a=sockaddr_in();a.sin_len=UInt8(MemoryLayout<sockaddr_in>.size);a.sin_family=sa_family_t(AF_INET);a.sin_addr.s_addr=inet_addr("127.0.0.1")
        guard withUnsafePointer(to:&a,{$0.withMemoryRebound(to:sockaddr.self,capacity:1){Darwin.bind(s,$0,socklen_t(MemoryLayout<sockaddr_in>.size))}})==0,listen(s,4)==0 else{close(s);throw ToolError("Cannot bind fixture")}
        var n=socklen_t(MemoryLayout<sockaddr_in>.size)
        _=withUnsafeMutablePointer(to:&a,{$0.withMemoryRebound(to:sockaddr.self,capacity:1){getsockname(s,$0,&n)}})
        listener=s;base=URL(string:"http://127.0.0.1:\(UInt16(bigEndian:a.sin_port))")!
    }
    deinit{close(listener)}
    func serve(_ responses:[Data])throws->[String]{
        var requests=[String]()
        for response in responses {
            var p=pollfd(fd:listener,events:Int16(POLLIN),revents:0)
            guard poll(&p,1,5000)>0 else{throw ToolError("Fixture accept timeout")}
            let c=accept(listener,nil,nil);guard c>=0 else{throw ToolError("Fixture accept failed")};defer{close(c)}
            var timeout=timeval(tv_sec:3,tv_usec:0),s:Int32=1
            setsockopt(c,SOL_SOCKET,SO_RCVTIMEO,&timeout,socklen_t(MemoryLayout<timeval>.size));setsockopt(c,SOL_SOCKET,SO_NOSIGPIPE,&s,socklen_t(MemoryLayout<Int32>.size))
            var request=Data(),b=[UInt8](repeating:0,count:4096)
            while request.count<8192 && request.range(of:Data("\r\n\r\n".utf8))==nil {
                let n=read(c,&b,b.count);guard n>0 else{throw ToolError("Fixture read failed")};request.append(contentsOf:b.prefix(n))
            }
            requests.append(String(decoding:request,as:UTF8.self))
            response.withUnsafeBytes{raw in
                var sent=0
                while sent<raw.count{
                    let n=write(c,raw.baseAddress!.advanced(by:sent),raw.count-sent);if n<=0{break};sent+=n
                }
            }
        }
        return requests
    }
    static func ok(_ body:Data,length:Int?=nil)->Data{
        Data("HTTP/1.1 200 OK\r\nContent-Length: \(length ?? body.count)\r\nConnection: close\r\n\r\n".utf8)+body
    }
}
final class NativeUpdateTransportTests:XCTestCase{
    private func hex<D:Digest>(_ d:D)->String{d.map{String(format:"%02x",$0)}.joined()}
    private func signed(_ payload:Data)throws->NativeSignedUpdate.Verified{
        let key=Curve25519.Signing.PrivateKey(),version=try NativeSignedUpdate.Version("1.0.0")
        let assets=NativeSignedUpdate.Arch.allCases.map{NativeSignedUpdate.Asset(arch:$0,version:version,size:payload.count,sha256:hex(SHA256.hash(data:payload)),sha512:hex(SHA512.hash(data:payload)))}
        let raw=try JSONEncoder().encode(NativeSignedUpdate.Manifest(version:version,issuedAt:1000,expiresAt:2000,notes:"Synthetic",assets:assets))
        let envelope=try JSONSerialization.data(withJSONObject:["payload":raw.base64EncodedString(),"signature":key.signature(for:raw).map{String(format:"%02x",$0)}.joined()])
        return try NativeSignedUpdate.verify(envelope,root:key.publicKey.rawRepresentation,installed:.init("0.9.0"),highest:nil,arch:.arm64,now:1500)
    }
    func testActualLoopbackRedirectAndDualHashPrivateStage()async throws{
        let fixture=try UpdateFixtureServer(),payload=Data((0..<170000).map{UInt8($0%251)}),checked=try signed(payload)
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-download-test-"+UUID().uuidString,isDirectory:true)
        defer{try? FileManager.default.removeItem(at:parent)}
        let lease=try WorkspaceLease(directory:parent.appendingPathComponent("profile"))
        let redirect=Data("HTTP/1.1 302 Found\r\nLocation: /asset\r\nSet-Cookie: fixture=no; Path=/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8)
        let server=Task.detached{try fixture.serve([redirect,UpdateFixtureServer.ok(payload)])}
        var progress=[Int]()
        let result=try await NativeUpdateTransport.download(checked,lease:lease,origin:.fixture(fixture.base.appendingPathComponent("redirect"))){n,_ in progress.append(n)}
        let requests=try await server.value
        XCTAssertEqual(requests.count,2);XCTAssertTrue(requests[1].hasPrefix("GET /asset "))
        XCTAssertFalse(requests[1].lowercased().contains("cookie:"))
        XCTAssertEqual(try Data(contentsOf:result.file),payload)
        XCTAssertEqual(result.sha256,checked.asset.sha256);XCTAssertEqual(result.sha512,checked.asset.sha512)
        XCTAssertEqual(progress.last,payload.count);XCTAssertGreaterThan(progress.count,1)
        XCTAssertEqual(try lease.highestAcceptedUpdate()?.text,"1.0.0")
        let attrs=try FileManager.default.attributesOfItem(atPath:result.file.path)
        XCTAssertEqual((attrs[.posixPermissions] as? NSNumber)?.intValue,0o600)
    }
    func testTamperedTruncatedOversizedRedirectAndCancelledLeaveNoStage()async throws{
        let parent=FileManager.default.temporaryDirectory.appendingPathComponent("native-download-reject-"+UUID().uuidString,isDirectory:true)
        defer{try? FileManager.default.removeItem(at:parent)}
        let lease=try WorkspaceLease(directory:parent.appendingPathComponent("profile")),payload=Data(repeating:17,count:200),checked=try signed(payload)
        let cross=Data("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8)
        let overChunked=Data("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\nC9\r\n".utf8)+Data(repeating:17,count:201)+Data("\r\n0\r\n\r\n".utf8)
        for response in [UpdateFixtureServer.ok(Data(repeating:18,count:200)),UpdateFixtureServer.ok(payload,length:201),UpdateFixtureServer.ok(payload.prefix(100),length:200),cross,overChunked]{
            let fixture=try UpdateFixtureServer(),server=Task.detached{try fixture.serve([response])}
            do{_ = try await NativeUpdateTransport.download(checked,lease:lease,origin:.fixture(fixture.base));XCTFail("Untrusted response accepted")}
            catch{}
            _=try await server.value
            let names=try FileManager.default.contentsOfDirectory(atPath:parent.path)
            XCTAssertFalse(names.contains(where:{$0.contains(".native-download-")}))
        }
        let fixture=try UpdateFixtureServer()
        let task=Task {try await NativeUpdateTransport.download(checked,lease:lease,origin:.fixture(fixture.base))}
        task.cancel()
        do{_ = try await task.value;XCTFail("Cancelled") }catch{}
        XCTAssertFalse(try FileManager.default.contentsOfDirectory(atPath:parent.path).contains(where:{$0.contains(".native-download-")}))
        // Never contact the real update registry in a unit test after a production
        // root is pinned. Fixture tests above remain real HTTP with isolated data;
        // the production verifier separately refuses the synthetic signing root.
        if !NativeSignedUpdate.configured {
            do{_ = try await NativeUpdateTransport.checkProduction(lease:lease,installed:.init("0.9.0"),arch:.arm64);XCTFail("Empty trust root")}
            catch{XCTAssertFalse(NativeSignedUpdate.configured)}
        }
    }
    func testMetadataLimitsAndOriginPolicy()async throws{
        let fixture=try UpdateFixtureServer(),metadata=Data("synthetic metadata".utf8)
        let server=Task.detached{try fixture.serve([UpdateFixtureServer.ok(metadata)])}
        let actual=try await NativeUpdateTransport.metadata(.fixture(fixture.base));XCTAssertEqual(actual,metadata)
        _=try await server.value
        let bigFixture=try UpdateFixtureServer(),big=Data(repeating:0,count:NativeSignedUpdate.maximumEnvelope+1)
        let bigServer=Task.detached{try bigFixture.serve([UpdateFixtureServer.ok(big)])}
        do{_ = try await NativeUpdateTransport.metadata(.fixture(bigFixture.base));XCTFail("Oversized metadata")}
        catch{}
        _=try await bigServer.value
        let production=NativeUpdateOrigin.production(NativeSignedUpdate.registry)
        XCTAssertTrue(production.allowed(NativeSignedUpdate.registry))
        XCTAssertTrue(production.allowed(URL(string:"https://release-assets.githubusercontent.com/fixture?token=synthetic")!))
        for bad in ["http://github.com/","https://github.com/other","https://github.com.evil.invalid/","https://user@objects.githubusercontent.com/a","https://objects.githubusercontent.com:444/a","https://objects.githubusercontent.com/a#fragment"]{
            XCTAssertFalse(production.allowed(URL(string:bad)!))
        }
    }
}

import Foundation
import CryptoKit
import Darwin
import CFNetwork

/// A verified artifact is an inert private file. This stage neither unpacks
/// nor launches it; the later installation gate must reverify it again.
public struct NativeDownloadedUpdate:Sendable {
    public let file:URL
    public let version:NativeSignedUpdate.Version
    public let sha256:String,sha512:String
}
enum NativeUpdateOrigin:Sendable {
    case production(URL)
    // Only the internal test entry point can instantiate a loopback origin.
    case fixture(URL)
    var initial:URL{switch self{case .production(let url),.fixture(let url):return url}}
    func allowed(_ url:URL)->Bool{
        guard url.user==nil,url.password==nil,url.fragment==nil else{return false}
        switch self{
        case .production(let initial):
            if url==initial{return url.scheme=="https" && url.host=="github.com" && url.port==nil && url.query==nil}
            return url.scheme=="https" && url.port==nil && ["release-assets.githubusercontent.com","objects.githubusercontent.com"].contains(url.host ?? "")
        case .fixture(let initial):
            return url.scheme=="http" && url.host=="127.0.0.1" && url.port==initial.port
        }
    }
    var fixture:Bool{if case .fixture=self{return true};return false}
}
private final class NativeUpdateRedirect:NSObject,URLSessionTaskDelegate,@unchecked Sendable {
    let origin:NativeUpdateOrigin
    private let lock=NSLock()
    private var hops=0
    init(_ origin:NativeUpdateOrigin){self.origin=origin}
    func urlSession(_ session:URLSession,task:URLSessionTask,willPerformHTTPRedirection response:HTTPURLResponse,newRequest request:URLRequest,completionHandler:@escaping(URLRequest?)->Void){
        lock.lock();defer{lock.unlock()}
        guard hops<3,let url=request.url,origin.allowed(url),request.httpMethod=="GET" else{completionHandler(nil);return}
        hops+=1
        // Rebuild rather than forwarding sensitive or server-supplied headers.
        var clean=URLRequest(url:url);clean.httpMethod="GET";clean.setValue("identity",forHTTPHeaderField:"Accept-Encoding")
        completionHandler(clean)
    }
}
public enum NativeUpdateTransport {
    private static func hex<D:Digest>(_ hash:D)->String{hash.map{String(format:"%02x",$0)}.joined()}
    private static func fetch(_ origin:NativeUpdateOrigin,maximum:Int,exact:Int?,consume:(Data)throws->Void)async throws{
        guard origin.allowed(origin.initial),maximum>0 else{throw ToolError("Invalid Native update origin.")}
        let config=URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest=30;config.timeoutIntervalForResource=180
        config.urlCache=nil;config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpCookieStorage=nil;config.httpShouldSetCookies=false;config.urlCredentialStorage=nil
        if origin.fixture{
            config.connectionProxyDictionary=[
                kCFNetworkProxiesHTTPEnable as String:0,kCFNetworkProxiesHTTPSEnable as String:0,
                kCFNetworkProxiesSOCKSEnable as String:0,kCFNetworkProxiesProxyAutoConfigEnable as String:0,
                kCFNetworkProxiesProxyAutoDiscoveryEnable as String:0]
        }
        let session=URLSession(configuration:config,delegate:NativeUpdateRedirect(origin),delegateQueue:nil)
        defer{session.invalidateAndCancel()}
        var request=URLRequest(url:origin.initial);request.httpMethod="GET"
        request.setValue("identity",forHTTPHeaderField:"Accept-Encoding")
        do{
            try Task.checkCancellation()
            let (bytes,response)=try await session.bytes(for:request)
            guard let http=response as? HTTPURLResponse,http.statusCode==200,
                  let url=http.url,origin.allowed(url),
                  http.value(forHTTPHeaderField:"Content-Encoding").map({$0.lowercased()=="identity"}) ?? true,
                  response.expectedContentLength<0 || response.expectedContentLength<=Int64(maximum),
                  exact.map({response.expectedContentLength<0 || response.expectedContentLength==Int64($0)}) ?? true,
                  http.allHeaderFields.reduce(0,{$0+String(describing:$1.key).utf8.count+String(describing:$1.value).utf8.count})<=64*1024
            else{throw ToolError("Native update response or declared length rejected.")}
            var count=0,chunk=Data();chunk.reserveCapacity(64*1024)
            for try await byte in bytes{
                guard count<maximum else{throw ToolError("Native update exceeds signed size.")}
                chunk.append(byte);count+=1
                if chunk.count==64*1024{
                    try Task.checkCancellation();try consume(chunk);chunk.removeAll(keepingCapacity:true)
                }
            }
            try Task.checkCancellation()
            if !chunk.isEmpty{try consume(chunk)}
            guard count>0,exact.map({count==$0}) ?? true else{throw ToolError("Incomplete Native update response.")}
        }catch let error as URLError{
            if error.code == .cancelled{throw CancellationError()}
            throw ToolError("Native update connection or TLS failed (\(error.code.rawValue)).")
        }
    }
    static func metadata(_ origin:NativeUpdateOrigin)async throws->Data{
        var data=Data()
        try await fetch(origin,maximum:NativeSignedUpdate.maximumEnvelope,exact:nil){data.append($0)}
        return data
    }
    public static func checkProduction(lease:WorkspaceLease,installed:NativeSignedUpdate.Version,arch:NativeSignedUpdate.Arch)async throws->NativeSignedUpdate.Verified{
        // Never reveal/network-fetch a real registry while the root is empty.
        guard NativeSignedUpdate.configured,lease.isCurrent() else{throw ToolError("Native update trust or workspace unavailable.")}
        let raw=try await metadata(.production(NativeSignedUpdate.registry))
        let checked=try NativeSignedUpdate.verifyProduction(raw,installed:installed,highest:lease.highestAcceptedUpdate(),arch:arch,now:Int64(Date().timeIntervalSince1970))
        try lease.acceptVerifiedUpdate(checked)
        return checked
    }
    public static func downloadProduction(_ raw:Data,lease:WorkspaceLease,installed:NativeSignedUpdate.Version,arch:NativeSignedUpdate.Arch,progress:((Int,Int)->Void)?=nil)async throws->NativeDownloadedUpdate{
        let checked=try NativeSignedUpdate.verifyProduction(raw,installed:installed,highest:lease.highestAcceptedUpdate(),arch:arch,now:Int64(Date().timeIntervalSince1970))
        guard checked.version>installed else{throw ToolError("No newer Native update.")}
        return try await download(checked,lease:lease,origin:.production(checked.url),progress:progress)
    }
    static func download(_ checked:NativeSignedUpdate.Verified,lease:WorkspaceLease,origin:NativeUpdateOrigin,progress:((Int,Int)->Void)?=nil)async throws->NativeDownloadedUpdate{
        guard origin.fixture || origin.initial==checked.url else{throw ToolError("Native update asset URL mismatch.")}
        try lease.acceptVerifiedUpdate(checked)
        let stage=try lease.createUpdateStage(name:checked.asset.name)
        defer{stage.finish()}
        var sha256=SHA256(),sha512=SHA512(),count=0
        try await fetch(origin,maximum:checked.asset.size,exact:checked.asset.size){chunk in
            guard lease.isCurrent() else{throw ToolError("Workspace changed during update.")}
            try stage.write(chunk);sha256.update(data:chunk);sha512.update(data:chunk);count+=chunk.count
            progress?(count,checked.asset.size)
        }
        let h256=hex(sha256.finalize()),h512=hex(sha512.finalize())
        guard h256==checked.asset.sha256,h512==checked.asset.sha512,lease.isCurrent() else{throw ToolError("Native update hash or workspace rejected.")}
        try Task.checkCancellation()
        try stage.seal(expected:count)
        return NativeDownloadedUpdate(file:stage.file,version:checked.version,sha256:h256,sha512:h512)
    }
}
/// Descriptor anchored private staging directory. Failure removes only the
/// inode created by this instance; unexpected files/identity changes are kept.
final class NativeUpdateStage {
    private let parentFD:Int32,stageFD:Int32,handle:FileHandle,stem:String,name:String
    private let identity:WorkspaceLease.Identity
    private var retained=false,finished=false
    let file:URL
    init(parentFD:Int32,parent:URL,stem:String,name:String)throws{
        guard !name.isEmpty,name.utf8.count<=180,!name.contains("/"),name != ".",name != ".." else{throw ToolError("Invalid Native asset name.")}
        let p=dup(parentFD);guard p>=0 else{throw ToolError("Cannot anchor Native update stage.")}
        guard mkdirat(p,stem,0o700)==0 else{close(p);throw ToolError("Cannot create Native update stage.")}
        let d=openat(p,stem,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        var info=stat(),named=stat()
        guard d>=0,fstat(d,&info)==0,info.st_uid==getuid(),info.st_mode&0o077==0,
              fstatat(p,stem,&named,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(info)==WorkspaceLease.Identity(named)
        else{if d>=0{close(d)};close(p);throw ToolError("Native stage identity invalid.")}
        let fd=openat(d,name,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o600)
        guard fd>=0 else{close(d);close(p);throw ToolError("Cannot create private Native asset.")}
        self.parentFD=p;stageFD=d;handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        self.stem=stem;self.name=name;identity=WorkspaceLease.Identity(info)
        file=parent.appendingPathComponent(stem,isDirectory:true).appendingPathComponent(name)
    }
    func write(_ chunk:Data)throws{try handle.write(contentsOf:chunk)}
    func seal(expected:Int)throws{
        var f=stat(),n=stat(),d=stat()
        guard fsync(handle.fileDescriptor)==0,
              fstat(handle.fileDescriptor,&f)==0,f.st_mode&S_IFMT==S_IFREG,f.st_uid==getuid(),f.st_nlink==1,f.st_size==expected,
              fstatat(stageFD,name,&n,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(f)==WorkspaceLease.Identity(n),
              fstatat(parentFD,stem,&d,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(d)==identity,
              fsync(stageFD)==0,fsync(parentFD)==0
        else{throw ToolError("Native asset staging identity or durability failed.")}
        retained=true
    }
    func finish(){
        guard !finished else{return};finished=true
        if !retained{
            var f=stat(),n=stat(),d=stat()
            if fstat(handle.fileDescriptor,&f)==0,fstatat(stageFD,name,&n,AT_SYMLINK_NOFOLLOW)==0,
               WorkspaceLease.Identity(f)==WorkspaceLease.Identity(n){_ = unlinkat(stageFD,name,0)}
            if fstatat(parentFD,stem,&d,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(d)==identity{
                _ = unlinkat(parentFD,stem,AT_REMOVEDIR)
            }
        }
        try? handle.close();close(stageFD);close(parentFD)
    }
    deinit{finish()}
}

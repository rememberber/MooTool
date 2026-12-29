import Foundation
import Darwin
import Security

/// Metadata in the inherited old-worker pipe. No arbitrary application,
/// profile, command, archive path, environment, or key can be selected by
/// this request. The helper independently revalidates the parent's actual
/// process birth, old sealed app, private staged worker and signed archive.
/// The production root remains a separate hard gate.
struct NativeUpdateHandoffPlan:Codable,Equatable,Sendable {
    let schema:Int,product:String,nonce:String
    let origin:NativeUpdateProcessIdentity
    let installedVersion:String,targetVersion:String
    let helperLeaf:String,helperSHA256:String,downloadLeaf:String,archiveName:String
    let rawEnvelope:Data
    private static var arch:NativeSignedUpdate.Arch{
        #if arch(arm64)
        return .arm64
        #else
        return .x86_64
        #endif
    }
    private static func canonicalExisting(_ url:URL)throws->URL{
        guard url.isFileURL,let real=realpath(url.path,nil)else{throw ToolError("Cannot resolve Native handoff path.")}
        defer{free(real)}
        return URL(fileURLWithPath:String(cString:real))
    }
    private static func uuidLeaf(_ name:String,prefix:String)->Bool{
        name.hasPrefix(prefix) && UUID(uuidString:String(name.dropFirst(prefix.count))).map{prefix+$0.uuidString==name}==true
    }
    private static func digest(_ value:String)->Bool{
        value.utf8.count==64 && value.utf8.allSatisfy{(48...57).contains($0)||(97...102).contains($0)}
    }
    static func newNonce()throws->String{
        var bytes=[UInt8](repeating:0,count:32)
        guard SecRandomCopyBytes(kSecRandomDefault,bytes.count,&bytes)==errSecSuccess else{throw ToolError("Cannot create Native handoff nonce.")}
        return bytes.map{String(format:"%02x",$0)}.joined()
    }
    func validateShape(profileLeaf:String,verified:NativeSignedUpdate.Verified)throws{
        let old=try NativeSignedUpdate.Version(installedVersion),new=try NativeSignedUpdate.Version(targetVersion)
        guard schema==1,product==Product.id,Self.digest(nonce),Self.digest(helperSHA256),new>old,new==verified.version,
              rawEnvelope==verified.rawEnvelope,rawEnvelope.count<=NativeSignedUpdate.maximumEnvelope,
              Self.uuidLeaf(helperLeaf,prefix:".native-old-helper-"),
              Self.uuidLeaf(downloadLeaf,prefix:"."+profileLeaf+".native-download-"),
              archiveName==verified.asset.name,!archiveName.contains("/"),!archiveName.contains("\u{0}") else{throw ToolError("Invalid Native handoff plan identity.")}
    }
    /// Resolve only a private download directory that belongs to the exact
    /// trusted profile's parent. Validate directory and file identity before
    /// and after reading the signed bytes. The immutable bytes, not the URL,
    /// must later be supplied to candidate extraction.
    func verifiedArchive(profile:URL,verified:NativeSignedUpdate.Verified)throws->Data{
        try validateShape(profileLeaf:profile.lastPathComponent,verified:verified)
        let parent=try Self.canonicalExisting(profile.deletingLastPathComponent())
        let stage=parent.appendingPathComponent(downloadLeaf,isDirectory:true),file=stage.appendingPathComponent(archiveName)
        var p=stat(),d=stat(),f=stat(),p2=stat(),d2=stat(),f2=stat()
        guard lstat(parent.path,&p)==0,p.st_mode&S_IFMT==S_IFDIR,p.st_uid==getuid(),p.st_mode&0o022==0,
              lstat(stage.path,&d)==0,d.st_mode&S_IFMT==S_IFDIR,d.st_uid==getuid(),d.st_mode&0o077==0,
              try Self.canonicalExisting(stage).path==stage.path,
              lstat(file.path,&f)==0,f.st_mode&S_IFMT==S_IFREG,f.st_uid==getuid(),f.st_nlink==1,f.st_mode&0o077==0,f.st_size==verified.asset.size else{throw ToolError("Native handoff private archive identity rejected.")}
        let bytes=try NativeUpdateArchive.verifiedBytes(file:file,asset:verified.asset)
        guard lstat(parent.path,&p2)==0,lstat(stage.path,&d2)==0,lstat(file.path,&f2)==0,
              WorkspaceLease.Identity(p)==WorkspaceLease.Identity(p2),WorkspaceLease.Identity(d)==WorkspaceLease.Identity(d2),WorkspaceLease.Identity(f)==WorkspaceLease.Identity(f2),
              d2.st_mode&S_IFMT==S_IFDIR,d2.st_uid==getuid(),d2.st_mode&0o077==0,f2.st_mode&S_IFMT==S_IFREG,f2.st_uid==getuid(),f2.st_nlink==1,f2.st_mode&0o077==0,
              f2.st_size==f.st_size,f2.st_ctimespec.tv_sec==f.st_ctimespec.tv_sec,f2.st_ctimespec.tv_nsec==f.st_ctimespec.tv_nsec else{throw ToolError("Native handoff archive changed.")}
        return bytes
    }
    static func createProduction(installed:NativeUpdateInstalledBundle,staged:NativeUpdateInstalledBundle.StagedHelper,downloaded:NativeDownloadedUpdate,raw:Data,lease:WorkspaceLease)throws->Self{
        guard NativeSignedUpdate.configured,lease.isCurrent(),try Self.canonicalExisting(lease.activeDirectoryForUpdate).path==Self.canonicalExisting(Product.dataDirectory).path else{throw ToolError("Native restart trust or standard profile unavailable.")}
        let checked=try NativeSignedUpdate.verifyProduction(raw,installed:installed.version,highest:lease.highestAcceptedUpdate(),arch:arch,now:Int64(Date().timeIntervalSince1970))
        guard checked.version>installed.version,checked.version==downloaded.version,checked.asset.sha256==downloaded.sha256,checked.asset.sha512==downloaded.sha512 else{throw ToolError("Native signed download is not the selected update.")}
        let origin=try NativeUpdateProcessIdentity.capture(pid:getpid(),expectedExecutable:installed.main)
        let plan=Self(schema:1,product:Product.id,nonce:try newNonce(),origin:origin,installedVersion:installed.version.text,targetVersion:checked.version.text,helperLeaf:staged.directory.lastPathComponent,helperSHA256:staged.sha256,downloadLeaf:downloaded.file.deletingLastPathComponent().lastPathComponent,archiveName:downloaded.file.lastPathComponent,rawEnvelope:raw)
        let helper=try installed.verifyStagedHelper(leaf:plan.helperLeaf,expectedSHA256:plan.helperSHA256)
        guard try Self.canonicalExisting(staged.executable).path==helper.path else{throw ToolError("Native helper stage is not selected.")}
        let profile=try Self.canonicalExisting(Product.dataDirectory)
        let expected=profile.deletingLastPathComponent().appendingPathComponent(plan.downloadLeaf).appendingPathComponent(plan.archiveName)
        guard try Self.canonicalExisting(downloaded.file).path==expected.path else{throw ToolError("Native signed download is not in its exact private stage.")}
        _=try plan.verifiedArchive(profile:profile,verified:checked)
        return plan
    }
    /// Must run in the copied old helper BEFORE replying prepared. No profile
    /// writes or exchange here; the original parent's lease is still held.
    /// Re-check the durable high-water under a fresh lease after parent exit.
    func validateCurrentProductionHelper()throws->(NativeUpdateInstalledBundle,NativeSignedUpdate.Verified){
        guard NativeSignedUpdate.configured,origin.pid==getppid(),try origin.matchesRunningProcess()else{throw ToolError("Native helper parent authentication failed.")}
        let main=URL(fileURLWithPath:origin.path),app=main.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let installed=try NativeUpdateInstalledBundle.inspect(app:app,version:.init(installedVersion))
        guard installed.main.path==origin.path else{throw ToolError("Native helper parent bundle mismatch.")}
        let expected=try installed.verifyStagedHelper(leaf:helperLeaf,expectedSHA256:helperSHA256)
        _=try NativeUpdateProcessIdentity.capture(pid:getpid(),expectedExecutable:expected)
        let checked=try NativeSignedUpdate.verifyProduction(rawEnvelope,installed:installed.version,highest:nil,arch:Self.arch,now:Int64(Date().timeIntervalSince1970))
        _=try verifiedArchive(profile:Self.canonicalExisting(Product.dataDirectory),verified:checked)
        guard origin.pid==getppid(),try origin.matchesRunningProcess() else{throw ToolError("Native helper parent exited before preparation.")}
        return(installed,checked)
    }
}

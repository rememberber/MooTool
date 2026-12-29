import Foundation
import CryptoKit
import Darwin

/// A restart helper must descend only from the actual old verified bundle,
/// never a downloaded executable or an arbitrary caller-supplied command.
/// Protected/system-owned installs are manual. This stage does not exchange
/// directories, launch a helper, or access preference data.
struct NativeUpdateInstalledBundle {
    let app:URL,main:URL,worker:URL,parent:URL,version:NativeSignedUpdate.Version
    private let appID:WorkspaceLease.Identity,parentID:WorkspaceLease.Identity
    struct StagedHelper{let directory:URL,executable:URL,sha256:String}
    private static func canonical(_ path:URL)throws{
        guard path.isFileURL,let real=realpath(path.path,nil)else{throw ToolError("Native bundle path is unavailable.")}
        defer{free(real)}
        guard String(cString:real)==path.path else{throw ToolError("Native update requires a canonical, non-linked install.")}
    }
    private static func directory(_ path:URL)throws->WorkspaceLease.Identity{
        try canonical(path);var s=stat()
        guard lstat(path.path,&s)==0,s.st_mode&S_IFMT==S_IFDIR,s.st_uid==getuid(),s.st_mode&0o022==0,
              access(path.path,W_OK|X_OK)==0 else{throw ToolError("Native installation is protected; use manual update.")}
        return WorkspaceLease.Identity(s)
    }
    private static func stable(_ a:stat,_ b:stat)->Bool{
        WorkspaceLease.Identity(a)==WorkspaceLease.Identity(b) && a.st_size==b.st_size && a.st_mode==b.st_mode && a.st_uid==b.st_uid && a.st_nlink==b.st_nlink &&
        a.st_ctimespec.tv_sec==b.st_ctimespec.tv_sec && a.st_ctimespec.tv_nsec==b.st_ctimespec.tv_nsec && a.st_mtimespec.tv_sec==b.st_mtimespec.tv_sec && a.st_mtimespec.tv_nsec==b.st_mtimespec.tv_nsec
    }
    private static func readFile(_ url:URL,maximum:Int,executable:Bool=false)throws->Data{
        try canonical(url)
        let fd=open(url.path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC);guard fd>=0 else{throw ToolError("Cannot read old Native bundle file.")}
        let file=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? file.close()}
        var before=stat(),after=stat(),named=stat()
        guard fstat(fd,&before)==0,before.st_mode&S_IFMT==S_IFREG,before.st_uid==getuid(),before.st_nlink==1,before.st_mode&0o022==0,
              !executable || before.st_mode&0o111 != 0,before.st_size>0,before.st_size<=maximum else{throw ToolError("Unsafe old Native bundle file.")}
        var result=Data();result.reserveCapacity(Int(before.st_size))
        while result.count<Int(before.st_size){let chunk=try file.read(upToCount:min(65536,Int(before.st_size)-result.count)) ?? Data();guard !chunk.isEmpty else{throw ToolError("Old Native file shortened.")};result.append(chunk)}
        guard try (file.read(upToCount:1) ?? Data()).isEmpty,fstat(fd,&after)==0,lstat(url.path,&named)==0,stable(before,after),stable(before,named)else{throw ToolError("Old Native bundle file changed.")}
        return result
    }
    static func inspect(app:URL,version:NativeSignedUpdate.Version)throws->Self{
        guard app.pathExtension=="app" else{throw ToolError("Native update requires an installed .app bundle.")}
        let parent=app.deletingLastPathComponent(),pID=try directory(parent),aID=try directory(app)
        let main=app.appendingPathComponent("Contents/MacOS/MooToolNextNative"),worker=app.appendingPathComponent("Contents/MacOS/MooToolJSONWorker")
        let plist=try readFile(app.appendingPathComponent("Contents/Info.plist"),maximum:64*1024)
        guard let props=try PropertyListSerialization.propertyList(from:plist,format:nil) as? [String:Any],
              props["CFBundleIdentifier"] as? String==Product.bundleID,props["CFBundleShortVersionString"] as? String==version.text,
              props["CFBundleVersion"] as? String==version.text,props["CFBundleExecutable"] as? String=="MooToolNextNative",props["CFBundlePackageType"] as? String=="APPL"
        else{throw ToolError("Installed Native product/version rejected.")}
        _=try readFile(main,maximum:128*1024*1024,executable:true)
        _=try readFile(worker,maximum:128*1024*1024,executable:true)
        _=try ProcessRunner.runSync(executable:"/usr/bin/codesign",arguments:["--verify","--deep","--strict",app.path],timeout:30,requireSuccess:true,language:.enUS)
        guard try directory(parent)==pID,try directory(app)==aID else{throw ToolError("Installed Native bundle changed.")}
        return Self(app:app,main:main,worker:worker,parent:parent,version:version,appID:aID,parentID:pID)
    }
    func revalidate()throws{
        let current=try Self.inspect(app:app,version:version)
        guard current.appID==appID,current.parentID==parentID else{throw ToolError("Old Native bundle identity changed.")}
    }
    /// Validate an already staged helper before starting it or accepting an
    /// inherited handoff. Resolve only the exact private sibling name, then
    /// verify both old worker and staged executable bytes and code seal.
    func verifyStagedHelper(leaf:String,expectedSHA256:String)throws->URL{
        let prefix=".native-old-helper-"
        guard leaf.hasPrefix(prefix),let id=UUID(uuidString:String(leaf.dropFirst(prefix.count))),leaf==prefix+id.uuidString,
              expectedSHA256.utf8.count==64,expectedSHA256.utf8.allSatisfy({(48...57).contains($0)||(97...102).contains($0)}) else{throw ToolError("Invalid old Native helper stage identity.")}
        try revalidate()
        let stage=parent.appendingPathComponent(leaf,isDirectory:true),sid=try Self.directory(stage)
        var info=stat();guard lstat(stage.path,&info)==0,info.st_mode&0o077==0,WorkspaceLease.Identity(info)==sid else{throw ToolError("Old helper stage must be private.")}
        let exe=stage.appendingPathComponent("MooToolJSONWorker"),old=try Self.readFile(worker,maximum:128*1024*1024,executable:true),actual=try Self.readFile(exe,maximum:128*1024*1024,executable:true)
        guard old==actual,SHA256.hash(data:actual).map({String(format:"%02x",$0)}).joined()==expectedSHA256 else{throw ToolError("Old Native helper hash changed.")}
        _=try ProcessRunner.runSync(executable:"/usr/bin/codesign",arguments:["--verify","--strict",exe.path],timeout:30,requireSuccess:true,language:.enUS)
        guard try Self.directory(stage)==sid,try Self.readFile(exe,maximum:128*1024*1024,executable:true)==actual else{throw ToolError("Old Native helper changed after validation.")}
        return exe
    }
    /// Copy only the already sealed old worker into a newly exclusive private
    /// same-parent directory. No downloaded bundle executable is run here.
    func stageOldHelper()throws->StagedHelper{
        try revalidate()
        let bytes=try Self.readFile(worker,maximum:128*1024*1024,executable:true)
        let digest=SHA256.hash(data:bytes).map{String(format:"%02x",$0)}.joined()
        let pfd=open(parent.path,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);guard pfd>=0 else{throw ToolError("Cannot anchor old Native app parent.")};defer{close(pfd)}
        var parentInfo=stat();guard fstat(pfd,&parentInfo)==0,WorkspaceLease.Identity(parentInfo)==parentID else{throw ToolError("Native app parent changed.")}
        let leaf=".native-old-helper-"+UUID().uuidString
        guard mkdirat(pfd,leaf,0o700)==0 else{throw ToolError("Cannot create private old helper stage.")}
        let d=openat(pfd,leaf,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);guard d>=0 else{throw ToolError("Cannot anchor private helper stage.")};defer{close(d)}
        var info=stat(),named=stat();guard fstat(d,&info)==0,info.st_uid==getuid(),info.st_mode&0o077==0,
              fstatat(pfd,leaf,&named,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(info)==WorkspaceLease.Identity(named) else{throw ToolError("Old helper stage identity changed.")}
        let name="MooToolJSONWorker",fd=openat(d,name,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o700)
        guard fd>=0 else{throw ToolError("Cannot create exclusive old helper executable.")}
        let out=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? out.close()}
        try out.write(contentsOf:bytes)
        guard fchmod(fd,0o700)==0,fsync(fd)==0,fsync(d)==0,fsync(pfd)==0 else{throw ToolError("Cannot flush old Native helper.")}
        let stage=parent.appendingPathComponent(leaf,isDirectory:true),executable=stage.appendingPathComponent(name)
        _=try ProcessRunner.runSync(executable:"/usr/bin/codesign",arguments:["--verify","--strict",executable.path],timeout:30,requireSuccess:true,language:.enUS)
        try revalidate()
        guard try Self.readFile(worker,maximum:128*1024*1024,executable:true)==bytes,
              try Self.readFile(executable,maximum:128*1024*1024,executable:true)==bytes else{throw ToolError("Old Native helper bytes changed.")}
        return StagedHelper(directory:stage,executable:executable,sha256:digest)
    }
}

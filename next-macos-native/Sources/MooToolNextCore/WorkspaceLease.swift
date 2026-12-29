import Foundation
import Darwin

/// One stable sibling lock survives a workspace-directory atomic exchange.
/// The lock inode is never removed during release. Open descriptors remain
/// bound to the original directory identities until this lease is released.
public final class WorkspaceLease: @unchecked Sendable {
    private let parentFD:Int32,rootFD:Int32,lockFD:Int32
    private let parentURL:URL,leaf:String,lockName:String
    public static func lockURL(for directory:URL)->URL {
        let leaf=directory.standardizedFileURL.lastPathComponent
        return directory.standardizedFileURL.deletingLastPathComponent().resolvingSymlinksInPath()
            .appendingPathComponent("."+leaf+".mootool-native.lock")
    }
    private static func same(_ a:stat,_ b:stat)->Bool{a.st_dev==b.st_dev && a.st_ino==b.st_ino}
    public init(directory:URL)throws{
        guard directory.isFileURL else{throw ToolError("Workspace must be local.")}
        let canonical=directory.standardizedFileURL,leaf=canonical.lastPathComponent
        guard !leaf.isEmpty,leaf != ".",leaf != "..",leaf.utf8.count<=180,!leaf.contains("/") else{throw ToolError("Invalid workspace directory name.")}
        let parent=canonical.deletingLastPathComponent().resolvingSymlinksInPath()
        let lockName="."+leaf+".mootool-native.lock"
        try FileManager.default.createDirectory(at:parent,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        let pfd=open(parent.path,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard pfd>=0 else{throw ToolError("Cannot open workspace parent safely.")}
        var parentInfo=stat()
        // A system-owned sticky temporary parent is acceptable for isolated
        // fixtures; the lock and profile must still belong to this UID.
        guard fstat(pfd,&parentInfo)==0,
              (parentInfo.st_uid==getuid() && parentInfo.st_mode&0o022==0) ||
              (parentInfo.st_uid==0 && parentInfo.st_mode&mode_t(S_ISVTX) != 0)
        else{close(pfd);throw ToolError("Workspace parent ownership or permissions are unsafe.")}
        let lfd=openat(pfd,lockName,O_RDWR|O_CREAT|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC,0o600)
        guard lfd>=0 else{close(pfd);throw ToolError("Cannot open stable workspace lock.")}
        var lockInfo=stat(),namedLock=stat()
        guard fstat(lfd,&lockInfo)==0,lockInfo.st_mode&S_IFMT==S_IFREG,lockInfo.st_uid==getuid(),lockInfo.st_nlink==1,
              flock(lfd,LOCK_EX|LOCK_NB)==0,
              fstatat(pfd,lockName,&namedLock,AT_SYMLINK_NOFOLLOW)==0,Self.same(lockInfo,namedLock),
              fchmod(lfd,0o600)==0
        else{close(lfd);close(pfd);throw ToolError("Workspace is already open, or the lock is invalid.")}
        // Acquire the stable lock before creating/opening the profile. A
        // competing app must never create a replacement during update/restore.
        if mkdirat(pfd,leaf,0o700) != 0 && errno != EEXIST{
            close(lfd);close(pfd);throw ToolError("Cannot create workspace directory.")
        }
        let rfd=openat(pfd,leaf,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard rfd>=0 else{close(lfd);close(pfd);throw ToolError("Workspace is not a real directory.")}
        var rootInfo=stat(),namedRoot=stat()
        guard fstat(rfd,&rootInfo)==0,rootInfo.st_uid==getuid(),rootInfo.st_mode&0o022==0,
              fstatat(pfd,leaf,&namedRoot,AT_SYMLINK_NOFOLLOW)==0,Self.same(rootInfo,namedRoot)
        else{close(rfd);close(lfd);close(pfd);throw ToolError("Workspace directory ownership or identity is unsafe.")}
        parentFD=pfd;lockFD=lfd;rootFD=rfd;parentURL=parent;self.leaf=leaf;self.lockName=lockName
    }
    /// Must run before any ordinary workspace load or writable controller.
    public func requireOrdinaryStartup()throws{try NativeUpdateTransaction.requireNoPendingUpdate(lease:self)}
    public func pendingUpdateRecoveryReports()throws->[NativeUpdateRecoveryReport]{try NativeUpdateTransaction.recoveryReports(lease:self)}
    public func isCurrent()->Bool{
        var p=stat(),pn=stat(),r=stat(),rn=stat(),l=stat(),ln=stat()
        return fstat(parentFD,&p)==0 && lstat(parentURL.path,&pn)==0 && Self.same(p,pn) && pn.st_mode&S_IFMT==S_IFDIR &&
            ((p.st_uid==getuid() && p.st_mode&0o022==0) || (p.st_uid==0 && p.st_mode&mode_t(S_ISVTX) != 0)) &&
            fstat(rootFD,&r)==0 && fstatat(parentFD,leaf,&rn,AT_SYMLINK_NOFOLLOW)==0 && Self.same(r,rn) &&
            rn.st_mode&S_IFMT==S_IFDIR && rn.st_uid==getuid() && rn.st_mode&0o022==0 &&
            fstat(lockFD,&l)==0 && fstatat(parentFD,lockName,&ln,AT_SYMLINK_NOFOLLOW)==0 && Self.same(l,ln) &&
            ln.st_mode&S_IFMT==S_IFREG && ln.st_uid==getuid() && ln.st_nlink==1 && ln.st_mode&0o077==0
    }
    /// A paired update holds the same stable lock even after the profile
    /// inode is deliberately exchanged. A fresh lease is required to write
    /// into the newly active profile when the old instance exits.
    func holdsStableLock(for directory:URL)->Bool{
        guard directory.standardizedFileURL.deletingLastPathComponent().resolvingSymlinksInPath().path==parentURL.path,
              directory.standardizedFileURL.lastPathComponent==leaf else{return false}
        var p=stat(),pn=stat(),l=stat(),ln=stat()
        return fstat(parentFD,&p)==0 && lstat(parentURL.path,&pn)==0 && Self.same(p,pn) &&
            ((p.st_uid==getuid() && p.st_mode&0o022==0) || (p.st_uid==0 && p.st_mode&mode_t(S_ISVTX) != 0)) &&
            fstat(lockFD,&l)==0 && fstatat(parentFD,lockName,&ln,AT_SYMLINK_NOFOLLOW)==0 && Self.same(l,ln) &&
            ln.st_mode&S_IFMT==S_IFREG && ln.st_uid==getuid() && ln.st_nlink==1 && ln.st_mode&0o077==0
    }
    func stableLockIdentity(for directory:URL)throws->Identity{
        guard holdsStableLock(for:directory)else{throw ToolError("Workspace stable lock changed.")}
        var info=stat()
        guard fstat(lockFD,&info)==0 else{throw ToolError("Cannot identify workspace lock.")}
        return Identity(info)
    }
    struct Identity:Codable,Equatable {
        let device:Int64,inode:UInt64
        init(_ info:stat){device=Int64(info.st_dev);inode=UInt64(info.st_ino)}
    }
    struct RestoreLocation {
        let candidate:URL,journal:URL
        let original:Identity,prepared:Identity
    }
    /// Same-volume private sibling stage; the stable lease remains held.
    func createRestoreLocation()throws->RestoreLocation {try createSiblingLocation(suffix:".restore-")}
    func createUpdateProfileLocation()throws->RestoreLocation {try createSiblingLocation(suffix:".native-update-profile-")}
    var activeDirectoryForUpdate:URL{parentURL.appendingPathComponent(leaf,isDirectory:true)}
    func duplicateRootForClone()throws->Int32{
        guard isCurrent()else{throw ToolError("Workspace identity changed.")}
        let fd=openat(rootFD,".",O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);guard fd>=0 else{throw ToolError("Cannot reopen exact workspace root.")};return fd
    }
    private func createSiblingLocation(suffix:String)throws->RestoreLocation {
        guard isCurrent()else{throw ToolError("Workspace identity changed.")}
        let stem="."+leaf+suffix+UUID().uuidString
        guard mkdirat(parentFD,stem,0o700)==0 else{throw ToolError("Cannot create private restore candidate.")}
        var root=stat(),candidate=stat()
        guard fstat(rootFD,&root)==0,fstatat(parentFD,stem,&candidate,AT_SYMLINK_NOFOLLOW)==0,
              candidate.st_mode&S_IFMT==S_IFDIR,candidate.st_uid==getuid(),candidate.st_mode&0o077==0,root.st_dev==candidate.st_dev
        else{throw ToolError("Restore candidate identity invalid.")}
        return RestoreLocation(candidate:parentURL.appendingPathComponent(stem,isDirectory:true),
                               journal:parentURL.appendingPathComponent(stem+".json"),
                               original:Identity(root),prepared:Identity(candidate))
    }
    func restoreLocationIsCurrent(_ location:RestoreLocation)->Bool{
        guard isCurrent(),location.candidate.deletingLastPathComponent().path==parentURL.path,
              location.journal.deletingLastPathComponent().path==parentURL.path else{return false}
        var root=stat(),candidate=stat()
        return fstat(rootFD,&root)==0 && Identity(root)==location.original &&
            fstatat(parentFD,location.candidate.lastPathComponent,&candidate,AT_SYMLINK_NOFOLLOW)==0 &&
            candidate.st_mode&S_IFMT==S_IFDIR && candidate.st_uid==getuid() && candidate.st_mode&0o077==0 &&
            Identity(candidate)==location.prepared
    }
    func recordRestoreIntent(_ location:RestoreLocation)throws{
        guard restoreLocationIsCurrent(location)else{throw ToolError("Restore location changed.")}
        struct Journal:Codable{
            let schema:Int,product:String,root:String,candidate:String,original:Identity,prepared:Identity
        }
        let bytes=try JSONEncoder().encode(Journal(schema:1,product:Product.id,root:leaf,candidate:location.candidate.lastPathComponent,
                                                   original:location.original,prepared:location.prepared))
        let fd=openat(parentFD,location.journal.lastPathComponent,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o600)
        guard fd>=0 else{throw ToolError("Cannot persist new restore journal.")}
        let handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? handle.close()}
        try handle.write(contentsOf:bytes)
        guard fsync(fd)==0 else{throw ToolError("Cannot flush restore journal.")}
        _ = fsync(parentFD)
    }
    func exchangeRestoreLocation(_ location:RestoreLocation)throws{
        guard restoreLocationIsCurrent(location)else{throw ToolError("Restore location changed.")}
        // Direction is determined by durable old/new inode identity. A crash
        // after the exchange still leaves the entire original profile intact.
        guard renameatx_np(parentFD,leaf,parentFD,location.candidate.lastPathComponent,UInt32(RENAME_SWAP))==0
        else{throw ToolError("Restore exchange failed; original kept.")}
        _ = fsync(parentFD)
        var active=stat(),retained=stat()
        guard fstatat(parentFD,leaf,&active,AT_SYMLINK_NOFOLLOW)==0,
              fstatat(parentFD,location.candidate.lastPathComponent,&retained,AT_SYMLINK_NOFOLLOW)==0,
              Identity(active)==location.prepared,Identity(retained)==location.original else{
            throw ToolError("Restore exchange identity uncertain; both locations retained.")
        }
    }
    // Kept outside the replaceable profile: a restore cannot roll back the
    // highest version already accepted by the independent trust verifier.
    private let updateWatermarkMutex=NSLock()
    private var updateWatermarkName:String{"."+leaf+".native-update-highwater"}
    private func readUpdateWatermark()throws->(NativeSignedUpdate.Version,Identity)? {
        guard isCurrent() else{throw ToolError("Workspace update lease changed.")}
        let fd=openat(parentFD,updateWatermarkName,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
        if fd<0 && errno==ENOENT{return nil}
        guard fd>=0 else{throw ToolError("Cannot safely open Native update watermark.")}
        let handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? handle.close()}
        var a=stat(),b=stat(),named=stat()
        guard fstat(fd,&a)==0,a.st_mode&S_IFMT==S_IFREG,a.st_uid==getuid(),a.st_nlink==1,
              a.st_mode&0o077==0,(1...32).contains(a.st_size)
        else{throw ToolError("Invalid Native update watermark.")}
        let data=try handle.read(upToCount:33) ?? Data()
        guard data.count==Int(a.st_size),let value=String(data:data,encoding:.utf8),
              fstat(fd,&b)==0,Self.same(a,b),a.st_size==b.st_size,
              a.st_mtimespec.tv_sec==b.st_mtimespec.tv_sec,a.st_mtimespec.tv_nsec==b.st_mtimespec.tv_nsec,
              fstatat(parentFD,updateWatermarkName,&named,AT_SYMLINK_NOFOLLOW)==0,Self.same(a,named)
        else{throw ToolError("Native update watermark changed.")}
        return (try NativeSignedUpdate.Version(value),Identity(a))
    }
    public func highestAcceptedUpdate()throws->NativeSignedUpdate.Version?{
        updateWatermarkMutex.lock();defer{updateWatermarkMutex.unlock()}
        return try readUpdateWatermark()?.0
    }
    /// Record only an already verified manifest, before initiating its download.
    public func acceptVerifiedUpdate(_ verified:NativeSignedUpdate.Verified)throws{
        updateWatermarkMutex.lock();defer{updateWatermarkMutex.unlock()}
        let old=try readUpdateWatermark()
        if let old {
            guard verified.version>=old.0 else{throw ToolError("Native update rollback rejected.")}
            if verified.version==old.0{return}
        }
        let stage=updateWatermarkName+"."+UUID().uuidString
        let fd=openat(parentFD,stage,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o600)
        guard fd>=0 else{throw ToolError("Cannot stage Native update watermark.")}
        let handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        var ownsStage=true
        defer{try? handle.close();if ownsStage{_ = unlinkat(parentFD,stage,0)}}
        try handle.write(contentsOf:Data(verified.version.text.utf8))
        var staged=stat()
        guard fsync(fd)==0,fstat(fd,&staged)==0,isCurrent() else{throw ToolError("Cannot flush Native update watermark.")}
        let current=try readUpdateWatermark()
        guard current?.1==old?.1,current?.0==old?.0 else{throw ToolError("Native update watermark changed.")}
        let flags=old==nil ? UInt32(RENAME_EXCL):UInt32(RENAME_SWAP)
        guard renameatx_np(parentFD,stage,parentFD,updateWatermarkName,flags)==0 else{throw ToolError("Cannot commit Native update watermark.")}
        ownsStage=false
        var active=stat(),retained=stat()
        guard fstatat(parentFD,updateWatermarkName,&active,AT_SYMLINK_NOFOLLOW)==0,Self.same(active,staged)
        else{throw ToolError("Native update watermark commit uncertain; retained stage.")}
        if let old{
            guard fstatat(parentFD,stage,&retained,AT_SYMLINK_NOFOLLOW)==0,Identity(retained)==old.1
            else{throw ToolError("Native update watermark replacement uncertain; retained stage.")}
            _ = unlinkat(parentFD,stage,0)
        }
        guard fsync(parentFD)==0 else{throw ToolError("Cannot flush Native update watermark directory.")}
    }
    func createUpdateStage(name:String)throws->NativeUpdateStage{
        guard isCurrent() else{throw ToolError("Workspace update lease changed.")}
        return try NativeUpdateStage(parentFD:parentFD,parent:parentURL,stem:"."+leaf+".native-download-"+UUID().uuidString,name:name)
    }
    deinit{_ = flock(lockFD,LOCK_UN);close(lockFD);close(rootFD);close(parentFD)}
}

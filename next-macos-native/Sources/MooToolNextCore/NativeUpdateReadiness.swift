import Foundation
import Darwin
import Security

/// One-time challenge and durable readiness proof. The helper creates a
/// private directory, launches the already verified new executable and checks
/// the exact child PID, liveness and identity. A later production AppKit hook
/// must signal only after a real window frame and locked profile are ready.
/// This module has no launch/installer entry and cannot fabricate readiness.
enum NativeUpdateReadiness{
    struct Challenge:Codable,Equatable,Sendable{
        let schema:Int,product:String,version:String,nonce:String,transaction:String
        static func create(version:NativeSignedUpdate.Version,transaction:UUID)throws->Challenge{
            var bytes=[UInt8](repeating:0,count:32)
            guard SecRandomCopyBytes(kSecRandomDefault,bytes.count,&bytes)==errSecSuccess else{throw ToolError("Cannot generate Native update challenge.")}
            return Challenge(schema:1,product:Product.id,version:version.text,nonce:bytes.map{String(format:"%02x",$0)}.joined(),transaction:transaction.uuidString)
        }
        func valid()->Bool{
            schema==1 && product==Product.id && (try? NativeSignedUpdate.Version(version)) != nil &&
            nonce.utf8.count==64 && nonce.utf8.allSatisfy{(48...57).contains($0)||(97...102).contains($0)} &&
            UUID(uuidString:transaction)?.uuidString==transaction
        }
    }
    struct Receipt:Codable,Equatable{
        let challenge:Challenge,pid:Int32
    }
    struct Verified:Sendable{
        let challenge:Challenge,pid:Int32
        fileprivate init(challenge:Challenge,pid:Int32){self.challenge=challenge;self.pid=pid}
    }
    private static let leaf="ready.json"
    private static func openPrivate(_ directory:URL)throws->Int32{
        let fd=open(directory.path,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard fd>=0 else{throw ToolError("Cannot open Native readiness directory.")}
        var before=stat(),named=stat()
        guard fstat(fd,&before)==0,before.st_mode&S_IFMT==S_IFDIR,before.st_uid==getuid(),before.st_mode&0o077==0,
              lstat(directory.path,&named)==0,WorkspaceLease.Identity(before)==WorkspaceLease.Identity(named)
        else{close(fd);throw ToolError("Unsafe Native readiness directory.")}
        return fd
    }
    /// Only after the candidate independently verifies challenge, trial
    /// identity and its actual nonzero ready window using its current lease.
    static func signal(_ challenge:Challenge,directory:URL,lease:WorkspaceLease,painted:Bool,version:NativeSignedUpdate.Version)throws{
        guard challenge.valid(),version.text==challenge.version,lease.isCurrent(),painted else{throw ToolError("Native update candidate is not ready.")}
        let d=try openPrivate(directory);defer{close(d)}
        // The helper polls ready.json while the candidate paints. Publish an
        // already flushed receipt in one no-overwrite rename so it cannot
        // observe a partial JSON record, even if the child crashes mid-write.
        let staged=".ready-"+UUID().uuidString
        let fd=openat(d,staged,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o600)
        guard fd>=0 else{throw ToolError("Cannot stage Native readiness receipt.")}
        let file=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? file.close()}
        var original=stat()
        guard fstat(fd,&original)==0,original.st_mode&S_IFMT==S_IFREG,original.st_uid==getuid(),original.st_nlink==1 else{throw ToolError("Invalid Native readiness stage.")}
        defer{
            // Remove only our private stage if still present. Never remove a
            // pre-existing receipt or an unexpected replacement.
            var named=stat()
            if fstatat(d,staged,&named,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(named)==WorkspaceLease.Identity(original){_ = unlinkat(d,staged,0)}
        }
        try file.write(contentsOf:JSONEncoder().encode(Receipt(challenge:challenge,pid:getpid())))
        var named=stat()
        guard fsync(fd)==0,lease.isCurrent(),fstatat(d,staged,&named,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(named)==WorkspaceLease.Identity(original),
              renameatx_np(d,staged,d,leaf,UInt32(RENAME_EXCL))==0 else{throw ToolError("Duplicate, changed or invalid readiness receipt.")}
        guard fsync(d)==0 else{throw ToolError("Cannot flush Native readiness receipt.")}
    }
    static func read(_ directory:URL,challenge:Challenge,expectedPID:Int32,childIsStillRunning:()->Bool)throws->Verified?{
        guard challenge.valid(),expectedPID>1 else{throw ToolError("Invalid expected Native trial identity.")}
        let d=try openPrivate(directory);defer{close(d)}
        let fd=openat(d,leaf,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
        if fd<0 && errno==ENOENT{return nil}
        guard fd>=0 else{throw ToolError("Cannot read Native readiness receipt.")}
        let file=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? file.close()}
        var a=stat(),b=stat(),named=stat()
        guard fstat(fd,&a)==0,a.st_mode&S_IFMT==S_IFREG,a.st_uid==getuid(),a.st_mode&0o077==0,a.st_nlink==1,
              (1...4096).contains(a.st_size)else{throw ToolError("Invalid Native readiness receipt.")}
        let data=try file.read(upToCount:4097) ?? Data()
        guard data.count==Int(a.st_size),fstat(fd,&b)==0,WorkspaceLease.Identity(a)==WorkspaceLease.Identity(b),
              a.st_size==b.st_size,a.st_ctimespec.tv_sec==b.st_ctimespec.tv_sec,a.st_ctimespec.tv_nsec==b.st_ctimespec.tv_nsec,
              fstatat(d,leaf,&named,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(named)==WorkspaceLease.Identity(a)
        else{throw ToolError("Native readiness receipt changed.")}
        let receipt=try JSONDecoder().decode(Receipt.self,from:data)
        guard receipt.challenge==challenge,receipt.pid==expectedPID,childIsStillRunning(),kill(expectedPID,0)==0 else{throw ToolError("Native readiness identity or liveness rejected.")}
        return Verified(challenge:challenge,pid:expectedPID)
    }
}

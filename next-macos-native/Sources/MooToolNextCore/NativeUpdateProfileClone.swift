import Foundation
import Darwin
import CryptoKit

/// Updates preserve complete profile bytes (including unrecognized files),
/// unlike a portable backup import. Unknown special types or size violations
/// fail closed to manual installation; never replace or delete live data here.
enum NativeUpdateProfileClone{
    struct Prepared {
        let candidate:URL
        fileprivate let location:WorkspaceLease.RestoreLocation
        fileprivate let digest:SHA256.Digest
    }
    static func prepare(lease:WorkspaceLease)throws->Prepared{
        let live=lease.activeDirectoryForUpdate
        guard lease.isCurrent() else{throw ToolError("Native update workspace lease changed.")}
        let before=try WorkspaceRestore.fingerprint(live),location=try lease.createUpdateProfileLocation()
        let source=try lease.duplicateRootForClone();defer{close(source)}
        let target=open(location.candidate.path,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard target>=0 else{throw ToolError("Cannot open private update profile clone.")}
        defer{close(target)}
        var rootInfo=stat()
        guard fstat(target,&rootInfo)==0,WorkspaceLease.Identity(rootInfo)==location.prepared,rootInfo.st_uid==getuid(),rootInfo.st_mode&0o077==0 else{throw ToolError("Native profile clone identity changed.")}
        var entries=0,total=0
        let deadline=ProcessInfo.processInfo.systemUptime+120
        func stable(_ a:stat,_ b:stat)->Bool{
            WorkspaceLease.Identity(a)==WorkspaceLease.Identity(b) && a.st_mode==b.st_mode && a.st_size==b.st_size &&
            a.st_ctimespec.tv_sec==b.st_ctimespec.tv_sec && a.st_ctimespec.tv_nsec==b.st_ctimespec.tv_nsec &&
            a.st_mtimespec.tv_sec==b.st_mtimespec.tv_sec && a.st_mtimespec.tv_nsec==b.st_mtimespec.tv_nsec
        }
        func check()throws{
            guard lease.isCurrent(),ProcessInfo.processInfo.systemUptime<deadline else{throw ToolError("Native profile clone changed or timed out.")}
        }
        func visit(_ from:Int32,_ into:Int32,_ depth:Int)throws{
            try check()
            var original=stat()
            guard depth<=70,fstat(from,&original)==0,original.st_mode&S_IFMT==S_IFDIR,original.st_uid==getuid(),
                  original.st_mode&0o022==0,original.st_mode&0o7000==0 else{throw ToolError("Unsafe source profile directory.")}
            let duplicate=dup(from);guard duplicate>=0 else{throw ToolError("Cannot enumerate profile clone.")}
            guard let listing=fdopendir(duplicate)else{close(duplicate);throw ToolError("Cannot open profile directory stream.")}
            defer{closedir(listing)}
            var names=[String]()
            while true{
                errno=0;guard let entry=readdir(listing)else{if errno != 0{throw ToolError("Cannot enumerate source profile.")};break}
                let name=withUnsafePointer(to:&entry.pointee.d_name){pointer in
                    pointer.withMemoryRebound(to:CChar.self,capacity:Int(entry.pointee.d_namlen)+1){String(validatingUTF8:$0)}
                }
                guard let name else{throw ToolError("Invalid profile path.")}
                if name=="." || name==".."{continue}
                guard !name.contains("/"),!name.isEmpty else{throw ToolError("Invalid profile path.")}
                entries+=1;guard entries<=12000 else{throw ToolError("Profile clone exceeds entry limit.")}
                names.append(name)
            }
            for name in names.sorted(){
                try check()
                var before=stat()
                guard fstatat(from,name,&before,AT_SYMLINK_NOFOLLOW)==0,before.st_uid==getuid(),before.st_mode&0o022==0,before.st_mode&0o7000==0 else{throw ToolError("Unsafe source profile entry.")}
                let mode=before.st_mode&0o777
                if before.st_mode&S_IFMT==S_IFDIR{
                    let input=openat(from,name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
                    guard input>=0 else{throw ToolError("Cannot open profile subdirectory.")};defer{close(input)}
                    var opened=stat()
                    guard fstat(input,&opened)==0,stable(before,opened),mkdirat(into,name,0o700)==0 else{throw ToolError("Cannot safely create profile clone directory.")}
                    let output=openat(into,name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
                    guard output>=0 else{throw ToolError("Cannot open profile clone directory.")};defer{close(output)}
                    try visit(input,output,depth+1)
                    guard fchmod(output,mode)==0,fsync(output)==0 else{throw ToolError("Cannot flush profile clone directory.")}
                }else{
                    guard before.st_mode&S_IFMT==S_IFREG,before.st_nlink==1,before.st_size>=0,before.st_size<=192*1024*1024,
                          before.st_size<=384*1024*1024-total else{throw ToolError("Source profile type or size exceeds clone limits.")}
                    let input=openat(from,name,O_RDONLY|O_NONBLOCK|O_NOFOLLOW|O_CLOEXEC)
                    guard input>=0 else{throw ToolError("Cannot open bounded source profile file.")}
                    let reader=FileHandle(fileDescriptor:input,closeOnDealloc:true);defer{try? reader.close()}
                    var opened=stat(),after=stat()
                    guard fstat(input,&opened)==0,stable(before,opened)else{throw ToolError("Source profile file identity changed.")}
                    let output=openat(into,name,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o600)
                    guard output>=0 else{throw ToolError("Cannot create exclusive profile clone file.")}
                    let writer=FileHandle(fileDescriptor:output,closeOnDealloc:true);defer{try? writer.close()}
                    var count=0
                    while count<Int(before.st_size){
                        try check()
                        let bytes=try reader.read(upToCount:min(65536,Int(before.st_size)-count)) ?? Data()
                        guard !bytes.isEmpty else{throw ToolError("Source profile shortened during clone.")}
                        count+=bytes.count;try writer.write(contentsOf:bytes)
                    }
                    guard try (reader.read(upToCount:1) ?? Data()).isEmpty,fstat(input,&after)==0,stable(opened,after),
                          fchmod(output,mode)==0,fsync(output)==0 else{throw ToolError("Source profile changed or clone could not flush.")}
                    total+=count
                }
            }
            var after=stat()
            guard fstat(from,&after)==0,stable(original,after),fsync(into)==0 else{throw ToolError("Source profile directory changed.")}
        }
        try visit(source,target,0)
        guard lease.restoreLocationIsCurrent(location),try WorkspaceRestore.fingerprint(live)==before,
              try WorkspaceRestore.fingerprint(location.candidate)==before else{throw ToolError("Native profile clone hash mismatch.")}
        return Prepared(candidate:location.candidate,location:location,digest:before)
    }
    static func validate(_ prepared:Prepared,lease:WorkspaceLease)throws{
        guard lease.restoreLocationIsCurrent(prepared.location),
              try WorkspaceRestore.fingerprint(lease.activeDirectoryForUpdate)==prepared.digest,
              try WorkspaceRestore.fingerprint(prepared.candidate)==prepared.digest else{throw ToolError("Native update profile clone changed.")}
    }
}

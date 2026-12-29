import Foundation
import CryptoKit
import Darwin

/// Restore prepares a new private sibling profile; the original directory,
/// including files not in a portable backup, is retained after atomic exchange.
public enum WorkspaceRestore {
    public struct Prepared {
        fileprivate let location:WorkspaceLease.RestoreLocation
        fileprivate let snapshotDigest:SHA256.Digest
        fileprivate let treeDigest:SHA256.Digest
        public var retainedOriginalURL:URL{location.candidate}
        public var journalURL:URL{location.journal}
    }
    public static func prepare(_ backup:WorkspaceSnapshot,lease:WorkspaceLease,language:AppLanguage=AppLocalization.preferredLanguage())throws->Prepared{
        _=try backup.validated(language:language)
        let location=try lease.createRestoreLocation()
        let candidate=WorkspaceRepository(directory:location.candidate)
        let restored=try candidate.installBackup(backup,language:language)
        // Materialize mirrors in the isolated prospective profile before
        // exchange; complex or invalid backup content cannot touch originals.
        let vault=DocumentVault(documents:restored.documents,folders:restored.folders ?? [])
        try VaultFilesystemSync.sync(vault:vault,workspace:candidate.directory,previous:[:],noteAttachments:restored.noteAttachments ?? [],
                                     readNoteAttachment:{try candidate.attachmentRepository.read($0,language:language)})
        let checked=try candidate.load(language:language)
        guard checked==restored,lease.restoreLocationIsCurrent(location)else{throw ToolError("Prepared restore identity invalid.")}
        for attachment in restored.noteAttachments ?? []{_=try candidate.attachmentRepository.read(attachment,language:language)}
        let digest=SHA256.hash(data:try WorkspaceRepository.encode(checked,language:language))
        return Prepared(location:location,snapshotDigest:digest,treeDigest:try fingerprint(location.candidate))
    }
    /// Hash the entire prospective profile using only bounded descriptor-
    /// relative opens. Unknown additions, changed mirror bytes and symlinks
    /// invalidate the frozen candidate; no file from the live root is read.
    static func fingerprint(_ directory:URL)throws->SHA256.Digest{
        let root=open(directory.path,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard root>=0 else{throw ToolError("Cannot inspect restore candidate.")};defer{close(root)}
        var hasher=SHA256(),entryCount=0,byteCount=0
        func identity(_ a:stat,_ b:stat)->Bool{a.st_dev==b.st_dev && a.st_ino==b.st_ino}
        func stable(_ a:stat,_ b:stat)->Bool{
            identity(a,b) && a.st_size==b.st_size && a.st_mtimespec.tv_sec==b.st_mtimespec.tv_sec && a.st_mtimespec.tv_nsec==b.st_mtimespec.tv_nsec &&
                a.st_ctimespec.tv_sec==b.st_ctimespec.tv_sec && a.st_ctimespec.tv_nsec==b.st_ctimespec.tv_nsec
        }
        func feed(_ value:String){let data=Data(value.utf8);hasher.update(data:Data("\(data.count):".utf8));hasher.update(data:data)}
        func visit(_ fd:Int32,_ path:String,_ depth:Int)throws{
            guard depth<=70 else{throw ToolError("Restore tree nesting exceeds limit.")}
            var directoryBefore=stat()
            guard fstat(fd,&directoryBefore)==0,directoryBefore.st_mode&S_IFMT==S_IFDIR,directoryBefore.st_uid==getuid(),directoryBefore.st_mode&0o022==0 else{throw ToolError("Unsafe restore candidate directory.")}
            let duplicate=dup(fd);guard duplicate>=0 else{throw ToolError("Cannot duplicate restore directory handle.")}
            guard let stream=fdopendir(duplicate)else{close(duplicate);throw ToolError("Cannot enumerate restore directory.")}
            defer{closedir(stream)}
            var names:[String]=[]
            while true{
                errno=0;guard let entry=readdir(stream)else{if errno != 0{throw ToolError("Cannot enumerate restore directory.")};break}
                let name=withUnsafePointer(to:&entry.pointee.d_name){pointer in
                    pointer.withMemoryRebound(to:CChar.self,capacity:Int(entry.pointee.d_namlen)+1){String(validatingUTF8:$0)}
                }
                guard let name else{throw ToolError("Invalid restore file name.")}
                if name=="." || name==".."{continue}
                entryCount+=1;guard entryCount<=12_000 else{throw ToolError("Restore tree exceeds entry limit.")}
                names.append(name)
            }
            for name in names.sorted(){
                let relative=path.isEmpty ? name:path+"/"+name
                guard relative.utf8.count<=4096 else{throw ToolError("Restore path exceeds limit.")}
                var before=stat()
                guard fstatat(fd,name,&before,AT_SYMLINK_NOFOLLOW)==0,before.st_uid==getuid(),before.st_mode&0o022==0 else{throw ToolError("Unsafe restore entry.")}
                if before.st_mode&S_IFMT==S_IFDIR{
                    feed("D");feed(relative);feed(String(before.st_mode&0o777))
                    let child=openat(fd,name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
                    guard child>=0 else{throw ToolError("Restore subdirectory changed.")}
                    defer{close(child)}
                    var info=stat()
                    guard fstat(child,&info)==0,identity(before,info)else{throw ToolError("Restore subdirectory identity changed.")}
                    try visit(child,relative,depth+1)
                }else{
                    guard before.st_mode&S_IFMT==S_IFREG,before.st_nlink==1,before.st_size>=0,before.st_size<=192*1024*1024,
                          before.st_size<=384*1024*1024-byteCount else{throw ToolError("Restore file type or size exceeds limit.")}
                    let child=openat(fd,name,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
                    guard child>=0 else{throw ToolError("Restore file changed.")}
                    let file=FileHandle(fileDescriptor:child,closeOnDealloc:true);defer{try? file.close()}
                    var opened=stat(),after=stat()
                    guard fstat(child,&opened)==0,stable(before,opened)else{throw ToolError("Restore file identity changed.")}
                    feed("F");feed(relative);feed(String(before.st_size));feed(String(before.st_mode&0o777))
                    var count=0
                    while count<=Int(before.st_size){
                        let remaining=Int(before.st_size)+1-count
                        guard remaining>0 else{break}
                        let chunk=try file.read(upToCount:min(65536,remaining)) ?? Data()
                        if chunk.isEmpty{break}
                        count+=chunk.count;hasher.update(data:chunk)
                    }
                    guard count==Int(before.st_size),fstat(child,&after)==0,stable(before,after)else{throw ToolError("Restore file changed while hashing.")}
                    byteCount+=count
                }
            }
            var directoryAfter=stat()
            guard fstat(fd,&directoryAfter)==0,stable(directoryBefore,directoryAfter)else{throw ToolError("Restore directory changed while hashing.")}
        }
        try visit(root,"",0);return hasher.finalize()
    }
    public static func commit(_ prepared:Prepared,lease:WorkspaceLease,language:AppLanguage=AppLocalization.preferredLanguage())throws{
        guard lease.restoreLocationIsCurrent(prepared.location)else{throw ToolError("Prepared restore is stale.")}
        let candidate=WorkspaceRepository(directory:prepared.location.candidate)
        let checked=try candidate.load(language:language)
        guard SHA256.hash(data:try WorkspaceRepository.encode(checked,language:language))==prepared.snapshotDigest else{throw ToolError("Prepared restore content changed.")}
        for attachment in checked.noteAttachments ?? []{_=try candidate.attachmentRepository.read(attachment,language:language)}
        guard try fingerprint(prepared.location.candidate)==prepared.treeDigest else{throw ToolError("Prepared restore file tree changed.")}
        try lease.recordRestoreIntent(prepared.location)
        try lease.exchangeRestoreLocation(prepared.location)
        // Nothing deletes the displaced original or the journal. The current
        // lease now refers to the old inode and must not be used for writes.
    }
}

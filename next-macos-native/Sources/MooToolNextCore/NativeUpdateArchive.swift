import Foundation
import Darwin
import CryptoKit

/// Canonical stored ZIP only: no compression or parser ambiguity, no symlinks,
/// encryption, ZIP64, extra fields, data descriptors, or duplicate paths.
/// The release builder creates this exact format from the sealed app.
enum NativeUpdateArchive{
    static let root="MooTool Next Native.app"
    static let executablePaths:Set<String>=[root+"/Contents/MacOS/MooToolNextNative",root+"/Contents/MacOS/MooToolJSONWorker"]
    static let maximumEntries=1024
    struct Entry:Equatable{let path:String,mode:UInt16,offset:Int,count:Int,crc:UInt32}
    private static func reject()->ToolError{ToolError("Invalid or unsafe Native update ZIP.")}
    private static func u16(_ d:Data,_ i:Int)throws->UInt16{
        guard i>=0,i<=d.count-2 else{throw reject()};return UInt16(d[i])|UInt16(d[i+1])<<8
    }
    private static func u32(_ d:Data,_ i:Int)throws->UInt32{
        guard i>=0,i<=d.count-4 else{throw reject()}
        return UInt32(d[i])|UInt32(d[i+1])<<8|UInt32(d[i+2])<<16|UInt32(d[i+3])<<24
    }
    private static func slice(_ d:Data,_ start:Int,_ count:Int)throws->Data{
        guard start>=0,count>=0,start<=d.count,count<=d.count-start else{throw reject()};return d.subdata(in:start..<(start+count))
    }
    private static let crcTable:[UInt32]=(0..<256).map{n in
        var c=UInt32(n);for _ in 0..<8{c=c&1==1 ? 0xedb88320^(c>>1):c>>1};return c
    }
    static func crc(_ data:Data)->UInt32{
        var c:UInt32=0xffffffff;for b in data{c=crcTable[Int((c^UInt32(b))&255)]^(c>>8)};return c^0xffffffff
    }
    static func inspect(_ data:Data)throws->[Entry]{
        guard data.count>=22,data.count<=NativeSignedUpdate.maximumAsset else{throw reject()}
        let end=data.count-22
        guard try u32(data,end)==0x06054b50,try u16(data,end+4)==0,try u16(data,end+6)==0,try u16(data,end+20)==0 else{throw reject()}
        let count=Int(try u16(data,end+10)),directorySize=Int(try u32(data,end+12)),directoryOffset=Int(try u32(data,end+16))
        guard try Int(u16(data,end+8))==count,(1...maximumEntries).contains(count),directoryOffset>0,directorySize==end-directoryOffset else{throw reject()}
        var pos=directoryOffset,entries=[Entry](),localPositions=[(Int,Int)](),allFiles=Set<String>(),allFolders=[String:String](),total=0
        for _ in 0..<count{
            guard pos<=end-46,try u32(data,pos)==0x02014b50,try u16(data,pos+4)>>8==3,try u16(data,pos+6)<=20,
                  try u16(data,pos+10)==0,try u16(data,pos+30)==0,try u16(data,pos+32)==0,try u16(data,pos+34)==0
            else{throw reject()}
            let flags=try u16(data,pos+8),crc=try u32(data,pos+16),compressed=Int(try u32(data,pos+20)),size=Int(try u32(data,pos+24))
            let nameSize=Int(try u16(data,pos+28)),local=Int(try u32(data,pos+42)),mode=UInt16(try u32(data,pos+38)>>16)
            guard flags==0 || flags==0x0800,(1...512).contains(nameSize),compressed==size,size<=NativeSignedUpdate.maximumAsset,
                  size<=NativeSignedUpdate.maximumAsset-total,pos+46+nameSize<=end,local<=directoryOffset-30 else{throw reject()}
            let nameBytes=try slice(data,pos+46,nameSize)
            guard let name=String(data:nameBytes,encoding:.utf8),Data(name.utf8)==nameBytes,
                  name==name.precomposedStringWithCanonicalMapping,name.hasPrefix(root+"/Contents/"),
                  !name.contains("\\"),!name.contains(":"),!name.unicodeScalars.contains(where:{$0.value<32 || $0.value==127})
            else{throw reject()}
            let parts=name.split(separator:"/",omittingEmptySubsequences:false).map(String.init)
            guard parts.count>=3,parts.count<=16,parts.allSatisfy({!$0.isEmpty && $0 != "." && $0 != ".." && $0.utf8.count<=200}),
                  mode==(0o100000|(executablePaths.contains(name) ? 0o755:0o644)) else{throw reject()}
            let folded=name.folding(options:[.caseInsensitive],locale:Locale(identifier:"en_US_POSIX"))
            guard !allFiles.contains(folded),allFolders[folded]==nil else{throw reject()}
            for i in 1..<parts.count{
                let prefix=parts.prefix(i).joined(separator:"/"),key=prefix.folding(options:[.caseInsensitive],locale:Locale(identifier:"en_US_POSIX"))
                guard !allFiles.contains(key),allFolders[key].map({$0==prefix}) ?? true else{throw reject()};allFolders[key]=prefix
            }
            allFiles.insert(folded)
            guard try u32(data,local)==0x04034b50,try u16(data,local+4)<=20,try u16(data,local+6)==flags,try u16(data,local+8)==0,
                  try u32(data,local+14)==crc,try Int(u32(data,local+18))==size,try Int(u32(data,local+22))==size,
                  try Int(u16(data,local+26))==nameSize,try u16(data,local+28)==0,
                  try slice(data,local+30,nameSize)==nameBytes
            else{throw reject()}
            let start=local+30+nameSize
            guard start<=directoryOffset,size<=directoryOffset-start else{throw reject()}
            entries.append(Entry(path:name,mode:mode&0o777,offset:start,count:size,crc:crc));localPositions.append((local,start+size))
            total+=size;pos+=46+nameSize
        }
        guard pos==end,Set(entries.map{$0.path}).isSuperset(of:executablePaths.union([root+"/Contents/Info.plist",root+"/Contents/_CodeSignature/CodeResources"]))else{throw reject()}
        var next=0
        for range in localPositions.sorted(by:{$0.0<$1.0}){guard range.0==next else{throw reject()};next=range.1}
        guard next==directoryOffset else{throw reject()}
        for e in entries{guard crc(try slice(data,e.offset,e.count))==e.crc else{throw reject()}}
        return entries
    }
    private static func hex<D:Digest>(_ hash:D)->String{hash.map{String(format:"%02x",$0)}.joined()}
    /// Read the exact signed bytes from a checked regular descriptor, then
    /// parse/extract that immutable in-memory snapshot, not the source path.
    static func verifiedBytes(file:URL,asset:NativeSignedUpdate.Asset)throws->Data{
        let fd=open(file.path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
        guard fd>=0 else{throw reject()}
        let input=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? input.close()}
        var first=stat(),last=stat()
        guard fstat(fd,&first)==0,first.st_mode&S_IFMT==S_IFREG,first.st_uid==getuid(),first.st_nlink==1,
              first.st_size==asset.size,(1...NativeSignedUpdate.maximumAsset).contains(asset.size)else{throw reject()}
        var bytes=Data();bytes.reserveCapacity(asset.size)
        while bytes.count<asset.size{
            let chunk=try input.read(upToCount:min(64*1024,asset.size-bytes.count)) ?? Data()
            guard !chunk.isEmpty else{throw reject()};bytes.append(chunk)
        }
        guard try (input.read(upToCount:1) ?? Data()).isEmpty,fstat(fd,&last)==0,WorkspaceLease.Identity(first)==WorkspaceLease.Identity(last),first.st_size==last.st_size,
              first.st_mtimespec.tv_sec==last.st_mtimespec.tv_sec,first.st_mtimespec.tv_nsec==last.st_mtimespec.tv_nsec,
              first.st_ctimespec.tv_sec==last.st_ctimespec.tv_sec,first.st_ctimespec.tv_nsec==last.st_ctimespec.tv_nsec,
              hex(SHA256.hash(data:bytes))==asset.sha256,hex(SHA512.hash(data:bytes))==asset.sha512
        else{throw reject()}
        return bytes
    }
    /// The caller supplies a fresh private same-volume stage. Never overwrite
    /// existing entries, and use descriptor-relative no-follow traversal.
    static func extractAndVerify(_ bytes:Data,stage:URL,version:NativeSignedUpdate.Version,arch:NativeSignedUpdate.Arch)throws->URL{
        let entries=try inspect(bytes)
        guard stage.isFileURL else{throw reject()}
        let base=open(stage.path,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard base>=0 else{throw reject()};defer{close(base)}
        var info=stat(),named=stat()
        guard fstat(base,&info)==0,info.st_uid==getuid(),info.st_mode&0o077==0,
              lstat(stage.path,&named)==0,WorkspaceLease.Identity(info)==WorkspaceLease.Identity(named),
              try FileManager.default.contentsOfDirectory(atPath:stage.path).isEmpty else{throw reject()}
        for entry in entries{
            var d=dup(base);guard d>=0 else{throw reject()}
            defer{close(d)}
            let parts=entry.path.split(separator:"/").map(String.init)
            for part in parts.dropLast(){
                if mkdirat(d,part,0o700) != 0 && errno != EEXIST{throw reject()}
                let child=openat(d,part,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
                guard child>=0 else{throw reject()}
                var directory=stat()
                guard fstat(child,&directory)==0,directory.st_uid==getuid(),directory.st_mode&0o077==0 else{close(child);throw reject()}
                close(d);d=child
            }
            let leaf=parts.last!,fd=openat(d,leaf,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,mode_t(entry.mode))
            guard fd>=0 else{throw reject()}
            let output=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? output.close()}
            try output.write(contentsOf:slice(bytes,entry.offset,entry.count))
            guard fchmod(fd,mode_t(entry.mode))==0,fsync(fd)==0,fsync(d)==0 else{throw reject()}
        }
        guard fsync(base)==0,lstat(stage.path,&named)==0,WorkspaceLease.Identity(info)==WorkspaceLease.Identity(named) else{throw reject()}
        let app=stage.appendingPathComponent(root,isDirectory:true)
        let plistEntry=try entries.first(where:{$0.path==root+"/Contents/Info.plist"}).unwrapArchive()
        let plistData=try slice(bytes,plistEntry.offset,plistEntry.count)
        guard plistData.count<=64*1024,
              let plist=try PropertyListSerialization.propertyList(from:plistData,format:nil) as? [String:Any],
              plist["CFBundleIdentifier"] as? String==Product.bundleID,
              plist["CFBundleShortVersionString"] as? String==version.text,
              plist["CFBundleVersion"] as? String==version.text,
              plist["CFBundleExecutable"] as? String=="MooToolNextNative",
              plist["CFBundlePackageType"] as? String=="APPL"
        else{throw reject()}
        let expectedCPU:UInt32=arch == .arm64 ? 0x0100000c:0x01000007
        for e in entries where executablePaths.contains(e.path){
            // Only the exact thin target, never a fat archive or substitute.
            guard e.count>=32,try u32(bytes,e.offset)==0xfeedfacf,
                  try u32(bytes,e.offset+4)==expectedCPU,try u32(bytes,e.offset+12)==2
            else{throw reject()}
        }
        _=try ProcessRunner.runSync(executable:"/usr/bin/codesign",arguments:["--verify","--deep","--strict",app.path],timeout:30,requireSuccess:true)
        guard lstat(stage.path,&named)==0,WorkspaceLease.Identity(info)==WorkspaceLease.Identity(named) else{throw reject()}
        return app
    }
}

private extension Optional{
    func unwrapArchive()throws->Wrapped{guard let value=self else{throw ToolError("Required Native bundle entry absent.")};return value}
}

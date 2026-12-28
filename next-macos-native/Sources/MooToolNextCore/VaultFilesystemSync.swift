import Foundation
import Darwin

/// Local mirror for the managed document folders. Exact relative paths and bytes
/// are used; no unknown disk file is removed or silently overwritten.
public enum VaultFilesystemSync {
    private static let maxDocumentBytes=10*1024*1024
    private static let maxFiles=5_000
    public static func root(toolID:String,workspace:URL)->URL {
        switch toolID {
        case "json": return workspace.appendingPathComponent("json-vault",isDirectory:true)
        case "quickNote": return workspace.appendingPathComponent("quick-notes",isDirectory:true)
        default: fatalError("Unsupported vault tool: \(toolID)")
        }
    }

    /// Previous is the last successfully mirrored content. An absent baseline
    /// means the caller does not own any pre-existing files. Unknown and modified
    /// files are never pruned. All content conflicts are checked before writing.
    public static func sync(vault:DocumentVault,workspace:URL,previous:[String:[String:String]]=[:],
                            noteAttachments:[NoteAttachment]=[],readNoteAttachment:((NoteAttachment)throws->Data)?=nil)throws {
        try vault.validate()
        var plans:[Plan]=[]
        for toolID in ["json","quickNote"] {
            plans.append(try planTool(toolID:toolID,vault:vault,workspace:workspace,previous:previous[toolID] ?? [:]))
        }
        // Preflight attachment targets too, before the first document write.
        let attachmentPlan=try readNoteAttachment.map {
            try planAttachments(vault:vault,workspace:workspace,attachments:noteAttachments,read:$0)
        } ?? Plan(base:root(toolID:"quickNote",workspace:workspace),directories:[],writes:[],removals:[])
        plans.append(attachmentPlan)
        for plan in plans { try apply(plan) }
    }

    public struct FileChange:Equatable,Sendable {
        public enum Kind:Equatable,Sendable {case updated,imported,deleted}
        public var kind:Kind
        public var relativePath:String
        public var documentID:UUID?
        public var content:String?
        public init(kind:Kind,relativePath:String,documentID:UUID?=nil,content:String?=nil) {
            self.kind=kind;self.relativePath=relativePath;self.documentID=documentID;self.content=content
        }
    }
    public static func documentID(forRelativePath path:String,toolID:String,vault:DocumentVault)->UUID? {
        vault.documents.first { $0.toolID==toolID && vault.path(of:$0.id)==path }?.id
    }
    public static func baseline(for toolID:String,vault:DocumentVault)->[String:String] {
        // Do not trap on old corrupted duplicate paths; validation rejects them
        // before any mirror write. The in-memory workspace itself is untouched.
        vault.documents.filter{$0.toolID==toolID}.reduce(into:[String:String]()) {
            $0[vault.path(of:$1.id)]=$1.content
        }
    }
    public static func detectChanges(toolID:String,vault:DocumentVault,workspace:URL,baseline:[String:String])throws->[FileChange] {
        let base=root(toolID:toolID,workspace:workspace)
        guard try kind(base) != nil else {return []}
        var changes:[FileChange]=[];var seen=Set<String>();var identities=Set<String>()
        let extensions:Set<String>=toolID=="json" ? ["json"]:["md","markdown","txt","text","log"]
        for (relative,url) in try listFiles(under:base) {
            let identity=relative.precomposedStringWithCanonicalMapping.lowercased()
            if !identities.insert(identity).inserted{throw ToolError("Ambiguous disk paths: "+relative)}
            let known=baseline.keys.first(where: { $0.precomposedStringWithCanonicalMapping.lowercased()==identity }) ?? relative
            seen.insert(known)
            if toolID=="quickNote" && relative.hasPrefix("attachments/"){continue}
            if baseline[known]==nil && documentID(forRelativePath:known,toolID:toolID,vault:vault)==nil && !extensions.contains(url.pathExtension.lowercased()){continue}
            let data=try readRegular(url,limit:maxDocumentBytes)
            guard let content=String(data:data,encoding:.utf8) else {throw ToolError("Cannot import non-UTF-8 vault document: "+relative)}
            if baseline[known]==content{continue}
            if let id=documentID(forRelativePath:known,toolID:toolID,vault:vault) {
                changes.append(.init(kind:.updated,relativePath:known,documentID:id,content:content))
            }else{changes.append(.init(kind:.imported,relativePath:relative,content:content))}
        }
        // A linked or otherwise invalid replacement of a known path is a conflict,
        // not a deletion. The caller retains the original document.
        for (path,_) in baseline where !seen.contains(path) {
            let entry=try checkedPath(base,path,directory:false)
            if try kind(entry) != nil {throw ToolError("Unsafe vault path: "+path)}
            if let id=documentID(forRelativePath:path,toolID:toolID,vault:vault){
                changes.append(.init(kind:.deleted,relativePath:path,documentID:id))
            }
        }
        return changes.sorted{$0.relativePath.localizedStandardCompare($1.relativePath) == .orderedAscending}
    }

    public static func entryURL(entryID:UUID,vault:DocumentVault,workspace:URL)->URL? {
        guard let toolID=vault.tool(of:entryID) else{return nil}
        return try? checkedPath(root(toolID:toolID,workspace:workspace),vault.path(of:entryID),
                                directory:vault.folders.contains{ $0.id==entryID })
    }

    private struct WritePlan {var relative:String;var value:Data;var before:Data?}
    private struct RemovePlan {var relative:String;var before:Data}
    private struct Plan {var base:URL;var directories:[String];var writes:[WritePlan];var removals:[RemovePlan]}
    private static func planTool(toolID:String,vault:DocumentVault,workspace:URL,previous:[String:String])throws->Plan{
        let base=root(toolID:toolID,workspace:workspace)
        if let k=try kind(base),k != .typeDirectory {throw ToolError("Vault root is not a regular directory.")}
        var plan=Plan(base:base,directories:[],writes:[],removals:[])
        var names=Set<String>(),expected=Set<String>()
        var expectedIdentity=[String:String]()
        func add(_ path:String)throws{
            let identity=path.precomposedStringWithCanonicalMapping.lowercased()
            guard names.insert(identity).inserted else {throw ToolError("Duplicate vault path: "+path)}
        }
        for folder in vault.folders where folder.toolID==toolID{
            let path=vault.path(of:folder.id);try add(path);_=try checkedPath(base,path,directory:true)
            plan.directories.append(path)
        }
        for document in vault.documents where document.toolID==toolID{
            _=try DocumentVault.validName(document.title)
            let path=vault.path(of:document.id);try add(path);expected.insert(path);expectedIdentity[path.precomposedStringWithCanonicalMapping.lowercased()]=path
            let file=try checkedPath(base,path,directory:false)
            let value=Data(document.content.utf8);guard value.count<=maxDocumentBytes else {throw ToolError("Vault document exceeds size limit.")}
            let disk=try kind(file)==nil ? nil:readRegular(file,limit:maxDocumentBytes)
            if disk==value{continue}
            if let disk, (previous[path] ?? previous.first(where:{ $0.key.precomposedStringWithCanonicalMapping.lowercased()==path.precomposedStringWithCanonicalMapping.lowercased() })?.value).map({Data($0.utf8)}) != disk {
                throw ToolError("External vault content differs; original preserved: "+path)
            }
            plan.writes.append(.init(relative:path,value:value,before:disk))
        }
        for(path,old) in previous where !expected.contains(path) {
            let alias=path.precomposedStringWithCanonicalMapping.lowercased()
            // If the old spelling aliases a live name, retain both until exact
            // physical identity can be resolved. Never delete through an alias.
            let file=try checkedPath(base,path,directory:false)
            guard try kind(file) != nil else {continue}
            if let active=expectedIdentity[alias] {
                let destination=try checkedPath(base,active,directory:false)
                if sameFile(file,destination) {continue}
            }
            let original=Data(old.utf8)
            guard try readRegular(file,limit:maxDocumentBytes)==original else{throw ToolError("Externally modified file will not be removed: "+path)}
            plan.removals.append(.init(relative:path,before:original))
        }
        return plan
    }

    /// Preserve unknown/orphan attachment files. Garbage collection is a separate
    /// explicitly bounded operation; synchronization never destroys unidentified bytes.
    private static func planAttachments(vault:DocumentVault,workspace:URL,attachments:[NoteAttachment],read:(NoteAttachment)throws->Data)throws->Plan{
        let base=root(toolID:"quickNote",workspace:workspace)
        var plan=Plan(base:base,directories:[],writes:[],removals:[])
        let referenced=vault.documents.filter{$0.toolID=="quickNote"}.reduce(into:Set<String>()){$0.formUnion(MarkdownImageReference.managedPaths(in:$1.content))}
        for attachment in attachments where referenced.contains(attachment.path){
            let path=attachment.path
            let file=try checkedPath(base,path,directory:false)
            let data=try read(attachment)
            let existing=try kind(file)==nil ? nil:readRegular(file,limit:32*1024*1024)
            if let existing{
                guard existing==data else{throw ToolError("Existing attachment differs; preserved: "+path)}
            }else{plan.writes.append(.init(relative:path,value:data,before:nil))}
        }
        return plan
    }
    static func mirrorQuickNoteAttachments(vault:DocumentVault,workspace:URL,attachments:[NoteAttachment],read:(NoteAttachment)throws->Data)throws->Set<String>{
        let plan=try planAttachments(vault:vault,workspace:workspace,attachments:attachments,read:read)
        try apply(plan)
        return Set(vault.documents.filter{$0.toolID=="quickNote"}.flatMap{MarkdownImageReference.managedPaths(in:$0.content)})
    }
    private static func apply(_ plan:Plan)throws{
        let fm=FileManager.default
        if let k=try kind(plan.base),k != .typeDirectory{throw ToolError("Unsafe vault root.")}
        try fm.createDirectory(at:plan.base,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        for path in plan.directories{
            let url=try checkedPath(plan.base,path,directory:true)
            try fm.createDirectory(at:url,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        }
        for write in plan.writes{
            let file=try checkedPath(plan.base,write.relative,directory:false)
            try fm.createDirectory(at:file.deletingLastPathComponent(),withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
            let checked=try checkedPath(plan.base,write.relative,directory:false)
            if let before=write.before {
                guard try kind(checked) != nil,try readRegular(checked,limit:32*1024*1024)==before else {throw ToolError("File changed before mirror write: "+write.relative)}
                try write.value.write(to:checked,options:.atomic)
            } else {
                // Publish a fully flushed temporary file atomically without replacing
                // a concurrent file. Hard-link creation is no-clobber on a single filesystem.
                try writeNewAtomically(write.value,to:checked)
            }
            try fm.setAttributes([.posixPermissions:0o600],ofItemAtPath:checked.path)
        }
        for removal in plan.removals{
            let file=try checkedPath(plan.base,removal.relative,directory:false)
            if try kind(file)==nil{continue}
            guard try readRegular(file,limit:maxDocumentBytes)==removal.before else{throw ToolError("File changed before mirror removal: "+removal.relative)}
            try fm.removeItem(at:file)
        }
    }
    /// lstat does not follow the last component, including a dangling symlink.
    private static func kind(_ url:URL)throws->FileAttributeType? {
        do { return try FileManager.default.attributesOfItem(atPath:url.path)[.type] as? FileAttributeType }
        catch let e as NSError where e.domain==NSCocoaErrorDomain && (e.code==NSFileNoSuchFileError||e.code==NSFileReadNoSuchFileError){return nil}
    }
    private static func checkedPath(_ root:URL,_ relative:String,directory:Bool)throws->URL{
        let parts=relative.split(separator:"/",omittingEmptySubsequences:false).map(String.init)
        guard !parts.isEmpty,parts.count<=64,!relative.hasPrefix("/") else {throw ToolError("Invalid vault relative path.")}
        if let k=try kind(root),k != .typeDirectory{throw ToolError("Unsafe vault root.")}
        var current=root.resolvingSymlinksInPath().standardizedFileURL
        let baseParts=current.pathComponents
        for (index,component) in parts.enumerated(){
            guard try DocumentVault.validName(component)==component,!component.hasPrefix(".") else {throw ToolError("Invalid vault name: "+component)}
            let isDirectory=index<parts.count-1||directory
            current=current.appendingPathComponent(component,isDirectory:isDirectory)
            if let k=try kind(current),k != (isDirectory ? .typeDirectory:.typeRegular){throw ToolError("Linked or nonregular vault path: "+relative)}
        }
        guard current.standardizedFileURL.pathComponents.starts(with:baseParts) else {throw ToolError("Vault path outside root.")}
        return current
    }
    private static func readRegular(_ url:URL,limit:Int)throws->Data{
        let fd=Darwin.open(url.path,O_RDONLY|O_NOFOLLOW|O_NONBLOCK)
        guard fd>=0 else{throw ToolError("Unable to open regular vault file: "+url.lastPathComponent)}
        let handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        var st=stat()
        guard fstat(fd,&st)==0,(st.st_mode&S_IFMT)==S_IFREG,st.st_size>=0,st.st_size<=limit else{throw ToolError("Invalid or oversized vault file.")}
        var data=Data()
        while let next=try handle.read(upToCount:min(64*1024,limit+1-data.count)),!next.isEmpty{
            data.append(next)
            guard data.count<=limit else{throw ToolError("Vault file exceeds size limit.")}
        }
        return data
    }
    private static func sameFile(_ a:URL,_ b:URL)->Bool {
        var x=stat(),y=stat()
        return lstat(a.path,&x)==0 && lstat(b.path,&y)==0 && x.st_dev==y.st_dev && x.st_ino==y.st_ino
    }
    private static func writeNewAtomically(_ data:Data,to destination:URL)throws{
        let temp=destination.deletingLastPathComponent().appendingPathComponent(".mootool-stage-"+UUID().uuidString)
        let fd=Darwin.open(temp.path,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,mode_t(0o600))
        guard fd>=0 else{throw ToolError("Cannot create vault staging file.")}
        let handle=FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        defer{try? handle.close();_ = Darwin.unlink(temp.path)}
        try handle.write(contentsOf:data); try handle.synchronize()
        guard Darwin.link(temp.path,destination.path)==0 else{throw ToolError("Cannot publish new vault file without overwriting: "+destination.lastPathComponent)}
    }
    private static func listFiles(under root:URL)throws->[(String,URL)]{
        guard try kind(root) == .typeDirectory else {throw ToolError("Unsafe vault root.")}
        let base=root.resolvingSymlinksInPath().standardizedFileURL
        var traversalError:Error?
        let keys:[URLResourceKey]=[.isDirectoryKey,.isRegularFileKey,.isSymbolicLinkKey]
        guard let enumerator=FileManager.default.enumerator(at:base,includingPropertiesForKeys:keys,options:[.skipsHiddenFiles,.skipsPackageDescendants],errorHandler:{_,error in traversalError=error;return false}) else{throw ToolError("Cannot enumerate vault.")}
        var files:[(String,URL)]=[]
        var count=0
        for case let url as URL in enumerator{
            count+=1;guard count<=maxFiles else{throw ToolError("Vault directory entry limit exceeded.")}
            let values=try url.resourceValues(forKeys:Set(keys))
            if values.isSymbolicLink==true{enumerator.skipDescendants();continue;}
            guard values.isRegularFile==true else{continue}
            let parts=url.standardizedFileURL.pathComponents
            guard parts.starts(with:base.pathComponents),parts.count>base.pathComponents.count else{throw ToolError("Vault enumerator escaped root.")}
            let relative=parts.dropFirst(base.pathComponents.count).joined(separator:"/")
            files.append((relative,try checkedPath(base,relative,directory:false)))
        }
        if let traversalError{throw traversalError}
        return files
    }
}

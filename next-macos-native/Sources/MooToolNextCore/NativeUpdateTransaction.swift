import Foundation
import Darwin
import AppKit
import CryptoKit

/// Isolated durable dual-resource coordinator. The production caller must
/// first verify both the installed app / candidate code seals and signed
/// metadata, obtain explicit restart confirmation, wait for the old process,
/// create a complete profile clone and hold its stable workspace lease.
/// The authenticated old worker is the production coordinator for this type.
final class NativeUpdateTransaction {
    enum Direction:String,Equatable{case original,candidate}
    enum Decision:String,Equatable{case pending,accepted,rolledBack}
    struct PairPlan:Codable,Equatable{
        let parent:String,active:String,retained:String
        let parentIdentity:WorkspaceLease.Identity,original:WorkspaceLease.Identity,candidate:WorkspaceLease.Identity
    }
    struct Plan:Codable,Equatable{
        let schema:Int,product:String,version:String,id:String
        let app:PairPlan,profile:PairPlan,profileLock:WorkspaceLease.Identity
    }
    private final class Pair {
        let plan:PairPlan,fd:Int32
        static func validLeaf(_ name:String)->Bool{!name.isEmpty && name.utf8.count<=220 && name != "." && name != ".." && !name.contains("/") && !name.contains("\u{0}")}
        static func openParent(_ url:URL)throws->(Int32,WorkspaceLease.Identity){
            let path=url.standardizedFileURL.resolvingSymlinksInPath()
            guard path.path==url.path else{throw ToolError("Update transaction parent must be canonical.")}
            let fd=open(path.path,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
            guard fd>=0 else{throw ToolError("Cannot anchor update parent.")}
            var info=stat(),named=stat()
            guard fstat(fd,&info)==0,info.st_mode&S_IFMT==S_IFDIR,info.st_uid==getuid(),info.st_mode&0o022==0,
                  lstat(path.path,&named)==0,WorkspaceLease.Identity(info)==WorkspaceLease.Identity(named)
            else{close(fd);throw ToolError("Unsafe update parent.")}
            return(fd,WorkspaceLease.Identity(info))
        }
        static func directoryIdentity(_ fd:Int32,_ name:String)throws->WorkspaceLease.Identity{
            var named=stat()
            guard validLeaf(name),fstatat(fd,name,&named,AT_SYMLINK_NOFOLLOW)==0,named.st_mode&S_IFMT==S_IFDIR,
                  named.st_uid==getuid(),named.st_mode&0o022==0 else{throw ToolError("Unsafe Native update directory identity.")}
            let child=openat(fd,name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
            guard child>=0 else{throw ToolError("Cannot anchor update directory.")}
            defer{close(child)}
            var actual=stat()
            guard fstat(child,&actual)==0,WorkspaceLease.Identity(named)==WorkspaceLease.Identity(actual)else{throw ToolError("Update directory identity changed.")}
            return WorkspaceLease.Identity(actual)
        }
        static func prepare(active:URL,retained:URL)throws->PairPlan{
            let parent=active.deletingLastPathComponent().resolvingSymlinksInPath()
            guard retained.deletingLastPathComponent().resolvingSymlinksInPath().path==parent.path,
                  active.lastPathComponent != retained.lastPathComponent else{throw ToolError("Update must exchange distinct same-parent directories.")}
            let (fd,identity)=try openParent(parent);defer{close(fd)}
            let old=try directoryIdentity(fd,active.lastPathComponent),new=try directoryIdentity(fd,retained.lastPathComponent)
            guard old != new,old.device==new.device,old.device==identity.device else{throw ToolError("Update directories are not on one volume.")}
            return PairPlan(parent:parent.path,active:active.lastPathComponent,retained:retained.lastPathComponent,parentIdentity:identity,original:old,candidate:new)
        }
        init(_ plan:PairPlan)throws{
            guard Self.validLeaf(plan.active),Self.validLeaf(plan.retained),plan.active != plan.retained,plan.original != plan.candidate,
                  plan.original.device==plan.candidate.device,plan.original.device==plan.parentIdentity.device else{throw ToolError("Invalid update pair plan.")}
            let (fd,identity)=try Self.openParent(URL(fileURLWithPath:plan.parent,isDirectory:true))
            guard identity==plan.parentIdentity else{close(fd);throw ToolError("Update parent identity changed.")}
            self.fd=fd;self.plan=plan
        }
        func validateParent()throws{
            var opened=stat(),named=stat()
            guard fstat(fd,&opened)==0,lstat(plan.parent,&named)==0,WorkspaceLease.Identity(opened)==plan.parentIdentity,
                  WorkspaceLease.Identity(named)==plan.parentIdentity,named.st_mode&S_IFMT==S_IFDIR,named.st_uid==getuid(),named.st_mode&0o022==0
            else{throw ToolError("Update parent changed.")}
        }
        func direction()throws->Direction{
            try validateParent()
            let active=try Self.directoryIdentity(fd,plan.active),retained=try Self.directoryIdentity(fd,plan.retained)
            if active==plan.original && retained==plan.candidate{return .original}
            if active==plan.candidate && retained==plan.original{return .candidate}
            throw ToolError("Update directory identity uncertain; both retained.")
        }
        func exchange(to target:Direction)throws{
            if try direction()==target{return}
            guard renameatx_np(fd,plan.active,fd,plan.retained,UInt32(RENAME_SWAP))==0 else{throw ToolError("Native update atomic exchange failed.")}
            guard fsync(fd)==0,try direction()==target else{throw ToolError("Native update exchange outcome uncertain.")}
        }
        deinit{close(fd)}
    }
    private let app:Pair,profile:Pair,plan:Plan
    private let journalFD:Int32,journalIdentity:WorkspaceLease.Identity
    let journal:URL
    private var activeProfile:URL{URL(fileURLWithPath:plan.profile.parent,isDirectory:true).appendingPathComponent(plan.profile.active,isDirectory:true)}
    private static func writeNew(_ name:String,bytes:Data,in directory:Int32)throws{
        let fd=openat(directory,name,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC,0o600)
        guard fd>=0 else{throw ToolError("Cannot persist update transaction record.")}
        let file=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? file.close()}
        try file.write(contentsOf:bytes)
        guard fsync(fd)==0,fsync(directory)==0 else{throw ToolError("Cannot flush update transaction record.")}
    }
    private static func read(_ name:String,in directory:Int32,maximum:Int)throws->Data?{
        let fd=openat(directory,name,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
        if fd<0 && errno==ENOENT{return nil}
        guard fd>=0 else{throw ToolError("Cannot read update transaction record.")}
        let file=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? file.close()}
        var a=stat(),b=stat(),named=stat()
        guard fstat(fd,&a)==0,a.st_mode&S_IFMT==S_IFREG,a.st_uid==getuid(),a.st_mode&0o077==0,a.st_nlink==1,
              a.st_size>0,a.st_size<=maximum else{throw ToolError("Invalid update transaction record.")}
        let bytes=try file.read(upToCount:maximum+1) ?? Data()
        guard bytes.count==Int(a.st_size),fstat(fd,&b)==0,WorkspaceLease.Identity(a)==WorkspaceLease.Identity(b),
              a.st_size==b.st_size,a.st_ctimespec.tv_sec==b.st_ctimespec.tv_sec,a.st_ctimespec.tv_nsec==b.st_ctimespec.tv_nsec,
              fstatat(directory,name,&named,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(named)==WorkspaceLease.Identity(a)
        else{throw ToolError("Update transaction record changed.")}
        return bytes
    }
    private static func validatePairs(_ a:PairPlan,_ p:PairPlan)throws{
        let ids=[a.original,a.candidate,p.original,p.candidate]
        guard !ids.enumerated().contains(where:{i,id in ids.dropFirst(i+1).contains(id)}) else{throw ToolError("Overlapping update directories.")}
        // Production additionally constrains actual app/profile paths; the
        // coordinator must never exchange nested app and profile resources.
        let paths=[a.parent+"/"+a.active,a.parent+"/"+a.retained,p.parent+"/"+p.active,p.parent+"/"+p.retained]
        for x in paths{for y in paths where x != y{guard !y.hasPrefix(x+"/")else{throw ToolError("Nested update directories rejected.")}}}
    }
    static func prepare(app activeApp:URL,candidateApp:URL,profile activeProfile:URL,candidateProfile:URL,version:NativeSignedUpdate.Version,lease:WorkspaceLease)throws->NativeUpdateTransaction{
        guard lease.isCurrent(),lease.holdsStableLock(for:activeProfile) else{throw ToolError("Native update workspace lease unavailable.")}
        let a=try Pair.prepare(active:activeApp,retained:candidateApp),p=try Pair.prepare(active:activeProfile,retained:candidateProfile)
        try validatePairs(a,p)
        let id=UUID().uuidString,stem=".native-update-"+id
        let (parent,identity)=try Pair.openParent(URL(fileURLWithPath:p.parent,isDirectory:true));defer{close(parent)}
        guard identity==p.parentIdentity,mkdirat(parent,stem,0o700)==0 else{throw ToolError("Cannot create private update journal.")}
        let dir=openat(parent,stem,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard dir>=0 else{throw ToolError("Cannot anchor update journal.")}
        defer{close(dir)}
        let plan=Plan(schema:1,product:Product.id,version:version.text,id:id,app:a,profile:p,profileLock:try lease.stableLockIdentity(for:activeProfile))
        try writeNew("intent.json",bytes:JSONEncoder().encode(plan),in:dir)
        guard fsync(parent)==0 else{throw ToolError("Cannot flush update journal parent.")}
        return try NativeUpdateTransaction(journal:URL(fileURLWithPath:p.parent,isDirectory:true).appendingPathComponent(stem,isDirectory:true),lease:lease)
    }
    init(journal:URL,lease:WorkspaceLease)throws{
        let parent=journal.deletingLastPathComponent().resolvingSymlinksInPath()
        let stem=journal.lastPathComponent
        guard stem.hasPrefix(".native-update-"),let id=UUID(uuidString:String(stem.dropFirst(".native-update-".count))),stem==".native-update-"+id.uuidString else{throw ToolError("Invalid Native update journal name.")}
        let (pfd,identity)=try Pair.openParent(parent);defer{close(pfd)}
        let jfd=openat(pfd,stem,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);guard jfd>=0 else{throw ToolError("Cannot open Native update journal.")}
        var keep=false;defer{if !keep{close(jfd)}}
        var info=stat()
        guard fstat(jfd,&info)==0,info.st_uid==getuid(),info.st_mode&0o077==0,
              let raw=try Self.read("intent.json",in:jfd,maximum:8192)else{throw ToolError("Invalid Native update journal.")}
        let plan=try JSONDecoder().decode(Plan.self,from:raw)
        guard plan.schema==1,plan.product==Product.id,plan.id==id.uuidString,plan.profile.parent==parent.path,plan.profile.parentIdentity==identity,
              (try? NativeSignedUpdate.Version(plan.version)) != nil,
              try lease.stableLockIdentity(for:URL(fileURLWithPath:plan.profile.parent,isDirectory:true).appendingPathComponent(plan.profile.active,isDirectory:true))==plan.profileLock
        else{throw ToolError("Native update journal identity or lease rejected.")}
        try Self.validatePairs(plan.app,plan.profile)
        self.app=try Pair(plan.app);self.profile=try Pair(plan.profile);self.plan=plan;self.journal=parent.appendingPathComponent(stem,isDirectory:true)
        journalFD=jfd;journalIdentity=WorkspaceLease.Identity(info);keep=true
        try validateJournal()
    }
    private func validateJournal()throws{
        var opened=stat(),named=stat()
        guard fstat(journalFD,&opened)==0,lstat(journal.path,&named)==0,WorkspaceLease.Identity(opened)==journalIdentity,
              WorkspaceLease.Identity(named)==journalIdentity,opened.st_uid==getuid(),opened.st_mode&0o077==0,
              let raw=try Self.read("intent.json",in:journalFD,maximum:8192),
              try JSONDecoder().decode(Plan.self,from:raw)==plan else{throw ToolError("Native update journal changed.")}
    }
    private func requireLease(_ lease:WorkspaceLease)throws{
        guard try lease.stableLockIdentity(for:activeProfile)==plan.profileLock else{throw ToolError("Native update workspace lease released.")}
        try validateJournal()
    }
    func decision()throws->Decision{
        try validateJournal()
        let accepted=try Self.read("accepted",in:journalFD,maximum:128),rollback=try Self.read("rolled-back",in:journalFD,maximum:128)
        guard accepted==nil || rollback==nil else{throw ToolError("Conflicting update decisions.")}
        if let accepted{guard accepted==Data(plan.id.utf8)else{throw ToolError("Invalid update acceptance.")};return .accepted}
        if let rollback{guard rollback==Data(plan.id.utf8)else{throw ToolError("Invalid rollback decision.")};return .rolledBack}
        return .pending
    }
    func directions()throws->(app:Direction,profile:Direction){try validateJournal();return(try app.direction(),try profile.direction())}
    /// Re-evaluate both identities before the first exchange. If the process
    /// crashes between swaps, the immutable intent and directory identities
    /// identify the partial state. Unknown identities are never overwritten.
    func exchangeForTrial(lease:WorkspaceLease,afterProfile:()throws->Void={})throws{
        try requireLease(lease);guard try decision() == .pending else{throw ToolError("Update already decided.")}
        _=try directions()
        try profile.exchange(to:.candidate)
        try afterProfile()
        try app.exchange(to:.candidate)
        let final=try directions()
        guard final.app == .candidate,final.profile == .candidate else{throw ToolError("Native update trial exchange incomplete.")}
    }
    /// The caller must first stop/reap failed candidate and prove that no
    /// candidate is running. Reacquire stable lease before calling. Accepted
    /// transactions can never be rolled back through this method.
    func rollbackStoppedCandidate(lease:WorkspaceLease)throws{
        try requireLease(lease)
        guard try decision() != .accepted else{throw ToolError("Accepted Native update cannot be rolled back.")}
        _=try directions()
        try app.exchange(to:.original)
        try profile.exchange(to:.original)
        let final=try directions()
        guard final.app == .original,final.profile == .original else{throw ToolError("Native rollback incomplete.")}
        if try decision() == .pending{try Self.writeNew("rolled-back",bytes:Data(plan.id.utf8),in:journalFD)}
    }
    var transactionID:UUID{UUID(uuidString:plan.id)!}
    struct TrialTicket:Codable,Equatable,Sendable{
        let schema:Int,product:String,challenge:NativeUpdateReadiness.Challenge,helper:NativeUpdateProcessIdentity
    }
    private func requireTrialHelper(_ helper:NativeUpdateProcessIdentity)throws{
        try app.validateParent()
        guard let canonical=realpath(plan.app.parent,nil) else{throw ToolError("Cannot resolve Native trial app parent.")}
        defer{free(canonical)}
        let base=String(cString:canonical),url=URL(fileURLWithPath:helper.path)
        let dir=url.deletingLastPathComponent(),leaf=dir.lastPathComponent,prefix=".native-old-helper-"
        guard dir.deletingLastPathComponent().path==base,url.lastPathComponent=="MooToolJSONWorker",leaf.hasPrefix(prefix),
              let id=UUID(uuidString:String(leaf.dropFirst(prefix.count))),leaf==prefix+id.uuidString,
              try helper.matchesRunningProcess() else{throw ToolError("Native trial helper is not the exact live old-worker stage.")}
    }
    /// Durable challenge before releasing the stable workspace lock. The
    /// helper must be its exact owned old worker; no token arrives from web.
    func createTrialTicket(lease:WorkspaceLease,helper:NativeUpdateProcessIdentity)throws->TrialTicket{
        try requireLease(lease);try requireTrialHelper(helper)
        let current=try directions()
        guard try decision() == .pending,current.app == .candidate,current.profile == .candidate else{throw ToolError("Native trial is not fully exchanged.")}
        let challenge=try NativeUpdateReadiness.Challenge.create(version:.init(plan.version),transaction:transactionID)
        let ticket=TrialTicket(schema:1,product:Product.id,challenge:challenge,helper:helper)
        try Self.writeNew("trial.json",bytes:JSONEncoder().encode(ticket),in:journalFD)
        return ticket
    }
    /// The real candidate passes getppid(), not a supplied PID. A fresh
    /// workspace lease and exact candidate direction are mandatory before
    /// loading anything. Tests exercise the same verification with a real
    /// independent owned synthetic helper process.
    func verifyTrialTicket(lease:WorkspaceLease,nonce:String,expectedParentPID:Int32)throws->TrialTicket{
        try requireLease(lease)
        let current=try directions()
        guard lease.isCurrent(),try decision() == .pending,current.app == .candidate,current.profile == .candidate,
              let raw=try Self.read("trial.json",in:journalFD,maximum:4096) else{throw ToolError("No active Native trial ticket.")}
        let ticket=try JSONDecoder().decode(TrialTicket.self,from:raw)
        guard ticket.schema==1,ticket.product==Product.id,ticket.challenge.valid(),ticket.challenge.transaction==plan.id,
              ticket.challenge.version==plan.version,ticket.challenge.nonce==nonce,ticket.helper.pid==expectedParentPID else{throw ToolError("Native trial ticket identity rejected.")}
        try requireTrialHelper(ticket.helper)
        return ticket
    }
    /// Production candidate checks its own actual running executable after
    /// acquiring the exact candidate lease. It cannot self-authorize by
    /// guessing a token or passing an arbitrary helper PID on argv.
    func authenticateCurrentCandidate(lease:WorkspaceLease,nonce:String,version:NativeSignedUpdate.Version)throws->TrialTicket{
        guard NativeSignedUpdate.configured,version.text==plan.version else{throw ToolError("Native trial trust/version unavailable.")}
        let ticket=try verifyTrialTicket(lease:lease,nonce:nonce,expectedParentPID:getppid())
        guard let canonical=realpath(plan.app.parent,nil)else{throw ToolError("Native active app path unavailable.")};defer{free(canonical)}
        let app=URL(fileURLWithPath:String(cString:canonical),isDirectory:true).appendingPathComponent(plan.app.active,isDirectory:true)
        let installed=try NativeUpdateInstalledBundle.inspect(app:app,version:version)
        _=try NativeUpdateProcessIdentity.capture(pid:getpid(),expectedExecutable:installed.main)
        return ticket
    }
    /// The original coordinator stays alive after releasing the profile
    /// lease. The exact new child holds that same stable lock, proves its
    /// PID/nonce/version and real painted state. The helper then commits the
    /// durable decision without trying to acquire the child's lock.
    func acceptVerifiedChild(_ proof:NativeUpdateReadiness.Verified,childIsStillRunning:()->Bool)throws{
        try validateJournal()
        guard proof.challenge.transaction==plan.id,proof.challenge.version==plan.version,
              proof.challenge.product==Product.id,proof.pid>1,childIsStillRunning(),kill(proof.pid,0)==0,
              try decision() != .rolledBack else{throw ToolError("Native trial child proof rejected.")}
        let before=try directions()
        guard before.app == .candidate,before.profile == .candidate else{throw ToolError("Native trial is not fully active.")}
        let lockName="."+plan.profile.active+".mootool-native.lock"
        let lock=openat(profile.fd,lockName,O_RDWR|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC)
        guard lock>=0 else{throw ToolError("Native trial lock missing.")}
        defer{close(lock)}
        var actual=stat(),named=stat()
        guard fstat(lock,&actual)==0,actual.st_mode&S_IFMT==S_IFREG,actual.st_uid==getuid(),actual.st_nlink==1,actual.st_mode&0o077==0,
              WorkspaceLease.Identity(actual)==plan.profileLock,fstatat(profile.fd,lockName,&named,AT_SYMLINK_NOFOLLOW)==0,
              WorkspaceLease.Identity(named)==plan.profileLock else{throw ToolError("Native trial lock identity changed.")}
        if flock(lock,LOCK_EX|LOCK_NB)==0{
            _=flock(lock,LOCK_UN)
            throw ToolError("Native trial child has not retained the workspace lock.")
        }
        guard errno==EWOULDBLOCK,childIsStillRunning(),kill(proof.pid,0)==0 else{throw ToolError("Native trial child no longer running.")}
        let after=try directions()
        guard after.app == .candidate,after.profile == .candidate else{throw ToolError("Native trial identity changed.")}
        if try decision() == .pending{try Self.writeNew("accepted",bytes:Data(plan.id.utf8),in:journalFD)}
    }
    /// Real helper entry: tie the nonce/lock proof to the actual owned
    /// executable and original process birth, not merely the numeric PID.
    /// The lower-level lock proof is exercised by separate synthetic tests.
    func acceptNativeChild(_ proof:NativeUpdateReadiness.Verified,identity:NativeUpdateProcessIdentity,childIsStillRunning:()->Bool)throws{
        try app.validateParent()
        guard let canonical=realpath(plan.app.parent,nil)else{throw ToolError("Native application parent cannot be resolved.")}
        defer{free(canonical)}
        // Resolve only the anchored parent (Foundation's /tmp alias may
        // differ from the kernel path); never follow a candidate executable
        // or intermediate bundle path to another application.
        let expected=String(cString:canonical)+"/"+plan.app.active+"/Contents/MacOS/MooToolNextNative"
        guard proof.pid==identity.pid,identity.path==expected,childIsStillRunning(),try identity.matchesRunningProcess() else{throw ToolError("Native candidate executable identity rejected.")}
        try acceptVerifiedChild(proof,childIsStillRunning:{childIsStillRunning() && (try? identity.matchesRunningProcess())==true})
    }
    /// Ordinary launches must not open a half-replaced profile after a helper
    /// crash. Only the separately authenticated trial/recovery entry may use
    /// a pending journal. Never automatically erase or resolve unknown state.
    private static func journals(lease:WorkspaceLease)throws->[NativeUpdateTransaction]{
        let active=lease.activeDirectoryForUpdate
        guard lease.isCurrent()else{throw ToolError("Native update startup lease changed.")}
        let parent=active.deletingLastPathComponent()
        let (parentFD,identity)=try Pair.openParent(parent);defer{close(parentFD)}
        // Enumerate names only through the anchored directory descriptor. A
        // bounded number of matching journal names may be examined.
        let dupFD=openat(parentFD,".",O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard dupFD>=0 else{throw ToolError("Cannot inspect Native update state.")}
        guard let listing=fdopendir(dupFD)else{close(dupFD);throw ToolError("Cannot inspect Native update state.")}
        defer{closedir(listing)}
        var matching=0, result:[NativeUpdateTransaction]=[]
        while true{
            errno=0
            guard let entry=readdir(listing)else{
                guard errno==0 else{throw ToolError("Cannot enumerate Native update state.")};break
            }
            let name=withUnsafePointer(to:&entry.pointee.d_name){ptr in
                ptr.withMemoryRebound(to:CChar.self,capacity:Int(MAXNAMLEN)+1){String(cString:$0)}
            }
            guard name.hasPrefix(".native-update-") else{continue}
            matching+=1
            guard matching<=256,let id=UUID(uuidString:String(name.dropFirst(".native-update-".count))),name==".native-update-"+id.uuidString else{throw ToolError("Unrecognized Native update journal; original data preserved.")}
            let fd=openat(parentFD,name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
            guard fd>=0 else{throw ToolError("Cannot inspect Native update journal.")}
            let plan:Plan
            do{
                defer{close(fd)}
                var a=stat(),named=stat()
                guard fstat(fd,&a)==0,a.st_uid==getuid(),a.st_mode&0o077==0,
                      fstatat(parentFD,name,&named,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(a)==WorkspaceLease.Identity(named),
                      let raw=try Self.read("intent.json",in:fd,maximum:8192)else{throw ToolError("Unrecognized Native update journal; original data preserved.")}
                plan=try JSONDecoder().decode(Plan.self,from:raw)
                guard plan.schema==1,plan.product==Product.id,plan.id==id.uuidString,
                      plan.profile.parent==parent.path,plan.profile.parentIdentity==identity,
                      Pair.validLeaf(plan.profile.active)else{throw ToolError("Unrecognized Native update journal; original data preserved.")}
            }
            guard plan.profile.active==active.lastPathComponent else{continue}
            let tx=try NativeUpdateTransaction(journal:parent.appendingPathComponent(name,isDirectory:true),lease:lease)
            result.append(tx)
        }
        guard lease.isCurrent() else{throw ToolError("Native update startup lease changed.")}
        return result
    }
    static func requireNoPendingUpdate(lease:WorkspaceLease)throws{
        for tx in try journals(lease:lease){
            guard try tx.decision() != .pending else{throw ToolError("Native update recovery required. The workspace is preserved; do not edit either copy.")}
        }
    }
    deinit{close(journalFD)}
}

extension NativeUpdateTransaction {
    struct RetirementFile:Codable,Equatable{
        let directory:String,name:String,parent:WorkspaceLease.Identity
        let directoryID:WorkspaceLease.Identity,fileID:WorkspaceLease.Identity
        let size:Int,sha256:String,sha512:String?
        let mtimeSeconds:Int64,mtimeNanos:Int64,ctimeSeconds:Int64,ctimeNanos:Int64
    }
    struct Retirement:Codable,Equatable{
        let schema:Int,product:String,id:String,oldVersion:String,oldFingerprint:String
        let helper:NativeUpdateProcessIdentity
        let worker:RetirementFile,download:RetirementFile
    }
    private static func hex<D:Digest>(_ digest:D)->String{digest.map{String(format:"%02x",$0)}.joined()}
    private func canonicalAppParent()throws->URL{
        try app.validateParent()
        guard let resolved=realpath(plan.app.parent,nil)else{throw ToolError("Native app parent unavailable.")}
        defer{free(resolved)}
        return URL(fileURLWithPath:String(cString:resolved),isDirectory:true)
    }
    private static func safeStage(_ leaf:String,prefix:String)->Bool{
        leaf.hasPrefix(prefix) && UUID(uuidString:String(leaf.dropFirst(prefix.count))).map{prefix+$0.uuidString==leaf}==true
    }
    /// Capture only files in a known same-parent private stage; the content
    /// digest is checked during registration and again immediately before
    /// removal. No wildcard or directory recursion is used for temp files.
    private static func captureFile(parent:Pair,leaf:String,name:String,sha256:String,sha512:String?)throws->RetirementFile{
        try parent.validateParent()
        guard Pair.validLeaf(leaf),Pair.validLeaf(name)else{throw ToolError("Invalid Native retirement file name.")}
        let dir=openat(parent.fd,leaf,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard dir>=0 else{throw ToolError("Native retirement stage unavailable.")};defer{close(dir)}
        var d=stat(),dn=stat(),f=stat(),fn=stat(),after=stat()
        guard fstat(dir,&d)==0,d.st_uid==getuid(),d.st_mode&0o077==0,
              fstatat(parent.fd,leaf,&dn,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(d)==WorkspaceLease.Identity(dn)else{throw ToolError("Unsafe Native retirement stage.")}
        let fd=openat(dir,name,O_RDONLY|O_NOFOLLOW|O_CLOEXEC|O_NONBLOCK)
        guard fd>=0 else{throw ToolError("Cannot anchor Native retirement file.")}
        let stream=FileHandle(fileDescriptor:fd,closeOnDealloc:true);defer{try? stream.close()}
        guard fstat(fd,&f)==0,f.st_mode&S_IFMT==S_IFREG,f.st_uid==getuid(),f.st_mode&0o077==0,
              f.st_nlink==1,(1...256*1024*1024).contains(f.st_size) else{throw ToolError("Unsafe Native retirement file.")}
        var h256=SHA256(),h512=SHA512(),count=0
        while count<Int(f.st_size){
            let bytes=try stream.read(upToCount:min(65536,Int(f.st_size)-count)) ?? Data()
            guard !bytes.isEmpty else{throw ToolError("Native retirement file shortened.")}
            count+=bytes.count;h256.update(data:bytes);h512.update(data:bytes)
        }
        guard try (stream.read(upToCount:1) ?? Data()).isEmpty,Self.hex(h256.finalize())==sha256,
              sha512.map({Self.hex(h512.finalize())==$0}) ?? true,
              fstat(fd,&after)==0,WorkspaceLease.Identity(f)==WorkspaceLease.Identity(after),f.st_size==after.st_size,
              f.st_ctimespec.tv_sec==after.st_ctimespec.tv_sec,f.st_ctimespec.tv_nsec==after.st_ctimespec.tv_nsec,
              fstatat(dir,name,&fn,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(f)==WorkspaceLease.Identity(fn)
        else{throw ToolError("Native retirement file changed or digest mismatched.")}
        return RetirementFile(directory:leaf,name:name,parent:parent.plan.parentIdentity,directoryID:WorkspaceLease.Identity(d),fileID:WorkspaceLease.Identity(f),size:count,sha256:sha256,sha512:sha512,mtimeSeconds:Int64(f.st_mtimespec.tv_sec),mtimeNanos:Int64(f.st_mtimespec.tv_nsec),ctimeSeconds:Int64(f.st_ctimespec.tv_sec),ctimeNanos:Int64(f.st_ctimespec.tv_nsec))
    }
    /// Only exact authenticated handoff artifacts can become eligible; no
    /// user backup profile is ever registered for retirement.
    func recordRetirement(lease:WorkspaceLease,handoff:NativeUpdateHandoffPlan,ticket:TrialTicket,verified:NativeSignedUpdate.Verified)throws{
        try requireLease(lease)
        guard try decision() == .pending,try directions().app == .candidate,try directions().profile == .candidate,
              ticket.challenge.transaction==plan.id,verified.version.text==plan.version,
              Self.safeStage(handoff.helperLeaf,prefix:".native-old-helper-"),
              Self.safeStage(handoff.downloadLeaf,prefix:"."+plan.profile.active+".native-download-"),
              handoff.archiveName==verified.asset.name else{throw ToolError("Native retirement registration rejected.")}
        let oldURL=try canonicalAppParent().appendingPathComponent(plan.app.retained,isDirectory:true)
        let old=try NativeUpdateInstalledBundle.inspect(app:oldURL,version:.init(handoff.installedVersion))
        try old.revalidate()
        let fingerprint=Self.hex(try WorkspaceRestore.fingerprint(oldURL))
        let worker=try Self.captureFile(parent:app,leaf:handoff.helperLeaf,name:"MooToolJSONWorker",sha256:handoff.helperSHA256,sha512:nil)
        let download=try Self.captureFile(parent:profile,leaf:handoff.downloadLeaf,name:handoff.archiveName,sha256:verified.asset.sha256,sha512:verified.asset.sha512)
        guard download.size==verified.asset.size,worker.fileID.inode==ticket.helper.inode,worker.fileID.device==ticket.helper.device,
              ticket.helper.path==(try canonicalAppParent().path)+"/"+handoff.helperLeaf+"/MooToolJSONWorker"else{throw ToolError("Native retirement helper or download identity changed.")}
        let record=Retirement(schema:1,product:Product.id,id:plan.id,oldVersion:handoff.installedVersion,oldFingerprint:fingerprint,helper:ticket.helper,worker:worker,download:download)
        try Self.writeNew("retention.json",bytes:JSONEncoder().encode(record),in:journalFD)
    }

    /// A read-only date/identity gate. Even a pending or rolled-back journal
    /// with a forged modification time is not eligible.
    func retentionEligible(now:Date)throws->Bool{
        try validateJournal()
        guard try decision() == .accepted,try Self.read("retention.json",in:journalFD,maximum:8192) != nil,
              try Self.read("retired",in:journalFD,maximum:128)==nil else{return false}
        var accepted=stat()
        guard fstatat(journalFD,"accepted",&accepted,AT_SYMLINK_NOFOLLOW)==0,
              accepted.st_mode&S_IFMT==S_IFREG,accepted.st_uid==getuid(),accepted.st_nlink==1 else{return false}
        let time=Date(timeIntervalSince1970:TimeInterval(accepted.st_mtimespec.tv_sec))
        return now.timeIntervalSince(time)>=7*86400
    }

    private static func unlinkExact(_ entry:RetirementFile,parent:Pair)throws{
        let checked=try captureFile(parent:parent,leaf:entry.directory,name:entry.name,sha256:entry.sha256,sha512:entry.sha512)
        guard checked==entry else{throw ToolError("Native retirement file identity changed.")}
        let fd=openat(parent.fd,entry.directory,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard fd>=0 else{throw ToolError("Cannot anchor retirement stage for cleanup.")};defer{close(fd)}
        var d=stat(),n=stat(),f=stat()
        guard fstat(fd,&d)==0,WorkspaceLease.Identity(d)==entry.directoryID,
              fstatat(parent.fd,entry.directory,&n,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(n)==entry.directoryID,
              fstatat(fd,entry.name,&f,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(f)==entry.fileID,f.st_mode&S_IFMT==S_IFREG,
              f.st_nlink==1,f.st_uid==getuid(),f.st_size==entry.size,
              Int64(f.st_mtimespec.tv_sec)==entry.mtimeSeconds,Int64(f.st_mtimespec.tv_nsec)==entry.mtimeNanos,
              Int64(f.st_ctimespec.tv_sec)==entry.ctimeSeconds,Int64(f.st_ctimespec.tv_nsec)==entry.ctimeNanos else{throw ToolError("Native retirement file changed before unlink.")}
        // Remove one exact verified file, and only an empty directory. Any
        // unexpected additional file is preserved without recursion.
        guard unlinkat(fd,entry.name,0)==0,fsync(fd)==0 else{throw ToolError("Native retirement unlink failed.")}
        if fstatat(parent.fd,entry.directory,&n,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(n)==entry.directoryID{
            if unlinkat(parent.fd,entry.directory,AT_REMOVEDIR)==0{_ = fsync(parent.fd)}
        }
    }

    /// Cleanup only a confirmed success, seven days old, while the active
    /// trusted app owns the standard lease. Retired app goes to recoverable
    /// Trash; only exact private staging worker/ZIP are unlinked. Old profile
    /// copies and journals are never removed by this maintenance.
    func retireConfirmed(lease:WorkspaceLease,current:NativeUpdateInstalledBundle,now:Date,
                         trash:(URL)throws->Void)throws->Bool{
        try requireLease(lease)
        guard lease.isCurrent(),try retentionEligible(now:now),current.app.path==(try canonicalAppParent().path)+"/"+plan.app.active,
              current.version >= (try NativeSignedUpdate.Version(plan.version)),
              let raw=try Self.read("retention.json",in:journalFD,maximum:8192) else{return false}
        let item=try JSONDecoder().decode(Retirement.self,from:raw)
        guard item.schema==1,item.product==Product.id,item.id==plan.id,
              Self.safeStage(String(plan.app.retained.dropLast(4)),prefix:".native-update-app-"),plan.app.retained.hasSuffix(".app"),
              Self.safeStage(item.worker.directory,prefix:".native-old-helper-"),
              Self.safeStage(item.download.directory,prefix:"."+plan.profile.active+".native-download-"),
              item.worker.name=="MooToolJSONWorker",item.download.name.hasSuffix(".zip"),
              item.worker.fileID.device==item.helper.device,item.worker.fileID.inode==item.helper.inode else{throw ToolError("Unrecognized Native retirement record.")}
        try current.revalidate()
        let oldURL=try canonicalAppParent().appendingPathComponent(plan.app.retained,isDirectory:true)
        try app.validateParent()
        guard try Pair.directoryIdentity(app.fd,plan.app.retained)==plan.app.original,
              try Pair.directoryIdentity(app.fd,plan.app.active) != plan.app.original else{return false}
        let old=try NativeUpdateInstalledBundle.inspect(app:oldURL,version:.init(item.oldVersion))
        guard Self.hex(try WorkspaceRestore.fingerprint(oldURL))==item.oldFingerprint else{return false}
        // Do not retire a retained GUI app while it is running. The previous
        // helper's actual birth must also be positively absent.
        let running=NSRunningApplication.runningApplications(withBundleIdentifier:Product.bundleID)
        guard !running.contains(where:{!$0.isTerminated && $0.bundleURL?.standardizedFileURL.resolvingSymlinksInPath().path==oldURL.standardizedFileURL.resolvingSymlinksInPath().path})else{return false}
        try item.helper.waitForOriginalExit(timeout:0.2)
        guard try Self.captureFile(parent:app,leaf:item.worker.directory,name:item.worker.name,sha256:item.worker.sha256,sha512:item.worker.sha512)==item.worker,
              try Self.captureFile(parent:profile,leaf:item.download.directory,name:item.download.name,sha256:item.download.sha256,sha512:item.download.sha512)==item.download,
              lease.isCurrent() else{return false}
        try old.revalidate();guard try Pair.directoryIdentity(app.fd,plan.app.retained)==plan.app.original else{return false}
        // Recoverable retirement. The closure is fixed to Trash by the
        // public production entry; synthetic tests can use isolated storage.
        try trash(oldURL)
        try Self.unlinkExact(item.worker,parent:app)
        try Self.unlinkExact(item.download,parent:profile)
        try Self.writeNew("retired",bytes:Data(plan.id.utf8),in:journalFD)
        return true
    }

    /// Keep completed journal evidence without allowing hundreds of historical
    /// decisions to exhaust the bounded pending-intent scanner. Only finalized
    /// success with recorded retirement, or a positively rolled-back decision
    /// aged seven days, can be moved. The adjacent retained profiles stay put.
    func archiveCompletedJournal(lease:WorkspaceLease,now:Date)throws->Bool{
        try requireLease(lease)
        let verdict=try decision()
        let marker:String
        switch verdict{
        case .pending:return false
        case .accepted:
            guard try Self.read("retired",in:journalFD,maximum:128)==Data(plan.id.utf8) else{return false}
            marker="accepted"
        case .rolledBack:marker="rolled-back"
        }
        var m=stat()
        guard fstatat(journalFD,marker,&m,AT_SYMLINK_NOFOLLOW)==0,m.st_mode&S_IFMT==S_IFREG,
              m.st_uid==getuid(),m.st_nlink==1,
              now.timeIntervalSince1970-TimeInterval(m.st_mtimespec.tv_sec)>=7*86400 else{return false}
        let parent=journal.deletingLastPathComponent(),(pfd,pid)=try Pair.openParent(parent);defer{close(pfd)}
        let from=journal.lastPathComponent,to=".native-history-"+plan.id
        var named=stat()
        guard pid==plan.profile.parentIdentity,from==".native-update-"+plan.id,
              fstatat(pfd,from,&named,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(named)==journalIdentity,
              named.st_mode&S_IFMT==S_IFDIR,named.st_uid==getuid(),named.st_mode&0o077==0,
              renameatx_np(pfd,from,pfd,to,UInt32(RENAME_EXCL))==0 else{return false}
        guard fstatat(pfd,to,&named,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(named)==journalIdentity,
              fsync(pfd)==0 else{throw ToolError("Native archived journal identity uncertain.")}
        return true
    }
    static func performMaintenance(lease:WorkspaceLease,current:NativeUpdateInstalledBundle,now:Date)throws->Int{
        try requireNoPendingUpdate(lease:lease)
        var count=0,examined=0
        for tx in try journals(lease:lease){
            // Bounded work per launch. A changed/partially retired artifact
            // is conservatively retained, never guessed at or rewritten.
            guard count<2,examined<8 else{break}
            examined+=1
            if (try? tx.retireConfirmed(lease:lease,current:current,now:now,trash:{url in
                try FileManager.default.trashItem(at:url,resultingItemURL:nil)
            }))==true{count+=1}
            _=try? tx.archiveCompletedJournal(lease:lease,now:now)
        }
        return count
    }
}

/// A local human-readable recovery map. No private content is returned and no
/// uncertain transaction is automatically reversed by ordinary startup.
public struct NativeUpdateRecoveryReport: Sendable, Equatable {
    public let transaction:String
    public let activeApplication:URL,retainedApplication:URL
    public let activeProfile:URL,retainedProfile:URL
    public let applicationState:String,profileState:String
    public var paths:[URL]{[activeApplication,retainedApplication,activeProfile,retainedProfile]}
}

extension NativeUpdateTransaction{
    static func recoveryReports(lease:WorkspaceLease)throws->[NativeUpdateRecoveryReport]{
        var reports:[NativeUpdateRecoveryReport]=[]
        for tx in try journals(lease:lease) where try tx.decision() == .pending{
            let a=tx.plan.app,p=tx.plan.profile
            let ap=URL(fileURLWithPath:a.parent,isDirectory:true),pp=URL(fileURLWithPath:p.parent,isDirectory:true)
            reports.append(NativeUpdateRecoveryReport(transaction:tx.plan.id,
                activeApplication:ap.appendingPathComponent(a.active,isDirectory:true),
                retainedApplication:ap.appendingPathComponent(a.retained,isDirectory:true),
                activeProfile:pp.appendingPathComponent(p.active,isDirectory:true),
                retainedProfile:pp.appendingPathComponent(p.retained,isDirectory:true),
                applicationState:(try? tx.app.direction().rawValue) ?? "uncertain",
                profileState:(try? tx.profile.direction().rawValue) ?? "uncertain"))
        }
        return reports
    }
}

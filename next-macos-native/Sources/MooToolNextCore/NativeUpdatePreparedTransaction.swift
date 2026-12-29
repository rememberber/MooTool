import Foundation
import Darwin
import CryptoKit

/// Prepare both same-parent candidate directories from an authenticated
/// archive and a complete profile clone. The installed app and original
/// profile remain untouched until the separate confirmed trial exchange.
/// Caller must hold the standard-profile lease after the old app exits.
struct NativeUpdatePreparedTransaction {
    let transaction:NativeUpdateTransaction
    let old:NativeUpdateInstalledBundle,candidate:NativeUpdateInstalledBundle
    let profile:NativeUpdateProfileClone.Prepared
    private let appFingerprint:SHA256.Digest
    static func prepare(old:NativeUpdateInstalledBundle,verified:NativeSignedUpdate.Verified,archive:Data,lease:WorkspaceLease)throws->Self{
        guard lease.isCurrent(),verified.version>old.version,archive.count==verified.asset.size,
              SHA256.hash(data:archive).map({String(format:"%02x",$0)}).joined()==verified.asset.sha256,
              SHA512.hash(data:archive).map({String(format:"%02x",$0)}).joined()==verified.asset.sha512 else{throw ToolError("Native prepared transaction archive identity rejected.")}
        try lease.requireOrdinaryStartup();try old.revalidate();try lease.acceptVerifiedUpdate(verified)
        let parent=old.parent,pfd=open(parent.path,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard pfd>=0 else{throw ToolError("Cannot anchor candidate Native app parent.")};defer{close(pfd)}
        var p=stat(),named=stat();guard fstat(pfd,&p)==0,p.st_uid==getuid(),p.st_mode&0o022==0,lstat(parent.path,&named)==0,WorkspaceLease.Identity(p)==WorkspaceLease.Identity(named) else{throw ToolError("Candidate Native app parent changed.")}
        let stageLeaf=".native-package-"+UUID().uuidString
        guard mkdirat(pfd,stageLeaf,0o700)==0 else{throw ToolError("Cannot create exclusive Native extraction stage.")}
        let stage=parent.appendingPathComponent(stageLeaf,isDirectory:true),sfd=openat(pfd,stageLeaf,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
        guard sfd>=0 else{throw ToolError("Cannot anchor Native extraction stage.")};defer{close(sfd)}
        var before=stat();guard fstat(sfd,&before)==0,before.st_uid==getuid(),before.st_mode&0o077==0 else{throw ToolError("Native extraction stage invalid.")}
        let extracted=try NativeUpdateArchive.extractAndVerify(archive,stage:stage,version:verified.version,arch:verified.asset.arch)
        let inner=extracted.lastPathComponent
        var e=stat(),stageNamed=stat()
        guard extracted.deletingLastPathComponent().path==stage.path,
              fstatat(sfd,inner,&e,AT_SYMLINK_NOFOLLOW)==0,e.st_mode&S_IFMT==S_IFDIR,e.st_uid==getuid(),e.st_mode&0o077==0,
              fstatat(pfd,stageLeaf,&stageNamed,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(before)==WorkspaceLease.Identity(stageNamed),
              lstat(parent.path,&named)==0,WorkspaceLease.Identity(p)==WorkspaceLease.Identity(named),lease.isCurrent()else{throw ToolError("Native extraction identity changed.")}
        let fingerprint=try WorkspaceRestore.fingerprint(extracted)
        let candidateLeaf=".native-update-app-"+UUID().uuidString+".app"
        guard renameatx_np(sfd,inner,pfd,candidateLeaf,UInt32(RENAME_EXCL))==0,fsync(sfd)==0,fsync(pfd)==0 else{throw ToolError("Cannot retain Native candidate as exclusive same-parent app.")}
        // Leave empty stage or any unexpected files intact. No broad cleanup
        // occurs here; recovery/retention owns precisely identified stages.
        let candidateURL=parent.appendingPathComponent(candidateLeaf,isDirectory:true)
        var moved=stat();guard fstatat(pfd,candidateLeaf,&moved,AT_SYMLINK_NOFOLLOW)==0,WorkspaceLease.Identity(moved)==WorkspaceLease.Identity(e),
              try WorkspaceRestore.fingerprint(candidateURL)==fingerprint else{throw ToolError("Native candidate moved identity or bytes changed.")}
        let candidate=try NativeUpdateInstalledBundle.inspect(app:candidateURL,version:verified.version)
        let clone=try NativeUpdateProfileClone.prepare(lease:lease);try NativeUpdateProfileClone.validate(clone,lease:lease)
        try old.revalidate();try candidate.revalidate()
        guard try WorkspaceRestore.fingerprint(candidateURL)==fingerprint else{throw ToolError("Native candidate changed before intent.")}
        let tx=try NativeUpdateTransaction.prepare(app:old.app,candidateApp:candidateURL,profile:lease.activeDirectoryForUpdate,candidateProfile:clone.candidate,version:verified.version,lease:lease)
        return Self(transaction:tx,old:old,candidate:candidate,profile:clone,appFingerprint:fingerprint)
    }
    func exchangeForTrial(lease:WorkspaceLease)throws{
        try old.revalidate();try candidate.revalidate();try NativeUpdateProfileClone.validate(profile,lease:lease)
        guard try WorkspaceRestore.fingerprint(candidate.app)==appFingerprint else{throw ToolError("Native candidate changed before exchange.")}
        try transaction.exchangeForTrial(lease:lease)
        try validateExchangedCandidate()
    }
    /// Call again before launching the exact new executable. If validation
    /// fails, the coordinator must recover/roll back before normal startup.
    func validateExchangedCandidate()throws{
        guard try transaction.decision() == .pending,try transaction.directions().app == .candidate,
              try transaction.directions().profile == .candidate,
              try WorkspaceRestore.fingerprint(old.app)==appFingerprint else{throw ToolError("Exchanged Native candidate identity or signed bytes changed.")}
        _=try NativeUpdateInstalledBundle.inspect(app:old.app,version:candidate.version)
    }
}

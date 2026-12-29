import Foundation
import Darwin

/// Narrow app-facing entry for an already verified private ZIP. Only the
/// actual packaged old app with the standard workspace lease can start it.
/// This object owns a single helper; preparation is not restart consent.
public final class NativeUpdateParentPreparation:@unchecked Sendable {
    private let session: NativeUpdateHandoffSession
    private let lock=NSLock()
    private var closed=false
    private init(_ session:NativeUpdateHandoffSession){self.session=session}

    public static func prepare(verified:NativeSignedUpdate.Verified,downloaded:NativeDownloadedUpdate,
                               lease:WorkspaceLease)throws->NativeUpdateParentPreparation{
        guard NativeSignedUpdate.configured,lease.isCurrent(),
              Bundle.main.bundleIdentifier==Product.bundleID,
              let installedVersion=Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String
        else{throw ToolError("Native trusted restart is unavailable.")}
        let old=try NativeUpdateInstalledBundle.inspect(app:Bundle.main.bundleURL,version:.init(installedVersion))
        _=try NativeUpdateProcessIdentity.capture(pid:getpid(),expectedExecutable:old.main)
        let staged=try old.stageOldHelper()
        let plan=try NativeUpdateHandoffPlan.createProduction(installed:old,staged:staged,downloaded:downloaded,raw:verified.rawEnvelope,lease:lease)
        return NativeUpdateParentPreparation(try NativeUpdateHandoffSession.start(plan:plan,installed:old))
    }
    public func commitConfirmedRestart()throws{
        lock.lock();defer{lock.unlock()}
        guard !closed else{throw ToolError("Native restart preparation already closed.")}
        do{try session.commit();closed=true}catch{closed=true;session.cancel();throw error}
    }
    public func cancel(){
        lock.lock();defer{lock.unlock()}
        if !closed{closed=true;session.cancel()}
    }
    deinit{cancel()}
}

public enum NativeUpdateMaintenance {
    @discardableResult public static func retireConfirmed(lease:WorkspaceLease)throws->Int{
        guard NativeSignedUpdate.configured,lease.isCurrent(),
              Bundle.main.bundleIdentifier==Product.bundleID,
              lease.activeDirectoryForUpdate.standardizedFileURL.resolvingSymlinksInPath()==Product.dataDirectory.standardizedFileURL.resolvingSymlinksInPath(),
              let version=Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String else{return 0}
        let current=try NativeUpdateInstalledBundle.inspect(app:Bundle.main.bundleURL,version:.init(version))
        return try NativeUpdateTransaction.performMaintenance(lease:lease,current:current,now:Date())
    }
}

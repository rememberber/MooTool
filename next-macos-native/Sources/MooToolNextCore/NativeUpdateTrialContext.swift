import Foundation

/// A candidate's GUI may access only its validated trial profile/lease and
/// isolated preference domain. Ordinary app startup remains blocked while
/// the journal is pending. The candidate reports a real painted frame and
/// then exits on the durable accepted decision; the helper relaunches the
/// same accepted app in its ordinary preference domain.
public final class NativeUpdateTrialContext:@unchecked Sendable{
    public enum State{case waiting,accepted,failed}
    public let lease:WorkspaceLease
    public let profile:URL
    public let preferenceSuite:String
    private let transaction:NativeUpdateTransaction,ticket:NativeUpdateTransaction.TrialTicket,version:NativeSignedUpdate.Version
    private var didSignal=false
    private let lock=NSLock()
    private init(lease:WorkspaceLease,profile:URL,transaction:NativeUpdateTransaction,ticket:NativeUpdateTransaction.TrialTicket,version:NativeSignedUpdate.Version){
        self.lease=lease;self.profile=profile;self.transaction=transaction;self.ticket=ticket;self.version=version
        preferenceSuite=Product.trialPreferenceSuite(transaction.transactionID)
    }
    /// Must be called before any ordinary store or default preference domain
    /// is loaded. No arbitrary data path, root, helper PID or journal path is
    /// accepted on argv. Production trust is still empty in this milestone.
    public static func openProduction(arguments:[String]=CommandLine.arguments)throws->NativeUpdateTrialContext?{
        guard arguments.contains(Product.trialArgument)else{return nil}
        guard NativeSignedUpdate.configured,arguments.count==4,arguments[1]==Product.trialArgument,
              ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"]==nil,
              let id=UUID(uuidString:arguments[2]),id.uuidString==arguments[2],arguments[3].utf8.count==64,
              let current=Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String else{throw ToolError("Native trial invocation rejected.")}
        let profile=Product.dataDirectory,lease=try WorkspaceLease(directory:profile),version=try NativeSignedUpdate.Version(current)
        let journal=profile.deletingLastPathComponent().appendingPathComponent(".native-update-"+id.uuidString,isDirectory:true)
        let tx=try NativeUpdateTransaction(journal:journal,lease:lease)
        let ticket=try tx.authenticateCurrentCandidate(lease:lease,nonce:arguments[3],version:version)
        return NativeUpdateTrialContext(lease:lease,profile:profile,transaction:tx,ticket:ticket,version:version)
    }
    public func signalPainted()throws{
        lock.lock();defer{lock.unlock()}
        guard !didSignal else{return}
        _=try transaction.authenticateCurrentCandidate(lease:lease,nonce:ticket.challenge.nonce,version:version)
        try NativeUpdateReadiness.signal(ticket.challenge,directory:transaction.journal,lease:lease,painted:true,version:version)
        didSignal=true
    }
    public func decision()throws->State{
        lock.lock();defer{lock.unlock()}
        guard lease.isCurrent() else{return .failed}
        switch try transaction.decision(){case .accepted:return didSignal ? .accepted:.failed;case .rolledBack:return .failed;case .pending:
            guard try ticket.helper.matchesRunningProcess()else{return .failed};return .waiting}
    }
}

/// Copy only the existing ordinary preference domain into a new one-time
/// trial suite. No trial preferences are promoted automatically; after a
/// confirmed trial, the ordinary app reopens using the untouched old domain.
enum NativeUpdateTrialPreferences{
    static func prepare(source:UserDefaults,sourceDomain:String,id:UUID)throws->String{
        let target=Product.trialPreferenceSuite(id)
        guard target != sourceDomain,let suite=UserDefaults(suiteName:target),suite.persistentDomain(forName:target)==nil else{throw ToolError("Native trial preference suite already exists.")}
        let original=source.persistentDomain(forName:sourceDomain) ?? [:]
        let bytes=try PropertyListSerialization.data(fromPropertyList:original,format:.binary,options:0)
        guard bytes.count<=1024*1024 else{throw ToolError("Native preference snapshot exceeds bounded trial size.")}
        suite.setPersistentDomain(original,forName:target)
        guard suite.synchronize(),let copy=suite.persistentDomain(forName:target),NSDictionary(dictionary:original).isEqual(to:copy) else{throw ToolError("Native trial preference snapshot could not be verified.")}
        return target
    }
    static func removeConfirmed(id:UUID)throws{
        let target=Product.trialPreferenceSuite(id)
        guard let suite=UserDefaults(suiteName:target)else{throw ToolError("Native trial preference suite unavailable.")}
        suite.removePersistentDomain(forName:target);guard suite.synchronize() else{throw ToolError("Native trial preferences could not be removed.")}
    }
}

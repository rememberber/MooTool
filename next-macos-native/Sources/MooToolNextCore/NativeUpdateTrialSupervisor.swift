import Foundation
import Darwin

/// The old sealed worker coordinates the new app's one-time isolated trial.
/// The app and profile move together; no candidate is accepted solely because
/// its process launched. Unknown identity or lease state leaves the durable
/// journal intact for explicit recovery.
public enum NativeUpdateTrialSupervisor {
    public static let workerArgument = "--native-restart-helper-v1"

    /// Entry for the copied old bundled worker, never a download or shell.
    /// A configured trust anchor and authenticated inherited handoff are
    /// mandatory before stdin is read or the ordinary profile is opened.
    public static func runProduction() throws {
        guard NativeSignedUpdate.configured,
              CommandLine.arguments.count == 2,
              CommandLine.arguments[1] == workerArgument,
              ProcessInfo.processInfo.environment["MOOTOOL_NATIVE_TEST_DATA"] == nil
        else { throw ToolError("Native restart helper invocation rejected.") }
        let ready = try NativeUpdateCommittedHandoff.receive()
        try ready.plan.origin.waitForOriginalExit(timeout: 60)
        let executable = try ready.installed.verifyStagedHelper(
            leaf: ready.plan.helperLeaf, expectedSHA256: ready.plan.helperSHA256)
        let helper = try NativeUpdateProcessIdentity.capture(pid: getpid(), expectedExecutable: executable)

        // Keep precisely one owner of the lease. After the paired exchange,
        // that lease still owns the stable lock but not the active root inode.
        // Releasing it lets only the authenticated candidate open the profile.
        var pair: (NativeUpdatePreparedTransaction, WorkspaceLease)?
        do { pair = try NativeUpdateCommittedHandoff.prepareAfterOriginalExit(ready) }
        catch {
            // No candidate was launched. A new ordinary lease plus exact
            // original bundle seal must both succeed before restarting it.
            // A pending intent or changed identity blocks this path.
            do {
                let lease = try WorkspaceLease(directory: Product.dataDirectory)
                try lease.requireOrdinaryStartup()
                try ready.installed.revalidate()
            }
            try relaunch(app: ready.installed.app, version: ready.installed.version)
            return
        }
        guard let prepared = pair?.0 else { throw ToolError("Native prepared pair was not retained.") }
        let profile = Product.dataDirectory
        let txn = prepared.transaction
        var ticket: NativeUpdateTransaction.TrialTicket?
        var trial: Process?
        var identity: NativeUpdateProcessIdentity?
        var launched = false
        var trialPreferencesCreated = false
        do {
            guard let source = UserDefaults(suiteName: Product.bundleID) else {
                throw ToolError("Native ordinary preference domain unavailable.")
            }
            _ = try NativeUpdateTrialPreferences.prepare(
                source: source, sourceDomain: Product.bundleID, id: txn.transactionID)
            trialPreferencesCreated = true
            try prepared.exchangeForTrial(lease: pair!.1)
            ticket = try txn.createTrialTicket(lease: pair!.1, helper: helper)
            try txn.recordRetirement(lease: pair!.1,handoff:ready.plan,ticket:ticket!,verified:ready.verified)
            try prepared.validateExchangedCandidate()
            let candidate = try NativeUpdateInstalledBundle.inspect(
                app: prepared.old.app, version: prepared.candidate.version)
            pair = nil
            let child = makeProcess(executable: candidate.main,
                                    arguments: [Product.trialArgument,
                                                txn.transactionID.uuidString,
                                                ticket!.challenge.nonce])
            trial = child
            try child.run()
            launched = true
            let identityDeadline = ProcessInfo.processInfo.systemUptime + 1
            while child.isRunning && ProcessInfo.processInfo.systemUptime < identityDeadline {
                if let matched = try? NativeUpdateProcessIdentity.capture(pid: child.processIdentifier, expectedExecutable: candidate.main) {
                    identity = matched; break
                }
                Thread.sleep(forTimeInterval:0.03)
            }
            guard identity != nil else { throw ToolError("Native candidate executable identity could not be verified.") }
            let proof = try awaitReadiness(child: child, identity: identity!,
                                          txn: txn, ticket: ticket!, timeout: 30)
            try txn.acceptNativeChild(proof, identity: identity!,
                                      childIsStillRunning: { child.isRunning })
            // Accepted is durable and can never be rolled back. Candidate exits
            // when it sees acceptance; ordinary relaunch uses old preferences.
            try stopAfterDecision(child, identity: identity!, grace: 10)
            try validateFinal(txn, profile: profile, candidate: true)
            if trialPreferencesCreated { try NativeUpdateTrialPreferences.removeConfirmed(id: txn.transactionID) }
            try relaunch(app: prepared.old.app, version: prepared.candidate.version)
        } catch {
            // If a recheck cannot prove the direct child stopped, preserve both
            // directories/journal. Do not perform an unsafe rollback.
            if launched, let child = trial, child.isRunning {
                if let identity { try stopAfterDecision(child, identity: identity, grace: 0) }
                else {
                    let exitDeadline = ProcessInfo.processInfo.systemUptime + 2
                    while child.isRunning && ProcessInfo.processInfo.systemUptime < exitDeadline { Thread.sleep(forTimeInterval:0.04) }
                    guard !child.isRunning else { throw ToolError("Native trial identity uncertain; recovery required.") }
                }
            }
            if launched, let child = trial, !child.isRunning { child.waitUntilExit() }
            if try txn.decision() == .accepted {
                // Accepted data/app is retained. An ordinary start can be
                // attempted by the user rather than reversing accepted state.
                throw error
            }
            if let pair {
                try txn.rollbackStoppedCandidate(lease: pair.1)
            } else {
                let lease = try WorkspaceLease(directory: profile)
                try txn.rollbackStoppedCandidate(lease: lease)
            }
            pair = nil
            try validateFinal(txn, profile: profile, candidate: false)
            if trialPreferencesCreated { try NativeUpdateTrialPreferences.removeConfirmed(id: txn.transactionID) }
            try relaunch(app: prepared.old.app, version: prepared.old.version)
        }
    }

    private static func makeProcess(executable: URL, arguments: [String]) -> Process {
        let child = Process()
        child.executableURL = executable
        child.arguments = arguments
        child.environment = ["HOME": NSHomeDirectory(), "PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8"]
        child.standardInput = FileHandle.nullDevice
        child.standardOutput = FileHandle.nullDevice
        child.standardError = FileHandle.nullDevice
        return child
    }

    private static func awaitReadiness(child: Process, identity: NativeUpdateProcessIdentity,
                                       txn: NativeUpdateTransaction, ticket: NativeUpdateTransaction.TrialTicket,
                                       timeout: TimeInterval) throws -> NativeUpdateReadiness.Verified {
        guard timeout > 0, timeout <= 30 else { throw ToolError("Invalid Native trial deadline.") }
        let deadline = ProcessInfo.processInfo.systemUptime + timeout
        while ProcessInfo.processInfo.systemUptime < deadline {
            guard child.isRunning, try identity.matchesRunningProcess() else {
                throw ToolError("Native trial child exited before readiness.")
            }
            if let proof = try NativeUpdateReadiness.read(txn.journal, challenge: ticket.challenge,
                                                           expectedPID: child.processIdentifier,
                                                           childIsStillRunning: { child.isRunning && (try? identity.matchesRunningProcess()) == true }) {
                return proof
            }
            Thread.sleep(forTimeInterval: 0.08)
        }
        throw ToolError("Native trial did not paint within its deadline.")
    }

    /// Only our direct birth-matched candidate may be signalled. Reap it
    /// before acquiring the stable lock for a rollback. A visibility error
    /// is not evidence of exit and cannot authorize a destructive swap.
    static func stopAfterDecision(_ child: Process, identity: NativeUpdateProcessIdentity,
                                  grace: TimeInterval) throws {
        guard grace >= 0, grace <= 10, child.processIdentifier == identity.pid else {
            throw ToolError("Native candidate is not the recorded direct child.")
        }
        let deadline = ProcessInfo.processInfo.systemUptime + grace
        while child.isRunning && ProcessInfo.processInfo.systemUptime < deadline {
            guard try identity.matchesRunningProcess() else { break }
            Thread.sleep(forTimeInterval: 0.05)
        }
        if child.isRunning {
            guard try identity.matchesRunningProcess() else { throw ToolError("Native candidate birth no longer certain.") }
            child.terminate()
            let termDeadline = ProcessInfo.processInfo.systemUptime + 3
            while child.isRunning && ProcessInfo.processInfo.systemUptime < termDeadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if child.isRunning {
                guard try identity.matchesRunningProcess(), kill(identity.pid, SIGKILL) == 0 else {
                    throw ToolError("Unable to stop exact Native trial child.")
                }
                let killDeadline = ProcessInfo.processInfo.systemUptime + 3
                while child.isRunning && ProcessInfo.processInfo.systemUptime < killDeadline {
                    Thread.sleep(forTimeInterval: 0.05)
                }
            }
        }
        guard !child.isRunning else { throw ToolError("Native trial did not exit; recovery required.") }
        child.waitUntilExit()
    }

    private static func validateFinal(_ txn: NativeUpdateTransaction, profile: URL, candidate: Bool) throws {
        let lease = try WorkspaceLease(directory: profile)
        let direction: NativeUpdateTransaction.Direction = candidate ? .candidate : .original
        let directions = try txn.directions()
        guard directions.app == direction, directions.profile == direction,
              try txn.decision() == (candidate ? .accepted : .rolledBack), lease.isCurrent()
        else { throw ToolError("Native final update identity is uncertain.") }
        try lease.requireOrdinaryStartup()
    }

    private static func relaunch(app: URL, version: NativeSignedUpdate.Version) throws {
        let checked = try NativeUpdateInstalledBundle.inspect(app: app, version: version)
        let child = makeProcess(executable: checked.main, arguments: [])
        try child.run()
    }
}

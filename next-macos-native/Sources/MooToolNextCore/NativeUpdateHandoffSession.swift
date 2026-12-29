import Foundation
import Darwin

/// Parent side of the private restart handoff. This is deliberately not
/// connected to the app's UI until the candidate's trial/recovery path is
/// complete. Creating a session never implies consent to install.
final class NativeUpdateHandoffSession {
    static let argument="--native-restart-helper-v1"
    private let helper:Process,input:FileHandle,output:FileHandle
    private let identity:NativeUpdateProcessIdentity,nonce:String
    private var committed=false,closed=false
    private init(helper:Process,input:FileHandle,output:FileHandle,identity:NativeUpdateProcessIdentity,nonce:String){
        self.helper=helper;self.input=input;self.output=output;self.identity=identity;self.nonce=nonce
    }
    static func start(plan:NativeUpdateHandoffPlan,installed:NativeUpdateInstalledBundle)throws->NativeUpdateHandoffSession{
        guard NativeSignedUpdate.configured,plan.origin.pid==getpid(),plan.origin.path==installed.main.path,try plan.origin.matchesRunningProcess()else{throw ToolError("Native update handoff trust or parent identity unavailable.")}
        let executable=try installed.verifyStagedHelper(leaf:plan.helperLeaf,expectedSHA256:plan.helperSHA256)
        let inPipe=Pipe(),outPipe=Pipe(),process=Process()
        process.executableURL=executable;process.arguments=[argument];process.standardInput=inPipe;process.standardOutput=outPipe;process.standardError=FileHandle.nullDevice
        process.environment=["HOME":NSHomeDirectory(),"PATH":"/usr/bin:/bin","LANG":"en_US.UTF-8"]
        try process.run()
        var keep=false;defer{
            if !keep{
                try? inPipe.fileHandleForWriting.close();try? outPipe.fileHandleForReading.close()
                if process.isRunning{process.terminate()}
            }
        }
        try inPipe.fileHandleForReading.close();try outPipe.fileHandleForWriting.close()
        let identity=try NativeUpdateProcessIdentity.capture(pid:process.processIdentifier,expectedExecutable:executable)
        let raw=try JSONEncoder().encode(plan)
        try NativeUpdateHandoffFrames.writeFrame(inPipe.fileHandleForWriting.fileDescriptor,bytes:raw,timeout:25)
        try NativeUpdateHandoffFrames.readControl(outPipe.fileHandleForReading.fileDescriptor,expected:.prepared,nonce:plan.nonce,timeout:30)
        guard process.isRunning,try identity.matchesRunningProcess()else{throw ToolError("Native old helper exited before preparation.")}
        keep=true;return NativeUpdateHandoffSession(helper:process,input:inPipe.fileHandleForWriting,output:outPipe.fileHandleForReading,identity:identity,nonce:plan.nonce)
    }
    /// Call only after a distinct explicit restart confirmation and after the
    /// application's pending editors/transactions have been durably saved.
    /// Once acknowledged, caller must quit; helper waits for this exact birth.
    func commit()throws{
        guard !closed,!committed,helper.isRunning,try identity.matchesRunningProcess()else{throw ToolError("Native restart helper no longer available.")}
        do{
            try NativeUpdateHandoffFrames.writeControl(input.fileDescriptor,kind:.commit,nonce:nonce,timeout:10)
            try NativeUpdateHandoffFrames.readControl(output.fileDescriptor,expected:.commit,nonce:nonce,timeout:10)
            guard helper.isRunning,try identity.matchesRunningProcess()else{throw ToolError("Native restart acknowledgment changed.")}
            committed=true;closePipes()
        }catch{cancel();throw error}
    }
    private func closePipes(){if !closed{closed=true;try? input.close();try? output.close()}}
    /// Closing the inherited pipe before commit is a cancel. Do not signal a
    /// PID from the plan; only our still-running, birth-matched direct child.
    func cancel(){closePipes();if !committed && helper.isRunning && (try? identity.matchesRunningProcess())==true{helper.terminate()}}
    deinit{if !committed{cancel()}}
}

/// Helper side preflight and explicit commit. The actual entry will invoke
/// this only for the exact bundled old-worker argument. Production remains
/// blocked at the root gate before reading stdin or touching any profile.
enum NativeUpdateCommittedHandoff{
    struct Ready {
        let plan:NativeUpdateHandoffPlan,installed:NativeUpdateInstalledBundle,verified:NativeSignedUpdate.Verified
    }
    static func receive(input:Int32=STDIN_FILENO,output:Int32=STDOUT_FILENO)throws->Ready{
        guard NativeSignedUpdate.configured else{throw ToolError("Independent Native production trust is not configured.")}
        let raw=try NativeUpdateHandoffFrames.readFrame(input,timeout:30)
        let fields:Set<String>=["schema","product","nonce","origin","installedVersion","targetVersion","helperLeaf","helperSHA256","downloadLeaf","archiveName","rawEnvelope"]
        guard let object=try JSONSerialization.jsonObject(with:raw) as? [String:Any],Set(object.keys)==fields else{throw ToolError("Invalid Native handoff request schema.")}
        let plan=try JSONDecoder().decode(NativeUpdateHandoffPlan.self,from:raw)
        let (installed,checked)=try plan.validateCurrentProductionHelper()
        try NativeUpdateHandoffFrames.writeControl(output,kind:.prepared,nonce:plan.nonce,timeout:10)
        try NativeUpdateHandoffFrames.readControl(input,expected:.commit,nonce:plan.nonce,timeout:30)
        guard plan.origin.pid==getppid(),try plan.origin.matchesRunningProcess()else{throw ToolError("Original Native app no longer owns update handoff.")}
        try NativeUpdateHandoffFrames.writeControl(output,kind:.commit,nonce:plan.nonce,timeout:10)
        return Ready(plan:plan,installed:installed,verified:checked)
    }
    /// Only after the exact original process birth exits and the standard
    /// workspace lock is available, repeat signature, high-water and archive
    /// verification under fresh lease. A prepared pair remains pending until
    /// the actual trial supervisor takes ownership; not invoked by current UI.
    static func prepareAfterOriginalExit(_ ready:Ready)throws->(NativeUpdatePreparedTransaction,WorkspaceLease){
        guard NativeSignedUpdate.configured else{throw ToolError("Independent Native production trust is not configured.")}
        try ready.plan.origin.waitForOriginalExit(timeout:60)
        let lease=try WorkspaceLease(directory:Product.dataDirectory)
        let checked=try NativeSignedUpdate.verifyProduction(ready.plan.rawEnvelope,installed:ready.installed.version,highest:lease.highestAcceptedUpdate(),arch:ready.verified.asset.arch,now:Int64(Date().timeIntervalSince1970))
        guard checked.version==ready.verified.version,checked.asset==ready.verified.asset else{throw ToolError("Native signed handoff changed after exit.")}
        let archive=try ready.plan.verifiedArchive(profile:Product.dataDirectory,verified:checked)
        let prepared=try NativeUpdatePreparedTransaction.prepare(old:ready.installed,verified:checked,archive:archive,lease:lease)
        return(prepared,lease)
    }
}

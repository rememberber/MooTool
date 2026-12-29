import XCTest
import Foundation
@testable import MooToolNextCore

final class NativeUpdateTransactionTests:XCTestCase{
    struct Fixture{
        let root:URL,app:URL,appCandidate:URL,profile:URL,profileCandidate:URL
        init()throws{
            root=URL(fileURLWithPath:"/private/tmp",isDirectory:true).appendingPathComponent("native-tx-"+UUID().uuidString,isDirectory:true)
            let apps=root.appendingPathComponent("apps"),profiles=root.appendingPathComponent("profiles")
            for dir in [root,apps,profiles]{try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])}
            app=apps.appendingPathComponent("active.app");appCandidate=apps.appendingPathComponent(".candidate.app")
            profile=profiles.appendingPathComponent("profile");profileCandidate=profiles.appendingPathComponent(".candidate.profile")
            for (dir,body) in [(app,"old app"),(appCandidate,"new app"),(profile,"old note"),(profileCandidate,"clone note")]{
                try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
                try Data(body.utf8).write(to:dir.appendingPathComponent("fixture.txt"))
            }
        }
        func prepare(_ lease:WorkspaceLease)throws->NativeUpdateTransaction{
            try NativeUpdateTransaction.prepare(app:app,candidateApp:appCandidate,profile:profile,candidateProfile:profileCandidate,version:.init("1.0.0"),lease:lease)
        }
        func read(_ url:URL)throws->String{try String(contentsOf:url.appendingPathComponent("fixture.txt"),encoding:.utf8)}
        func remove(){try? FileManager.default.removeItem(at:root)}
    }
    func testPartialCrashRecoveryReopensAndRollsBackBoth()throws{
        let f=try Fixture();defer{f.remove()}
        let journal:URL
        do{
            let lease=try WorkspaceLease(directory:f.profile),tx=try f.prepare(lease)
            journal=tx.journal
            XCTAssertThrowsError(try tx.exchangeForTrial(lease:lease,afterProfile:{throw ToolError("simulated abrupt exit between directory swaps")}))
            let d=try tx.directions();XCTAssertEqual(d.app,.original);XCTAssertEqual(d.profile,.candidate)
            XCTAssertFalse(lease.isCurrent());XCTAssertTrue(lease.holdsStableLock(for:f.profile))
            XCTAssertThrowsError(try WorkspaceLease(directory:f.profile))
        }
        do{
            let lease=try WorkspaceLease(directory:f.profile),tx=try NativeUpdateTransaction(journal:journal,lease:lease)
            XCTAssertEqual(try tx.decision(),.pending)
            let reports=try lease.pendingUpdateRecoveryReports()
            XCTAssertEqual(reports.count,1);XCTAssertEqual(reports.first?.transaction,tx.transactionID.uuidString)
            XCTAssertEqual(reports.first?.applicationState,"original");XCTAssertEqual(reports.first?.profileState,"candidate")
            XCTAssertEqual(reports.first?.activeProfile.standardizedFileURL.resolvingSymlinksInPath().path,f.profile.standardizedFileURL.resolvingSymlinksInPath().path)
            XCTAssertFalse(try tx.retentionEligible(now:Date().addingTimeInterval(10*86400)))
            try Data("trial writes retained".utf8).write(to:f.profile.appendingPathComponent("fixture.txt"))
            try tx.rollbackStoppedCandidate(lease:lease)
            XCTAssertEqual(try tx.decision(),.rolledBack)
            XCTAssertEqual(try f.read(f.app),"old app");XCTAssertEqual(try f.read(f.profile),"old note")
            XCTAssertEqual(try f.read(f.profileCandidate),"trial writes retained")
            XCTAssertEqual(try f.read(f.appCandidate),"new app")
            let newLeaseRequired = !lease.isCurrent()
            XCTAssertTrue(newLeaseRequired)
            XCTAssertFalse(try tx.retentionEligible(now:Date().addingTimeInterval(10*86400)))
            try tx.rollbackStoppedCandidate(lease:lease)
            XCTAssertThrowsError(try tx.exchangeForTrial(lease:lease))
        }
    }
    func testFullTrialCanRollbackBothAndRetainOriginals()throws{
        let f=try Fixture();defer{f.remove()}
        let journal:URL
        do{
            let lease=try WorkspaceLease(directory:f.profile),tx=try f.prepare(lease);journal=tx.journal
            try tx.exchangeForTrial(lease:lease)
            XCTAssertEqual(try f.read(f.app),"new app");XCTAssertEqual(try f.read(f.profileCandidate),"old note")
        }
        let lease=try WorkspaceLease(directory:f.profile),tx=try NativeUpdateTransaction(journal:journal,lease:lease)
        XCTAssertEqual(try tx.decision(),.pending)
        try tx.rollbackStoppedCandidate(lease:lease)
        XCTAssertEqual(try tx.decision(),.rolledBack)
        try tx.rollbackStoppedCandidate(lease:lease)
        XCTAssertEqual(try f.read(f.app),"old app");XCTAssertEqual(try f.read(f.profile),"old note")
    }
    func testFinalRollbackJournalArchivedWithoutDeletingRecoveryCopies()throws{
        let f=try Fixture();defer{f.remove()}
        var journal:URL!,id:UUID!
        do{
            let lease=try WorkspaceLease(directory:f.profile),tx=try f.prepare(lease)
            journal=tx.journal;id=tx.transactionID
            XCTAssertFalse(try tx.archiveCompletedJournal(lease:lease,now:Date().addingTimeInterval(9*86400)))
            try tx.exchangeForTrial(lease:lease)
        }
        do{
            let lease=try WorkspaceLease(directory:f.profile),tx=try NativeUpdateTransaction(journal:journal,lease:lease)
            try tx.rollbackStoppedCandidate(lease:lease)
            XCTAssertFalse(try tx.archiveCompletedJournal(lease:lease,now:Date()))
            XCTAssertTrue(try tx.archiveCompletedJournal(lease:lease,now:Date().addingTimeInterval(8*86400)))
        }
        let archived=journal.deletingLastPathComponent().appendingPathComponent(".native-history-"+id.uuidString)
        XCTAssertTrue(FileManager.default.fileExists(atPath:archived.appendingPathComponent("rolled-back").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath:journal.path))
        let fresh=try WorkspaceLease(directory:f.profile);try fresh.requireOrdinaryStartup()
        XCTAssertEqual(try f.read(f.app),"old app");XCTAssertEqual(try f.read(f.profile),"old note")
        XCTAssertEqual(try f.read(f.appCandidate),"new app");XCTAssertEqual(try f.read(f.profileCandidate),"clone note")
    }
    func testUnknownIdentityNeverExchangesOtherResource()throws{
        let f=try Fixture();defer{f.remove()}
        let lease=try WorkspaceLease(directory:f.profile),tx=try f.prepare(lease)
        let unknown=f.appCandidate.deletingLastPathComponent().appendingPathComponent("retained-sentinel")
        try FileManager.default.moveItem(at:f.appCandidate,to:unknown)
        try FileManager.default.createDirectory(at:f.appCandidate,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        try Data("unrelated".utf8).write(to:f.appCandidate.appendingPathComponent("fixture.txt"))
        XCTAssertThrowsError(try tx.exchangeForTrial(lease:lease));XCTAssertThrowsError(try tx.rollbackStoppedCandidate(lease:lease))
        XCTAssertEqual(try f.read(f.app),"old app");XCTAssertEqual(try f.read(f.profile),"old note")
        XCTAssertEqual(try f.read(unknown),"new app");XCTAssertEqual(try f.read(f.appCandidate),"unrelated")
    }
    func testOrdinaryStartupFailsClosedWhileAnUpdateIsPending()throws{
        let f=try Fixture();defer{f.remove()}
        let unrelated=f.profile.deletingLastPathComponent().appendingPathComponent("unrelated-profile",isDirectory:true)
        var journal:URL!
        do{
            let lease=try WorkspaceLease(directory:f.profile)
            try lease.requireOrdinaryStartup()
            let tx=try f.prepare(lease);journal=tx.journal
            XCTAssertThrowsError(try lease.requireOrdinaryStartup())
            let other=try WorkspaceLease(directory:unrelated);try other.requireOrdinaryStartup()
            XCTAssertThrowsError(try tx.exchangeForTrial(lease:lease,afterProfile:{throw ToolError("simulated helper crash")}))
        }
        do{
            let reopened=try WorkspaceLease(directory:f.profile)
            XCTAssertThrowsError(try reopened.requireOrdinaryStartup())
            let tx=try NativeUpdateTransaction(journal:journal,lease:reopened)
            try tx.rollbackStoppedCandidate(lease:reopened)
        }
        let reopened=try WorkspaceLease(directory:f.profile)
        try reopened.requireOrdinaryStartup()
        XCTAssertEqual(try f.read(f.profile),"old note")
        XCTAssertEqual(try f.read(f.profileCandidate),"clone note")
    }
    func testMalformedJournalNeverAllowsOrdinaryStartup()throws{
        let f=try Fixture();defer{f.remove()}
        let lease=try WorkspaceLease(directory:f.profile)
        let journal=f.profile.deletingLastPathComponent().appendingPathComponent(".native-update-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:journal,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        XCTAssertThrowsError(try lease.requireOrdinaryStartup())
        XCTAssertEqual(try f.read(f.profile),"old note")
    }
    func testDurableTrialTicketBindsLiveOldHelperAndExactCandidateLease()throws{
        let f=try Fixture();defer{f.remove()}
        let helperDir=f.app.deletingLastPathComponent().appendingPathComponent(".native-old-helper-"+UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:helperDir,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        let helper=helperDir.appendingPathComponent("MooToolJSONWorker"),source=f.root.appendingPathComponent("helper.c")
        try Data("#include <unistd.h>\nint main(void){sleep(8);return 0;}\n".utf8).write(to:source)
        let compiler=Process();compiler.executableURL=URL(fileURLWithPath:"/usr/bin/clang");compiler.arguments=[source.path,"-o",helper.path];compiler.environment=ProcessRunner.isolatedEnvironment(directory:f.root,explicit:[:]);try compiler.run();compiler.waitUntilExit();XCTAssertEqual(compiler.terminationStatus,0)
        try FileManager.default.setAttributes([.posixPermissions:0o700],ofItemAtPath:helper.path)
        let child=Process();child.executableURL=helper;child.environment=ProcessRunner.isolatedEnvironment(directory:f.root,explicit:[:]);try child.run();defer{if child.isRunning{child.terminate();child.waitUntilExit()}}
        let helperID=try NativeUpdateProcessIdentity.capture(pid:child.processIdentifier,expectedExecutable:helper)
        var journal:URL!,ticket:NativeUpdateTransaction.TrialTicket!
        do{
            let own=try WorkspaceLease(directory:f.profile),tx=try f.prepare(own);journal=tx.journal
            XCTAssertThrowsError(try tx.createTrialTicket(lease:own,helper:helperID))
            try tx.exchangeForTrial(lease:own)
            ticket=try tx.createTrialTicket(lease:own,helper:helperID)
            XCTAssertThrowsError(try tx.createTrialTicket(lease:own,helper:helperID))
        }
        let lease=try WorkspaceLease(directory:f.profile),tx=try NativeUpdateTransaction(journal:journal,lease:lease)
        XCTAssertEqual(try tx.verifyTrialTicket(lease:lease,nonce:ticket.challenge.nonce,expectedParentPID:child.processIdentifier),ticket)
        XCTAssertThrowsError(try tx.verifyTrialTicket(lease:lease,nonce:String(repeating:"0",count:64),expectedParentPID:child.processIdentifier))
        XCTAssertThrowsError(try tx.verifyTrialTicket(lease:lease,nonce:ticket.challenge.nonce,expectedParentPID:getpid()))
        child.terminate();child.waitUntilExit()
        XCTAssertThrowsError(try tx.verifyTrialTicket(lease:lease,nonce:ticket.challenge.nonce,expectedParentPID:child.processIdentifier))
        try tx.rollbackStoppedCandidate(lease:lease)
    }
    func testActualCandidateExecutableBirthAndLockAcceptance()throws{
        let f=try Fixture();defer{f.remove()}
        let content=f.appCandidate.appendingPathComponent("Contents/MacOS",isDirectory:true)
        try FileManager.default.createDirectory(at:content,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        let binary=content.appendingPathComponent("MooToolNextNative")
        let source=f.root.appendingPathComponent("fixture.c")
        let code="""
        #include <sys/file.h>
        #include <fcntl.h>
        #include <stdio.h>
        #include <unistd.h>
        int main(int argc,char**argv){
          if(argc!=4)return 2;
          int l=open(argv[1],O_RDWR|O_NOFOLLOW);if(l<0||flock(l,LOCK_EX|LOCK_NB))return 3;
          int fd=open(argv[3],O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600);if(fd<0)return 4;
          if(dprintf(fd,"{\\"challenge\\":%s,\\"pid\\":%d}",argv[2],getpid())<0||fsync(fd))return 5;
          close(fd);sleep(8);return 0;
        }
        """
        try Data(code.utf8).write(to:source)
        let compiler=Process();compiler.executableURL=URL(fileURLWithPath:"/usr/bin/clang");compiler.arguments=[source.path,"-o",binary.path]
        compiler.environment=ProcessRunner.isolatedEnvironment(directory:f.root,explicit:[:]);try compiler.run();compiler.waitUntilExit()
        XCTAssertEqual(compiler.terminationStatus,0)
        try FileManager.default.setAttributes([.posixPermissions:0o700],ofItemAtPath:binary.path)
        var lease:WorkspaceLease?=try WorkspaceLease(directory:f.profile)
        let tx=try f.prepare(XCTUnwrap(lease))
        let challenge=try NativeUpdateReadiness.Challenge.create(version:.init("1.0.0"),transaction:tx.transactionID)
        try tx.exchangeForTrial(lease:XCTUnwrap(lease));lease=nil
        let ready=f.root.appendingPathComponent("ready",isDirectory:true)
        try FileManager.default.createDirectory(at:ready,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        let active=f.app.appendingPathComponent("Contents/MacOS/MooToolNextNative")
        let child=Process();child.executableURL=active
        child.arguments=[WorkspaceLease.lockURL(for:f.profile).path,String(decoding:try JSONEncoder().encode(challenge),as:UTF8.self),ready.appendingPathComponent("ready.json").path]
        child.environment=ProcessRunner.isolatedEnvironment(directory:f.root,explicit:[:]);try child.run()
        defer{if child.isRunning{child.terminate();child.waitUntilExit()}}
        let identity=try NativeUpdateProcessIdentity.capture(pid:child.processIdentifier,expectedExecutable:active)
        let end=Date().addingTimeInterval(3);var proof:NativeUpdateReadiness.Verified?
        while proof==nil && child.isRunning && Date()<end{
            proof=try? NativeUpdateReadiness.read(ready,challenge:challenge,expectedPID:child.processIdentifier,childIsStillRunning:{child.isRunning})
            if proof==nil{Thread.sleep(forTimeInterval:0.02)}
        }
        try tx.acceptNativeChild(XCTUnwrap(proof),identity:identity,childIsStillRunning:{child.isRunning})
        XCTAssertEqual(try tx.decision(),.accepted)
    }
    func testActualChildLockAndNonceAcceptance()throws{
        let f=try Fixture();defer{f.remove()}
        var lease:WorkspaceLease?=try WorkspaceLease(directory:f.profile)
        let tx=try f.prepare(XCTUnwrap(lease))
        let version=try NativeSignedUpdate.Version("1.0.0")
        let challenge=try NativeUpdateReadiness.Challenge.create(version:version,transaction:tx.transactionID)
        try tx.exchangeForTrial(lease:XCTUnwrap(lease))
        lease=nil
        let ready=f.root.appendingPathComponent("ready",isDirectory:true)
        try FileManager.default.createDirectory(at:ready,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        let marker=ready.appendingPathComponent("ready.json")
        let child=Process();child.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
        let payload=try JSONEncoder().encode(challenge).base64EncodedString()
        child.arguments=["-c","import os,sys,fcntl,json,base64,time; lock=os.open(sys.argv[1],os.O_RDWR|os.O_NOFOLLOW); fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB); challenge=json.loads(base64.b64decode(sys.argv[2])); fd=os.open(sys.argv[3],os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600); os.write(fd,json.dumps({'challenge':challenge,'pid':os.getpid()}).encode());os.fsync(fd);os.close(fd);time.sleep(30)",WorkspaceLease.lockURL(for:f.profile).path,payload,marker.path]
        child.environment=ProcessRunner.isolatedEnvironment(directory:f.root,explicit:[:])
        try child.run();defer{if child.isRunning{child.terminate();child.waitUntilExit()}}
        let end=Date().addingTimeInterval(4);var proof:NativeUpdateReadiness.Verified?
        while proof==nil && child.isRunning && Date()<end{
            proof=try? NativeUpdateReadiness.read(ready,challenge:challenge,expectedPID:child.processIdentifier,childIsStillRunning:{child.isRunning})
            if proof==nil{Thread.sleep(forTimeInterval:0.02)}
        }
        let verified=try XCTUnwrap(proof)
        XCTAssertThrowsError(try tx.acceptVerifiedChild(verified,childIsStillRunning:{false}))
        try tx.acceptVerifiedChild(verified,childIsStillRunning:{child.isRunning})
        XCTAssertEqual(try tx.decision(),.accepted)
        child.terminate();child.waitUntilExit()
        let reopenedLease=try WorkspaceLease(directory:f.profile)
        XCTAssertThrowsError(try tx.rollbackStoppedCandidate(lease:reopenedLease))
    }
}

import Foundation
import Darwin

/// Process birth + executable identity, not a PID-only assumption. For the
/// independently verified old helper and its direct new child, never signal a
/// PID supplied by a request or one which could have been recycled. Protected
/// or ambiguous installs must remain manual; this does not start processes.
struct NativeUpdateProcessIdentity:Codable,Equatable,Sendable{
    struct Birth:Codable,Equatable,Sendable{let seconds:UInt64,microseconds:UInt64,uid:UInt32}
    let pid:Int32,birth:Birth,path:String
    let device:Int64,inode:UInt64
    private static func birth(_ pid:Int32)throws->Birth?{
        guard pid>1 else{throw ToolError("Invalid Native update process identity.")}
        var info=proc_bsdinfo()
        let size=Int32(MemoryLayout<proc_bsdinfo>.size)
        let n=proc_pidinfo(pid,PROC_PIDTBSDINFO,0,&info,size)
        if n==size{
            guard info.pbi_pid==UInt32(pid),info.pbi_start_tvsec>0,info.pbi_start_tvusec<1_000_000 else{throw ToolError("Invalid Native update process birth.")}
            return Birth(seconds:info.pbi_start_tvsec,microseconds:info.pbi_start_tvusec,uid:info.pbi_uid)
        }
        // Do not assume a permission or inspection error means the app exited.
        if kill(pid,0) != 0 && errno==ESRCH{return nil}
        throw ToolError("Native update process visibility uncertain.")
    }
    private static func executable(_ pid:Int32)throws->String{
        var buffer=[CChar](repeating:0,count:Int(MAXPATHLEN)*4)
        let n=proc_pidpath(pid,&buffer,UInt32(buffer.count))
        guard n>0,n<buffer.count,let value=String(validatingUTF8:buffer),value.hasPrefix("/"),!value.contains("\u{0}") else{throw ToolError("Cannot identify Native update executable.")}
        return value
    }
    private static func identity(_ url:URL)throws->WorkspaceLease.Identity{
        // Foundation may present /var where the kernel reports /private/var.
        // Use the filesystem's actual canonical path, never normalize an
        // unexpected installed symlink into an apparently valid executable.
        guard url.isFileURL,let resolved=realpath(url.path,nil) else{throw ToolError("Native update executable is not canonical.")}
        defer{free(resolved)}
        guard String(cString:resolved)==url.path else{throw ToolError("Native update executable is not canonical.")}
        var info=stat()
        guard lstat(url.path,&info)==0,info.st_mode&S_IFMT==S_IFREG,info.st_uid==getuid(),info.st_mode&0o022==0,info.st_nlink==1,info.st_mode&0o111 != 0 else{throw ToolError("Native update executable ownership or permissions rejected.")}
        return WorkspaceLease.Identity(info)
    }
    static func capture(pid:Int32,expectedExecutable:URL)throws->Self{
        guard let before=try birth(pid),before.uid==getuid(),try executable(pid)==expectedExecutable.path else{throw ToolError("Native update process is not the expected owned executable.")}
        let id=try identity(expectedExecutable)
        guard try birth(pid)==before,try executable(pid)==expectedExecutable.path,try identity(expectedExecutable)==id else{throw ToolError("Native update process changed while inspecting.")}
        return Self(pid:pid,birth:before,path:expectedExecutable.path,device:id.device,inode:id.inode)
    }
    /// This is a strong positive match, used before accepting a trial and
    /// never a license to signal an arbitrary PID.
    func matchesRunningProcess()throws->Bool{
        guard let current=try Self.birth(pid),current==birth else{return false}
        return try Self.capture(pid:pid,expectedExecutable:URL(fileURLWithPath:path))==self
    }
    /// Once the original process birth is gone, a reused PID cannot delay or
    /// be terminated by this helper. An executable mismatch at the same
    /// birth, or uninspectable live PID, fails closed rather than guessing.
    func waitForOriginalExit(timeout:TimeInterval)throws{
        guard timeout>0,timeout<=60 else{throw ToolError("Invalid Native process exit deadline.")}
        let deadline=ProcessInfo.processInfo.systemUptime+timeout
        while true{
            // During exit the kernel can briefly report kill(pid,0) success
            // while proc_pidinfo/proc_pidpath are no longer inspectable.
            // Retry that ambiguity inside the same bounded deadline; never
            // treat an inspection error as proof of exit or signal that PID.
            do{
                guard let current=try Self.birth(pid),current==birth else{return}
                _=try matchesRunningProcess()
            }catch{
                // Keep waiting for a positively absent/reused birth. A
                // persistent visibility or identity error fails closed below.
            }
            guard ProcessInfo.processInfo.systemUptime<deadline else{throw ToolError("Native update origin exit could not be proven before deadline.")}
            Thread.sleep(forTimeInterval:0.05)
        }
    }
}

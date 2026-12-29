import Foundation
import Darwin

/// Bounded anonymous pipe framing for the trusted old helper handoff. No
/// update occurs merely because the helper was started or a plan arrived;
/// the parent must separately commit the exact one-time nonce after explicit
/// confirmation. Closing either channel is a cancellation, never a commit.
enum NativeUpdateHandoffFrames {
    static let maximum=128*1024
    struct Control:Codable,Equatable{
        enum Kind:String,Codable{case prepared,commit}
        let schema:Int,product:String,nonce:String,kind:Kind
        init(_ kind:Kind,nonce:String){schema=1;product=Product.id;self.kind=kind;self.nonce=nonce}
        func require(_ expected:Kind,nonce expectedNonce:String)throws{
            guard schema==1,product==Product.id,kind==expected,nonce==expectedNonce,nonce.utf8.count==64,
                  nonce.utf8.allSatisfy({(48...57).contains($0)||(97...102).contains($0)})else{throw ToolError("Native update handoff control rejected.")}
        }
    }
    private static func wait(_ fd:Int32,event:Int16,deadline:TimeInterval)throws{
        while true{
            let remain=deadline-ProcessInfo.processInfo.systemUptime
            guard remain>0 else{throw ToolError("Native update handoff timed out.")}
            var p=pollfd(fd:fd,events:event,revents:0)
            let rc=poll(&p,1,Int32(min(1000,ceil(remain*1000))))
            if rc<0 && errno==EINTR{continue}
            guard rc>=0 else{throw ToolError("Native update handoff pipe failed.")}
            if rc==0{continue}
            if p.revents&event != 0{return}
            if p.revents&Int16(POLLERR|POLLHUP|POLLNVAL) != 0{throw ToolError("Native update handoff closed or canceled.")}
        }
    }
    private static func nonblocking<T>(_ fd:Int32,writeSide:Bool,_ work:()throws->T)throws->T{
        let flags=fcntl(fd,F_GETFL)
        guard flags>=0,fcntl(fd,F_SETFL,flags|O_NONBLOCK)==0 else{throw ToolError("Cannot configure bounded Native handoff.")}
        defer{_ = fcntl(fd,F_SETFL,flags)}
        // Never terminate a UI parent due to a closed helper pipe. Darwin
        // offers per-descriptor suppression (not a process-global signal).
        if writeSide{guard fcntl(fd,F_SETNOSIGPIPE,1)==0 else{throw ToolError("Cannot protect Native handoff pipe.")}}
        return try work()
    }
    private static func receiveBytes(_ fd:Int32,count:Int,deadline:TimeInterval)throws->Data{
        var data=Data(count:count),offset=0
        while offset<count{
            try wait(fd,event:Int16(POLLIN),deadline:deadline)
            let n=data.withUnsafeMutableBytes{read(fd,$0.baseAddress!.advanced(by:offset),count-offset)}
            if n<0 && (errno==EINTR || errno==EAGAIN || errno==EWOULDBLOCK){continue}
            guard n>0 else{throw ToolError("Incomplete Native handoff frame.")};offset+=n
        }
        return data
    }
    static func readFrame(_ fd:Int32,timeout:TimeInterval)throws->Data{
        guard timeout.isFinite,timeout>0,timeout<=30 else{throw ToolError("Invalid Native handoff deadline.")}
        let deadline=ProcessInfo.processInfo.systemUptime+timeout
        return try nonblocking(fd,writeSide:false){
            let header=try receiveBytes(fd,count:4,deadline:deadline)
            let count=header.reduce(0){($0<<8)|Int($1)}
            guard (1...maximum).contains(count)else{throw ToolError("Invalid bounded Native handoff length.")}
            return try receiveBytes(fd,count:count,deadline:deadline)
        }
    }
    static func writeFrame(_ fd:Int32,bytes:Data,timeout:TimeInterval)throws{
        guard timeout.isFinite,timeout>0,timeout<=30,(1...maximum).contains(bytes.count)else{throw ToolError("Invalid bounded Native handoff payload.")}
        let count=UInt32(bytes.count);var framed=Data([UInt8(count>>24),UInt8(truncatingIfNeeded:count>>16),UInt8(truncatingIfNeeded:count>>8),UInt8(truncatingIfNeeded:count)]);framed.append(bytes)
        let deadline=ProcessInfo.processInfo.systemUptime+timeout
        try nonblocking(fd,writeSide:true){
            var offset=0
            while offset<framed.count{
                try wait(fd,event:Int16(POLLOUT),deadline:deadline)
                let n=framed.withUnsafeBytes{Darwin.write(fd,$0.baseAddress!.advanced(by:offset),min(8192,framed.count-offset))}
                if n<0 && (errno==EINTR || errno==EAGAIN || errno==EWOULDBLOCK){continue}
                guard n>0 else{throw ToolError("Native update handoff write failed.")};offset+=n
            }
        }
    }
    static func readControl(_ fd:Int32,expected:Control.Kind,nonce:String,timeout:TimeInterval)throws{
        let bytes=try readFrame(fd,timeout:timeout);guard bytes.count<=1024 else{throw ToolError("Oversized Native handoff control.")}
        try JSONDecoder().decode(Control.self,from:bytes).require(expected,nonce:nonce)
    }
    static func writeControl(_ fd:Int32,kind:Control.Kind,nonce:String,timeout:TimeInterval)throws{
        let c=Control(kind,nonce:nonce);try c.require(kind,nonce:nonce);try writeFrame(fd,bytes:JSONEncoder().encode(c),timeout:timeout)
    }
}

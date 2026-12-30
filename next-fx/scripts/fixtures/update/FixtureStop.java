import java.nio.file.*;
import java.time.Instant;
import java.util.concurrent.TimeUnit;
/** Stop only a candidate launched by this test and still matching exact executable and start time. */
class FixtureStop {
    public static void main(String[] args)throws Exception {
        long pid=Long.parseLong(args[0]);Instant start=Instant.parse(args[1]);Path path=Path.of(args[2]).toRealPath();
        var process=ProcessHandle.of(pid);
        if(process.isEmpty())return;
        var p=process.get();
        if(!matches(p,start,path))return;
        p.destroy();
        try{p.onExit().get(8,TimeUnit.SECONDS);}catch(java.util.concurrent.TimeoutException e){
            if(matches(p,start,path)){p.destroyForcibly();p.onExit().get(8,TimeUnit.SECONDS);}
        }
    }
    static boolean matches(ProcessHandle p,Instant start,Path path){
        try{return p.isAlive()&&p.info().startInstant().orElseThrow().equals(start)&&Path.of(p.info().command().orElseThrow()).toRealPath().equals(path);}
        catch(Exception e){return false;}
    }
}

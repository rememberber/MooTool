import java.nio.file.*;
import java.time.Instant;
import java.util.concurrent.TimeUnit;

/** Stop and confirm only the disposable native child bound by the readiness receipt. */
class FixtureStop {
    private enum Identity { GONE, MATCH, REUSED, UNKNOWN, DIFFERENT_PATH }

    public static void main(String[] args)throws Exception {
        if(args.length!=4||!java.util.Set.of("require-live","cleanup").contains(args[3]))
            throw new IllegalArgumentException("Expected PID, start, exact launcher and mode");
        long pid=Long.parseLong(args[0]);Instant start=Instant.parse(args[1]);Path path=Path.of(args[2]).toRealPath();
        boolean required=args[3].equals("require-live");
        var process=ProcessHandle.of(pid);
        if(process.isEmpty()){
            if(required)throw new IllegalStateException("Verified fixture child exited before the stop check");
            return;
        }
        var p=process.get();
        Identity identity=waitIdentity(p,start,path);
        if(identity==Identity.REUSED){
            // Original receipt belongs to a departed process; never act on the reused PID.
            if(required)throw new IllegalStateException("Verified fixture child exited and PID was reused");
            return;
        }
        if(identity==Identity.GONE){
            p.onExit().get(8,TimeUnit.SECONDS);
            if(required)throw new IllegalStateException("Verified fixture child exited before the stop check");
            return;
        }
        if(identity!=Identity.MATCH)throw new IllegalStateException("Cannot authenticate live fixture child; refusing to stop");
        // ProcessHandle destruction is tied to its captured identity. Do not use taskkill /T:
        // the exact ready-receipt child alone owns the synthetic profile.
        if(System.getProperty("os.name").toLowerCase(java.util.Locale.ROOT).contains("win"))p.destroyForcibly();
        else p.destroy();
        try{p.onExit().get(8,TimeUnit.SECONDS);}
        catch(java.util.concurrent.TimeoutException e){
            identity=waitIdentity(p,start,path);
            if(identity==Identity.MATCH){p.destroyForcibly();p.onExit().get(8,TimeUnit.SECONDS);}
            else if(identity!=Identity.GONE&&identity!=Identity.REUSED)
                throw new IllegalStateException("Fixture child identity no longer verifiable; refusing force stop",e);
        }
        // Wait for the captured OS process handle, then insist the original isn't alive.
        p.onExit().get(8,TimeUnit.SECONDS);
        long exitDeadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);
        while(p.isAlive()&&System.nanoTime()<exitDeadline)Thread.sleep(100);
        if(p.isAlive())throw new IllegalStateException("Authenticated fixture child did not exit");
        System.out.println("Verified fixture child exited: PID="+pid);
    }

    private static Identity waitIdentity(ProcessHandle p,Instant start,Path path)throws InterruptedException{
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
        Identity result;
        do{
            result=identity(p,start,path);
            if(result!=Identity.UNKNOWN)return result;
            Thread.sleep(100);
        }while(System.nanoTime()<deadline);
        return Identity.UNKNOWN;
    }

    private static Identity identity(ProcessHandle p,Instant start,Path path){
        if(!p.isAlive())return Identity.GONE;
        try{
            var info=p.info();
            var actualStart=info.startInstant();
            if(actualStart.isEmpty())return Identity.UNKNOWN;
            if(!actualStart.get().equals(start))return Identity.REUSED;
            var command=info.command();
            if(command.isEmpty())return Identity.UNKNOWN;
            return Path.of(command.get()).toRealPath().equals(path)?Identity.MATCH:Identity.DIFFERENT_PATH;
        }catch(Exception e){return Identity.UNKNOWN;}
    }
}

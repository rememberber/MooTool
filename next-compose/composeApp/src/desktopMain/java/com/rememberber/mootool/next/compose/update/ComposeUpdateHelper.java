package com.rememberber.mootool.next.compose.update;
import java.io.*;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;

/** Runs from a copied private JDK/JAR, outside the app being replaced. Never accepts a server-provided key. */
public final class ComposeUpdateHelper {
    private ComposeUpdateHelper(){}
    public static void main(String[] args){
        try{if(args.length!=1)throw new IOException("Expected owned staging directory");execute(ComposeRestartUpdate.read(Path.of(args[0])));}
        catch(Throwable failure){System.err.println("Restart update failed: "+failure.getMessage());System.exit(1);}
    }
    static void execute(ComposeRestartUpdate.Plan plan)throws Exception {
        var paths=ComposeRestartUpdate.planPaths(plan);
        if(!ComposeRestartUpdate.liveParent(plan)||!ComposeRestartUpdate.directoryKey(plan.target()).equals(plan.rootKey()))throw new IOException("Original application no longer matches");
        var oldLauncher=ComposeUpdateArchive.launcher(plan.target(),plan.platform());
        var parent=ProcessHandle.of(plan.parentPid())
            .filter(p->p.info().startInstant().filter(plan.parentStart()::equals).isPresent()).orElseThrow(()->new IOException("Original parent identity changed"));
        if(!matchesLauncher(parent,oldLauncher))throw new IOException("Parent executable changed");
        String floor=ComposeUpdateFloor.read(plan.stateRoot(),plan.oldVersion());
        var cache=ComposeUpdateCache.verify(plan.archive(),plan.oldVersion(),floor,plan.platform(),ComposeUpdateTrust.pinnedKey());
        if(!cache.asset().version().equals(plan.newVersion()))throw new IOException("Wrong signed release");
        Files.createDirectory(plan.stage().resolve(ComposeRestartUpdate.NEXT));
        Files.createDirectory(plan.stage().resolve(ComposeRestartUpdate.PREVIOUS));
        ComposeUpdateArchive.extract(plan.archive(),plan.next(),plan.newVersion(),plan.platform());
        String newKey=ComposeRestartUpdate.directoryKey(plan.next());
        ComposeUpdateArchive.verifyIdentity(plan.target(),plan.oldVersion(),plan.platform());
        ComposeRestartUpdate.writeNew(plan.stage().resolve("helper-started"),plan.nonce()+"\n");
        // Wait on the already authenticated native process's exit notification, not on
        // repeated PID/start-time metadata reads (which can be transient during Windows shutdown).
        try{parent.onExit().get(120,TimeUnit.SECONDS);}
        catch(TimeoutException e){throw new IOException("Parent did not exit; installation retained",e);}
        if(!ComposeRestartUpdate.matches(plan.stage(),"proceed",plan.nonce()))throw new IOException("Parent did not authorize restart and exit");
        awaitLauncherQuiescence(oldLauncher,()->!parent.isAlive()&&!ComposeRestartUpdate.liveParent(plan),
            "Another application instance is still running; installation retained");
        if(!ComposeRestartUpdate.directoryKey(plan.target()).equals(plan.rootKey())||
            !ComposeRestartUpdate.directoryKey(plan.target().getParent()).equals(plan.parentKey())||
            !ComposeRestartUpdate.directoryKey(plan.next()).equals(newKey))throw new IOException("Target changed before replacement");
        boolean movedOld=false,movedNew=false;ProcessHandle candidate=null;
        try{
            // A fresh final observation must still be empty immediately before the swap.
            if(parent.isAlive()||ComposeRestartUpdate.liveParent(plan)||!matchingProcesses(oldLauncher).isEmpty())
                throw new IOException("Application relaunched before replacement; installation retained");
            ComposeRestartUpdate.writeNew(plan.stage().resolve("swapping"),plan.nonce()+"\n");
            Files.move(plan.target(),plan.previous(),StandardCopyOption.ATOMIC_MOVE);movedOld=true;
            // No overwrite and no other process may substitute a new installation at this path.
            if(Files.exists(plan.target(),LinkOption.NOFOLLOW_LINKS))throw new IOException("Install destination reoccupied");
            Files.move(plan.next(),plan.target(),StandardCopyOption.ATOMIC_MOVE);movedNew=true;
            ComposeUpdateArchive.verifyIdentity(plan.target(),plan.newVersion(),plan.platform());
            candidate=launch(plan,true);
            if(!ready(plan,candidate))throw new IOException("New application did not confirm readiness");
            ComposeUpdateFloor.recordReady(plan.stateRoot(),plan.oldVersion(),plan.newVersion());
            ComposeRestartUpdate.writeNew(plan.stage().resolve("success"),plan.nonce()+"\n");
            System.out.println("Verified next-compose restart update ready; prior application retained.");
        }catch(Exception failure){
            if(candidate!=null&&candidate.isAlive()){
                if(!matchesLauncher(candidate,ComposeUpdateArchive.launcher(plan.target(),plan.platform())))throw new IOException("Candidate executable changed; retained backup",failure);
                candidate.destroy();
                try{candidate.onExit().get(8,TimeUnit.SECONDS);}
                catch(java.util.concurrent.TimeoutException timeout){
                    if(matchesLauncher(candidate,ComposeUpdateArchive.launcher(plan.target(),plan.platform()))){
                        candidate.destroyForcibly();candidate.onExit().get(8,TimeUnit.SECONDS);
                    }
                }
            }
            if(movedNew){
                // If LaunchServices or a concurrent user launch produced an ambiguous process,
                // never move a live installation. Retain the verified prior bundle for recovery.
                ProcessHandle stopped=candidate;
                try{awaitLauncherQuiescence(ComposeUpdateArchive.launcher(plan.target(),plan.platform()),
                    ()->stopped==null||!stopped.isAlive(),"Candidate still running; previous app retained");}
                catch(IOException blocked){blocked.addSuppressed(failure);throw blocked;}
                if(!ComposeRestartUpdate.directoryKey(plan.target()).equals(newKey))throw new IOException("New target changed; recover from retained backup",failure);
                Files.move(plan.target(),plan.next(),StandardCopyOption.ATOMIC_MOVE);
            }
            if(movedOld){
                if(Files.exists(plan.target(),LinkOption.NOFOLLOW_LINKS)||!ComposeRestartUpdate.directoryKey(plan.previous()).equals(plan.rootKey()))throw new IOException("Rollback blocked; previous app retained",failure);
                Files.move(plan.previous(),plan.target(),StandardCopyOption.ATOMIC_MOVE);
                ComposeUpdateArchive.verifyIdentity(plan.target(),plan.oldVersion(),plan.platform());
                ProcessHandle restored=launch(plan,false);
                ComposeRestartUpdate.writeNew(plan.stage().resolve("rollback-child"),restored.pid()+"\n"+restored.info().startInstant().orElseThrow()+"\n");
                ComposeRestartUpdate.writeNew(plan.stage().resolve("rolled-back"),plan.nonce()+"\n");
            }
            throw failure;
        }
    }
    private static boolean matchesLauncher(ProcessHandle process,Path launcher){
        try{return process.isAlive()&&process.info().command().map(Path::of)
                .map(path->{try{return path.toRealPath();}catch(IOException e){return path.toAbsolutePath().normalize();}})
                .filter(launcher.toRealPath()::equals).isPresent();}
        catch(IOException|SecurityException e){return false;}
    }
    private static List<ProcessHandle> matchingProcesses(Path launcher){
        try(var all=ProcessHandle.allProcesses()){
            return all.filter(p->matchesLauncher(p,launcher)).limit(3).toList();
        }
    }
    @FunctionalInterface interface Pause { void sleep()throws InterruptedException; }

    /** Require two distinct empty observations; any intervening live process resets the count. */
    static boolean awaitQuiescent(BooleanSupplier absent,long timeoutNanos,LongSupplier clock,Pause pause)throws InterruptedException{
        long started=clock.getAsLong();int empty=0;
        while(clock.getAsLong()-started<timeoutNanos){
            if(absent.getAsBoolean()){if(++empty==2)return true;}else empty=0;
            pause.sleep();
        }
        return false;
    }

    private static void awaitLauncherQuiescence(Path launcher,BooleanSupplier parentGone,String failure)throws IOException,InterruptedException{
        boolean[] logged={false};
        boolean cleared=awaitQuiescent(()->{
            List<ProcessHandle> matches=matchingProcesses(launcher);
            boolean gone=parentGone.getAsBoolean();
            if((!gone||!matches.isEmpty())&&!logged[0]){
                logged[0]=true;
                System.out.println("Waiting for exact launcher to exit; matching PIDs="+matches.stream().map(ProcessHandle::pid).toList());
            }
            return gone&&matches.isEmpty();
        },TimeUnit.SECONDS.toNanos(15),System::nanoTime,()->Thread.sleep(150));
        if(!cleared)throw new IOException(failure);
    }

    private static ProcessHandle launch(ComposeRestartUpdate.Plan plan,boolean ready)throws Exception{
        Path launcher=ComposeUpdateArchive.launcher(plan.target(),plan.platform());
        if(!matchingProcesses(launcher).isEmpty())throw new IOException("Install launcher already running");
        var args=new ArrayList<String>(plan.launchArgs());
        if(ready)args.add("--compose-update-ready="+plan.stage());
        Path log=plan.stage().resolve(ready?"candidate.log":"rollback.log");
        if(plan.platform().startsWith("macos-")){
            // Start in the actual GUI session via LaunchServices, rather than inheriting
            // the updater helper's detached native UI context. Bind the new PID by exact
            // real launcher path plus fresh start instant; the ready nonce must also match.
            Instant notBefore=Instant.now().minusSeconds(2);
            var command=new ArrayList<String>(List.of("/usr/bin/open","-n","-a",plan.target().toString(),
                "--stdout",log.toString(),"--stderr",log.toString()));
            // Ignore JVM/loader override variables even if inherited by the GUI session.
            for(String name:List.of("JAVA_TOOL_OPTIONS","_JAVA_OPTIONS","JDK_JAVA_OPTIONS","CLASSPATH","DYLD_INSERT_LIBRARIES","DYLD_LIBRARY_PATH","MOOTOOL_COMPOSE_DATA_DIR")){
                command.add("--env");command.add(name+"=");
            }
            command.add("--args");command.addAll(args);
            Process gateway=ComposeRestartUpdate.cleanProcess(command,plan.target().getParent())
                .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.appendTo(plan.stage().resolve("launch-services.log").toFile())).start();
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(25);
            while(System.nanoTime()<deadline){
                if(!gateway.isAlive()&&gateway.exitValue()!=0)throw new IOException("LaunchServices failed");
                List<ProcessHandle> matches=matchingProcesses(launcher);
                if(matches.size()>1)throw new IOException("Ambiguous LaunchServices process");
                if(matches.size()==1){
                    ProcessHandle p=matches.getFirst();
                    if(p.info().startInstant().filter(s->!s.isBefore(notBefore)).isEmpty())throw new IOException("Unexpected existing app process");
                    return p;
                }
                Thread.sleep(100);
            }
            if(gateway.isAlive())gateway.destroy();
            throw new IOException("LaunchServices did not start the exact app");
        }
        var command=new ArrayList<String>();command.add(launcher.toString());command.addAll(args);
        return ComposeRestartUpdate.cleanProcess(command,plan.target().getParent()).redirectErrorStream(true)
            .redirectOutput(ProcessBuilder.Redirect.appendTo(log.toFile())).start().toHandle();
    }
    private static boolean ready(ComposeRestartUpdate.Plan plan,ProcessHandle child)throws Exception{
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(65);Path file=plan.stage().resolve("ready");
        while(child.isAlive()&&System.nanoTime()<deadline){
            if(Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)&&Files.size(file)<=256){
                String expected=plan.nonce()+"\n"+child.pid()+"\n"+child.info().startInstant().orElseThrow()+"\n";
                if(!Files.readString(file).equals(expected))throw new IOException("Wrong candidate readiness receipt");
                return child.isAlive()&&matchesLauncher(child,ComposeUpdateArchive.launcher(plan.target(),plan.platform()));
            }
            Thread.sleep(150);
        }
        return false;
    }
}

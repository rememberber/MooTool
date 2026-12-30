package com.rememberber.mootool.nextfx.infrastructure.update;
import java.io.*;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Runs from a copied private JDK/JAR, outside the app being replaced. Never accepts a server-provided key. */
public final class FxUpdateHelper {
    private FxUpdateHelper(){}
    public static void main(String[] args){
        try{if(args.length!=1)throw new IOException("Expected owned staging directory");execute(FxRestartUpdate.read(Path.of(args[0])));}
        catch(Throwable failure){System.err.println("Restart update failed: "+failure.getMessage());System.exit(1);}
    }
    static void execute(FxRestartUpdate.Plan plan)throws Exception {
        var paths=FxRestartUpdate.planPaths(plan);
        if(!FxRestartUpdate.liveParent(plan)||!FxRestartUpdate.directoryKey(plan.target()).equals(plan.rootKey()))throw new IOException("Original application no longer matches");
        var oldLauncher=FxUpdateArchive.launcher(plan.target(),plan.platform());
        var parent=ProcessHandle.of(plan.parentPid()).orElseThrow();
        if(!parent.info().command().map(Path::of).map(p->p.toAbsolutePath().normalize()).filter(oldLauncher::equals).isPresent())throw new IOException("Parent executable changed");
        String floor=FxUpdateFloor.read(plan.stateRoot(),plan.oldVersion());
        var cache=FxUpdateCache.verify(plan.archive(),plan.oldVersion(),floor,plan.platform(),FxUpdateTrust.pinnedKey());
        if(!cache.asset().version().equals(plan.newVersion()))throw new IOException("Wrong signed release");
        Files.createDirectory(plan.stage().resolve(FxRestartUpdate.NEXT));
        Files.createDirectory(plan.stage().resolve(FxRestartUpdate.PREVIOUS));
        FxUpdateArchive.extract(plan.archive(),plan.next(),plan.newVersion(),plan.platform());
        String newKey=FxRestartUpdate.directoryKey(plan.next());
        FxUpdateArchive.verifyIdentity(plan.target(),plan.oldVersion(),plan.platform());
        FxRestartUpdate.writeNew(plan.stage().resolve("helper-started"),plan.nonce()+"\n");
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(120);
        while(FxRestartUpdate.liveParent(plan)&&System.nanoTime()<deadline)Thread.sleep(150);
        if(FxRestartUpdate.liveParent(plan)||!FxRestartUpdate.matches(plan.stage(),"proceed",plan.nonce()))throw new IOException("Parent did not authorize restart and exit");
        if(!FxRestartUpdate.directoryKey(plan.target()).equals(plan.rootKey())||
            !FxRestartUpdate.directoryKey(plan.target().getParent()).equals(plan.parentKey())||
            !FxRestartUpdate.directoryKey(plan.next()).equals(newKey))throw new IOException("Target changed before replacement");
        boolean movedOld=false,movedNew=false;ProcessHandle candidate=null;
        try{
            FxRestartUpdate.writeNew(plan.stage().resolve("swapping"),plan.nonce()+"\n");
            Files.move(plan.target(),plan.previous(),StandardCopyOption.ATOMIC_MOVE);movedOld=true;
            // No overwrite and no other process may substitute a new installation at this path.
            if(Files.exists(plan.target(),LinkOption.NOFOLLOW_LINKS))throw new IOException("Install destination reoccupied");
            Files.move(plan.next(),plan.target(),StandardCopyOption.ATOMIC_MOVE);movedNew=true;
            FxUpdateArchive.verifyIdentity(plan.target(),plan.newVersion(),plan.platform());
            candidate=launch(plan,true);
            if(!ready(plan,candidate))throw new IOException("New application did not confirm readiness");
            FxUpdateFloor.recordReady(plan.stateRoot(),plan.oldVersion(),plan.newVersion());
            FxRestartUpdate.writeNew(plan.stage().resolve("success"),plan.nonce()+"\n");
            System.out.println("Verified next-fx restart update ready; prior application retained.");
        }catch(Exception failure){
            if(candidate!=null&&candidate.isAlive()){
                if(!matchesLauncher(candidate,FxUpdateArchive.launcher(plan.target(),plan.platform())))throw new IOException("Candidate executable changed; retained backup",failure);
                candidate.destroy();
                try{candidate.onExit().get(8,TimeUnit.SECONDS);}
                catch(java.util.concurrent.TimeoutException timeout){
                    if(matchesLauncher(candidate,FxUpdateArchive.launcher(plan.target(),plan.platform()))){
                        candidate.destroyForcibly();candidate.onExit().get(8,TimeUnit.SECONDS);
                    }
                }
            }
            if(movedNew){
                // If LaunchServices or a concurrent user launch produced an ambiguous process,
                // never move a live installation. Retain the verified prior bundle for recovery.
                if(!matchingProcesses(FxUpdateArchive.launcher(plan.target(),plan.platform())).isEmpty())
                    throw new IOException("Candidate still running; previous app retained",failure);
                if(!FxRestartUpdate.directoryKey(plan.target()).equals(newKey))throw new IOException("New target changed; recover from retained backup",failure);
                Files.move(plan.target(),plan.next(),StandardCopyOption.ATOMIC_MOVE);
            }
            if(movedOld){
                if(Files.exists(plan.target(),LinkOption.NOFOLLOW_LINKS)||!FxRestartUpdate.directoryKey(plan.previous()).equals(plan.rootKey()))throw new IOException("Rollback blocked; previous app retained",failure);
                Files.move(plan.previous(),plan.target(),StandardCopyOption.ATOMIC_MOVE);
                FxUpdateArchive.verifyIdentity(plan.target(),plan.oldVersion(),plan.platform());
                ProcessHandle restored=launch(plan,false);
                FxRestartUpdate.writeNew(plan.stage().resolve("rollback-child"),restored.pid()+"\n"+restored.info().startInstant().orElseThrow()+"\n");
                FxRestartUpdate.writeNew(plan.stage().resolve("rolled-back"),plan.nonce()+"\n");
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
    private static ProcessHandle launch(FxRestartUpdate.Plan plan,boolean ready)throws Exception{
        Path launcher=FxUpdateArchive.launcher(plan.target(),plan.platform());
        if(!matchingProcesses(launcher).isEmpty())throw new IOException("Install launcher already running");
        var args=new ArrayList<String>(plan.launchArgs());
        if(ready)args.add("--fx-update-ready="+plan.stage());
        Path log=plan.stage().resolve(ready?"candidate.log":"rollback.log");
        if(plan.platform().startsWith("macos-")){
            // Start in the actual GUI session via LaunchServices, rather than inheriting
            // the updater helper's detached native UI context. Bind the new PID by exact
            // real launcher path plus fresh start instant; the ready nonce must also match.
            Instant notBefore=Instant.now().minusSeconds(2);
            var command=new ArrayList<String>(List.of("/usr/bin/open","-n","-a",plan.target().toString(),
                "--stdout",log.toString(),"--stderr",log.toString()));
            // Ignore JVM/loader override variables even if inherited by the GUI session.
            for(String name:List.of("JAVA_TOOL_OPTIONS","_JAVA_OPTIONS","JDK_JAVA_OPTIONS","CLASSPATH","DYLD_INSERT_LIBRARIES","DYLD_LIBRARY_PATH")){
                command.add("--env");command.add(name+"=");
            }
            command.add("--args");command.addAll(args);
            Process gateway=FxRestartUpdate.cleanProcess(command,plan.target().getParent())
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
        return FxRestartUpdate.cleanProcess(command,plan.target().getParent()).redirectErrorStream(true)
            .redirectOutput(ProcessBuilder.Redirect.appendTo(log.toFile())).start().toHandle();
    }
    private static boolean ready(FxRestartUpdate.Plan plan,ProcessHandle child)throws Exception{
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(65);Path file=plan.stage().resolve("ready");
        while(child.isAlive()&&System.nanoTime()<deadline){
            if(Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)&&Files.size(file)<=256){
                String expected=plan.nonce()+"\n"+child.pid()+"\n"+child.info().startInstant().orElseThrow()+"\n";
                if(!Files.readString(file).equals(expected))throw new IOException("Wrong candidate readiness receipt");
                return child.isAlive()&&matchesLauncher(child,FxUpdateArchive.launcher(plan.target(),plan.platform()));
            }
            Thread.sleep(150);
        }
        return false;
    }
}

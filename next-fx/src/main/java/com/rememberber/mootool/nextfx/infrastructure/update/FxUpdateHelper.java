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
        boolean movedOld=false,movedNew=false;Process candidate=null;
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
                candidate.destroy();if(!candidate.waitFor(8,TimeUnit.SECONDS)){candidate.destroyForcibly();candidate.waitFor();}
            }
            if(movedNew){
                if(!FxRestartUpdate.directoryKey(plan.target()).equals(newKey))throw new IOException("New target changed; recover from retained backup",failure);
                Files.move(plan.target(),plan.next(),StandardCopyOption.ATOMIC_MOVE);
            }
            if(movedOld){
                if(Files.exists(plan.target(),LinkOption.NOFOLLOW_LINKS)||!FxRestartUpdate.directoryKey(plan.previous()).equals(plan.rootKey()))throw new IOException("Rollback blocked; previous app retained",failure);
                Files.move(plan.previous(),plan.target(),StandardCopyOption.ATOMIC_MOVE);
                FxUpdateArchive.verifyIdentity(plan.target(),plan.oldVersion(),plan.platform());
                Process restored=launch(plan,false);
                FxRestartUpdate.writeNew(plan.stage().resolve("rollback-child"),restored.pid()+"\n"+restored.info().startInstant().orElseThrow()+"\n");
                FxRestartUpdate.writeNew(plan.stage().resolve("rolled-back"),plan.nonce()+"\n");
            }
            throw failure;
        }
    }
    private static Process launch(FxRestartUpdate.Plan plan,boolean ready)throws IOException{
        var command=new ArrayList<String>();command.add(FxUpdateArchive.launcher(plan.target(),plan.platform()).toString());command.addAll(plan.launchArgs());
        if(ready)command.add("--fx-update-ready="+plan.stage());
        return FxRestartUpdate.cleanProcess(command,plan.target().getParent()).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.appendTo(plan.stage().resolve(ready?"candidate.log":"rollback.log").toFile())).start();
    }
    private static boolean ready(FxRestartUpdate.Plan plan,Process child)throws Exception{
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(65);Path file=plan.stage().resolve("ready");
        while(child.isAlive()&&System.nanoTime()<deadline){
            if(Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)&&Files.size(file)<=256){
                String expected=plan.nonce()+"\n"+child.pid()+"\n"+child.info().startInstant().orElseThrow()+"\n";
                if(!Files.readString(file).equals(expected))throw new IOException("Wrong candidate readiness receipt");
                return child.isAlive();
            }
            Thread.sleep(150);
        }
        return false;
    }
}

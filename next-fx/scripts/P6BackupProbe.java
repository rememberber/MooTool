// Synthetic packaged-runtime probe. All inputs, output and live profiles are temporary.
import com.rememberber.mootool.nextfx.app.ProductIdentity;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.domain.image.DirectoryIdentity;
import java.nio.file.*;
import java.sql.DriverManager;
import java.util.concurrent.TimeUnit;
import java.util.Arrays;

class P6BackupProbe {
    static void require(boolean value,String message){if(!value)throw new IllegalStateException(message);}
    static String draft(Path database)throws Exception{
        try(var c=DriverManager.getConnection("jdbc:sqlite:"+database.toUri()+"?mode=ro");
            var statement=c.prepareStatement("SELECT payload FROM tool_draft WHERE tool_id=?")){
            statement.setString(1,"quickNote");
            try(var result=statement.executeQuery()){return result.next()?result.getString(1):null;}
        }
    }
    static void stopOwned(Process process)throws Exception{
        if(!process.isAlive())return;
        if(System.getProperty("os.name").toLowerCase(java.util.Locale.ROOT).contains("win")){
            // Exact Process created in this fixture, never search by process name.
            var kill=new ProcessBuilder("taskkill","/PID",Long.toString(process.pid()),"/T","/F").redirectErrorStream(true).start();
            if(!kill.waitFor(20,TimeUnit.SECONDS)){kill.destroyForcibly();throw new IllegalStateException("Owned recovery process termination timed out");}
            if(kill.exitValue()!=0&&process.isAlive())throw new IllegalStateException("Owned recovery process termination failed");
            require(process.waitFor(15,TimeUnit.SECONDS),"Owned recovery process did not exit");
        }else{
            process.destroy();if(!process.waitFor(8,TimeUnit.SECONDS)){process.destroyForcibly();process.waitFor();}
        }
    }
    public static void main(String[] args)throws Exception{
        Path root=Path.of(args[0]).toRealPath(),launcher=Path.of(args[1]).toRealPath();
        var identity=ProductIdentity.load(ProductIdentity.Profile.RELEASE);
        var source=AppPaths.isolated(identity,root.resolve("live-source"));
        try(var db=new SqliteDatabase(source)){
            db.open();db.drafts().save("quickNote","synthetic previous draft");
            Files.createDirectories(source.quickNoteVaultRoot());
            Files.writeString(source.quickNoteVaultRoot().resolve("笔记.md"),"synthetic note");
            var archive=root.resolve("backup.zip");var service=new BackupService(source,db);
            var preview=service.create(archive,new BackupService.Selection(false,true,true,false),()->false);
            byte[] original=Files.readAllBytes(archive);
            require(BackupService.inspect(archive,identity,()->false).equals(preview),"archive preview");
            db.drafts().save("quickNote","synthetic newer draft");
            Path recovered=service.recover(archive,preview,root,()->false);
            var paths=AppPaths.isolated(identity,recovered);
            require("synthetic previous draft".equals(draft(paths.databaseFile())),"snapshot draft");
            require(Files.readString(paths.quickNoteVaultRoot().resolve("笔记.md")).equals("synthetic note"),"snapshot note");
            var command=RecoveredProfileLauncher.command(launcher,recovered,DirectoryIdentity.read(recovered));
            Path log=root.resolve("recovery-launch.log");
            var child=new ProcessBuilder(command).redirectErrorStream(true).redirectOutput(log.toFile()).start();
            try{
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(30);
                while(child.isAlive()&&!Files.isRegularFile(paths.stateRoot().resolve("instance.lock"))&&System.nanoTime()<deadline)Thread.sleep(100);
                require(child.isAlive()&&Files.isRegularFile(paths.stateRoot().resolve("instance.lock")),"recovered instance did not acquire lock");
                Thread.sleep(2500);
                require(child.isAlive(),"recovered instance exited");
                require("synthetic previous draft".equals(draft(paths.databaseFile())),"recovered startup changed prior draft");
                require("synthetic newer draft".equals(db.drafts().load("quickNote")),"live source changed");
                db.drafts().save("quickNote","synthetic still writable");
                require("synthetic still writable".equals(db.drafts().load("quickNote")),"live source blocked");
                require(Arrays.equals(original,Files.readAllBytes(archive)),"archive changed");
                // Competing process must reject the recovered profile, not disturb source.
                Path secondLog=root.resolve("duplicate.log");
                var second=new ProcessBuilder(command).redirectErrorStream(true).redirectOutput(secondLog.toFile()).start();
                try{
                    require(second.waitFor(15,TimeUnit.SECONDS)&&second.exitValue()==3&&Files.readString(secondLog).contains("already in use"),"recovery lock not enforced");
                }finally{stopOwned(second);}
                require(child.isAlive(),"first recovered instance stopped");
                System.out.println("Packaged P6 online WAL snapshot, exact verified archive, isolated recovery launch + profile lock, source writable PASS");
            }catch(Exception failure){
                if(Files.isRegularFile(log))System.err.println(Files.readString(log));
                throw failure;
            }finally{
                stopOwned(child);
            }
        }
        try(var files=Files.list(root)){require(files.noneMatch(f->f.getFileName().toString().startsWith(".next-fx-")),"staging leak");}
    }
}

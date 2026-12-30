package com.rememberber.mootool.nextfx.infrastructure;

import com.rememberber.mootool.nextfx.app.ProductIdentity;
import com.rememberber.mootool.nextfx.domain.image.DirectoryIdentity;
import java.io.IOException;
import java.nio.file.*;
import java.util.List;
import java.util.Optional;

/** Launch only the current verified app-image binary with an explicit isolated recovery root.
 * The active instance is not stopped or replaced. No shell is involved. */
public final class RecoveredProfileLauncher {
    private RecoveredProfileLauncher(){}
    public static Optional<Path> currentLauncher(){
        try{
            var command=ProcessHandle.current().info().command();if(command.isEmpty())return Optional.empty();
            Path binary=Path.of(command.get()).toAbsolutePath().normalize();
            Path code=Path.of(ProductIdentity.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            return verifiedLauncher(binary,code);
        }catch(Exception e){return Optional.empty();}
    }
    static Optional<Path> verifiedLauncher(Path binary,Path ownJar)throws IOException{
        if(!Files.isRegularFile(binary,LinkOption.NOFOLLOW_LINKS)||!Files.isExecutable(binary)||Files.isSymbolicLink(binary))return Optional.empty();
        var name=binary.getFileName().toString();
        if(!name.equals("MooTool Next FX")&&!name.equals("MooTool Next FX.exe"))return Optional.empty();
        Path parent=binary.getParent(),app=null;
        if(parent.getFileName().toString().equals("MacOS")&&parent.getParent().getFileName().toString().equals("Contents"))
            app=parent.getParent().resolve("app");
        else if(parent.getFileName().toString().equals("bin"))app=parent.getParent().resolve("lib/app");
        else if(name.endsWith(".exe"))app=parent.resolve("app");
        if(app==null)return Optional.empty();
        Path jar=app.resolve("mootool-next-fx.jar");
        if(!Files.isRegularFile(jar,LinkOption.NOFOLLOW_LINKS)||!Files.isRegularFile(app.resolve("runtime-inventory.json"),LinkOption.NOFOLLOW_LINKS)||!jar.toRealPath().equals(ownJar.toRealPath()))return Optional.empty();
        return Optional.of(binary);
    }
    public static List<String> command(Path verifiedLauncher,Path recovery,DirectoryIdentity reviewed)throws IOException{
        if(!DirectoryIdentity.read(recovery).equals(reviewed))throw new IOException("changed-recovery");
        return List.of(verifiedLauncher.toString(),"--data-root="+recovery.toAbsolutePath().normalize());
    }
    public static void open(Path recovery,DirectoryIdentity reviewed)throws IOException{
        Path verified=currentLauncher().orElseThrow(()->new IOException("No verified packaged launcher"));
        new ProcessBuilder(command(verified,recovery,reviewed)).redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
    }
}

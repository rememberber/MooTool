package com.rememberber.mootool.next.compose.update;
import java.io.IOException;
import java.nio.file.*;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.attribute.PosixFilePermissions;

/** High-water mark outside backed-up data, only advanced after a verified candidate becomes ready. */
public final class ComposeUpdateFloor {
    private ComposeUpdateFloor(){}
    private static Path file(Path state)throws IOException{
        Path real=state.toAbsolutePath().normalize();
        if(!Files.isDirectory(real,LinkOption.NOFOLLOW_LINKS)||!real.equals(real.toRealPath()))throw new IOException("Unsafe update state root");
        return real.resolve("compose-update-version-floor");
    }
    public static String read(Path state,String installed)throws IOException{
        String current=ComposeUpdateTrust.stableVersion(installed);
        Path path=file(state);
        if(!Files.exists(path,LinkOption.NOFOLLOW_LINKS))return current;
        if(!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)||Files.size(path)>128)throw new IOException("Unsafe version floor");
        try{
            String raw=Files.readString(path,StandardCharsets.US_ASCII);
            if(!raw.startsWith("next-compose\n")||!raw.endsWith("\n"))throw new IOException("Wrong version floor identity");
            String recorded=ComposeUpdateTrust.stableVersion(raw.substring("next-compose\n".length(),raw.length()-1));
            return ComposeUpdateTrust.compare(current,recorded)>=0?current:recorded;
        }catch(IllegalArgumentException e){throw new IOException("Invalid version floor",e);}
    }
    public static void recordReady(Path state,String installed,String ready)throws IOException{
        String old=read(state,installed);if(ComposeUpdateTrust.compare(ready,old)<0)throw new IOException("Cannot lower accepted update version");
        Path target=file(state),scratch=Files.createTempFile(target.getParent(),".next-compose-floor-",".tmp");
        try{
            if(Files.getFileStore(scratch).supportsFileAttributeView("posix"))Files.setPosixFilePermissions(scratch,PosixFilePermissions.fromString("rw-------"));
            Files.writeString(scratch,"next-compose\n"+ComposeUpdateTrust.stableVersion(ready)+"\n",StandardCharsets.US_ASCII,StandardOpenOption.TRUNCATE_EXISTING);
            try(var ch=FileChannel.open(scratch,StandardOpenOption.WRITE)){ch.force(true);}
            if(Files.isSymbolicLink(target))throw new IOException("Unsafe floor path");
            Files.move(scratch,target,StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);
        }finally{Files.deleteIfExists(scratch);}
    }
}

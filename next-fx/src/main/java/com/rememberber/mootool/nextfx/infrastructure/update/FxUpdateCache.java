package com.rememberber.mootool.nextfx.infrastructure.update;
import java.io.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.regex.Pattern;

/** Re-open verified downloads without contacting the network, using only the independently pinned key. */
public final class FxUpdateCache {
    static final String OWNER="next-fx-verified-cache-v1\n";
    private static final Pattern NAME=Pattern.compile("MooTool-Next-FX-([0-9]+[.][0-9]+[.][0-9]+)-(macos-arm64|macos-x64|windows-x64|linux-x64)-update[.]zip");
    private FxUpdateCache(){}
    public record Cached(FxUpdateDownload.VerifiedRelease release,FxUpdateTrust.Asset asset,Path archive){}
    static boolean owned(Path root,Path dir)throws IOException {
        if(!dir.toAbsolutePath().normalize().getParent().equals(root)||!dir.getFileName().toString().matches("verified-[0-9]+")||
            !Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS)||!dir.toRealPath().equals(dir))return false;
        Path owner=dir.resolve("owner");
        return Files.isRegularFile(owner,LinkOption.NOFOLLOW_LINKS)&&Files.size(owner)==OWNER.length()&&Files.readString(owner,StandardCharsets.US_ASCII).equals(OWNER);
    }
    static byte[] read(Path file,int max)throws IOException {
        if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)||Files.size(file)>max)throw new IOException("Unsafe cached proof");
        try(var in=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){byte[] bytes=in.readNBytes(max+1);if(bytes.length>max)throw new IOException("Proof too large");return bytes;}
    }
    static Cached verify(Path archive,String current,String floor,String platform,PublicKey key)throws IOException,GeneralSecurityException{
        var matcher=NAME.matcher(archive.getFileName().toString());
        if(!matcher.matches()||!matcher.group(2).equals(platform))throw new IOException("Wrong cache asset");
        Path dir=archive.toAbsolutePath().normalize().getParent();
        byte[] body=read(dir.resolve(FxUpdateTrust.MANIFEST),FxUpdateTrust.MAX_MANIFEST);
        byte[] sig=read(dir.resolve(FxUpdateTrust.SIGNATURE),64);
        var manifest=FxUpdateTrust.verify(body,sig,matcher.group(1),current,floor,key);
        var asset=manifest.forPlatform(platform);FxUpdateTrust.validateFile(archive,asset);
        return new Cached(new FxUpdateDownload.VerifiedRelease(manifest,body,sig),asset,archive);
    }
    public static Optional<Cached> reopen(Path cache,String current,String floor)throws IOException,GeneralSecurityException{
        return reopen(cache,current,floor,FxUpdateTrust.currentPlatform(),FxUpdateTrust.pinnedKey());
    }
    static Optional<Cached> reopen(Path cache,String current,String floor,String platform,PublicKey key)throws IOException,GeneralSecurityException{
        Path root=cache.toAbsolutePath().normalize();
        if(!Files.exists(root,LinkOption.NOFOLLOW_LINKS))return Optional.empty();
        if(!Files.isDirectory(root,LinkOption.NOFOLLOW_LINKS)||!root.toRealPath().equals(root))throw new IOException("Unsafe update cache");
        var options=new ArrayList<Path>();
        // Cap enumeration; only our own exact staging prefix is considered.
        try(var dirs=Files.newDirectoryStream(root,"verified-*")){
            int count=0;
            for(Path dir:dirs){
                if(++count>128)throw new IOException("Too many update cache entries");
                if(!owned(root,dir))continue;
                try(var files=Files.newDirectoryStream(dir,"*-update.zip")){
                    for(Path file:files){
                        var m=NAME.matcher(file.getFileName().toString());
                        if(m.matches()&&m.group(2).equals(platform)&&FxUpdateTrust.compare(m.group(1),current)>0&&FxUpdateTrust.compare(m.group(1),floor)>=0){
                            options.add(file);
                            if(options.size()>16)throw new IOException("Too many update candidates");
                        }
                    }
                }catch(IllegalArgumentException ignored){}
            }
        }
        options.sort((a,b)->FxUpdateTrust.compare(version(b),version(a)));
        for(Path archive:options){
            try{return Optional.of(verify(archive,current,floor,platform,key));}
            catch(IOException|GeneralSecurityException rejected){/* never trust or execute invalid proof */}
        }
        return Optional.empty();
    }
    private static String version(Path path){var m=NAME.matcher(path.getFileName().toString());if(!m.matches())throw new IllegalArgumentException();return m.group(1);}
    /** Seven-day cleanup of only exact owned completed/partial cache objects; no recursive unknown paths. */
    public static void cleanup(Path cache,Path keep,Instant now)throws IOException{
        Path root=cache.toAbsolutePath().normalize();
        if(!Files.isDirectory(root,LinkOption.NOFOLLOW_LINKS)||!root.equals(root.toRealPath()))return;
        try(var directories=Files.newDirectoryStream(root,"verified-*")){
            int count=0;
            for(Path dir:directories){
                if(++count>128)return;
                if(keep!=null&&keep.toAbsolutePath().normalize().startsWith(dir))continue;
                if(!owned(root,dir)||Files.getLastModifiedTime(dir,LinkOption.NOFOLLOW_LINKS).toInstant().isAfter(now.minus(Duration.ofDays(7))))continue;
                List<Path> objects;
                try(var files=Files.list(dir)){objects=files.limit(6).toList();}
                if(objects.size()>4||objects.stream().anyMatch(f->!Files.isRegularFile(f,LinkOption.NOFOLLOW_LINKS)||!(Set.of("owner","download.part",FxUpdateTrust.MANIFEST,FxUpdateTrust.SIGNATURE).contains(f.getFileName().toString())||NAME.matcher(f.getFileName().toString()).matches())))continue;
                for(Path f:objects)Files.deleteIfExists(f);
                Files.deleteIfExists(dir);
            }
        }
    }
}

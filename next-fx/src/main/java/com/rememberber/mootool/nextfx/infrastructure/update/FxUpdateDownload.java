package com.rememberber.mootool.nextfx.infrastructure.update;

import com.fasterxml.jackson.databind.*;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.nio.channels.FileChannel;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.GeneralSecurityException;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;

/** Bounded official release lookup and private verified downloads, no automatic installation. */
public final class FxUpdateDownload {
    static final URI API=URI.create("https://api.github.com/repos/rememberber/MooTool/releases");
    static final int MAX_RELEASE_LIST=8*1024*1024, MAX_PAGES=5;
    private static final ScheduledExecutorService DEADLINES=Executors.newSingleThreadScheduledExecutor(r->{Thread t=new Thread(r,"nextfx-update-deadline");t.setDaemon(true);return t;});
    private FxUpdateDownload(){}
    public record VerifiedRelease(FxUpdateTrust.Manifest manifest,byte[] body,byte[] signature){
        public VerifiedRelease{ body=body.clone();signature=signature.clone(); }
        @Override public byte[] body(){return body.clone();}
        @Override public byte[] signature(){return signature.clone();}
    }
    public static Optional<VerifiedRelease> check(String current,String floor,BooleanSupplier cancelled) throws IOException,GeneralSecurityException {
        // Fail closed before doing any I/O for snapshots or missing independent trust.
        FxUpdateTrust.stableVersion(current);FxUpdateTrust.stableVersion(floor);
        var key=FxUpdateTrust.pinnedKey();
        String latest=current;boolean complete=false;
        // Do not use global Latest. GitHub listing is only an untrusted version discovery input.
        for(int page=1;page<=MAX_PAGES;page++){
            URI uri=URI.create(API+"?per_page=20&page="+page);
            byte[] raw=read(uri,MAX_RELEASE_LIST,Duration.ofSeconds(30),cancelled,true);
            JsonNode list=new ObjectMapper().readTree(raw);
            if(!list.isArray())throw new IOException("Invalid release list");
            String candidate=latestVersion(list,latest);
            if(FxUpdateTrust.compare(candidate,latest)>0)latest=candidate;
            if(list.size()<20){complete=true;break;}
        }
        if(FxUpdateTrust.compare(latest,current)<=0||FxUpdateTrust.compare(latest,floor)<0){if(!complete)throw new IOException("FX release search exceeded bounded listing");return Optional.empty();}
        byte[] body=read(FxUpdateTrust.manifestURL(latest,false),FxUpdateTrust.MAX_MANIFEST,Duration.ofSeconds(30),cancelled,false);
        byte[] signature=read(FxUpdateTrust.manifestURL(latest,true),64,Duration.ofSeconds(30),cancelled,false);
        return Optional.of(new VerifiedRelease(FxUpdateTrust.verify(body,signature,latest,current,floor,key),body,signature));
    }
    static String latestVersion(JsonNode releases,String current) {
        String latest=FxUpdateTrust.stableVersion(current);
        for(JsonNode r:releases){
            if(!r.path("draft").isBoolean()||r.path("draft").asBoolean()||!r.path("prerelease").isBoolean()||r.path("prerelease").asBoolean())continue;
            String tag=r.path("tag_name").asText("");
            if(!tag.startsWith(FxUpdateTrust.TAG_PREFIX))continue;
            try{
                String version=FxUpdateTrust.stableVersion(tag.substring(FxUpdateTrust.TAG_PREFIX.length()));
                if(FxUpdateTrust.compare(version,latest)>0)latest=version;
            }catch(IllegalArgumentException ignored){}
        }
        return latest;
    }

    /** Each download is written to new private scratch, never overwrites an existing cache file. */
    public static Path download(VerifiedRelease release,FxUpdateTrust.Asset asset,String current,String floor,Path cache,BooleanSupplier cancelled,IntConsumer progress)throws IOException,GeneralSecurityException {
        var checked=FxUpdateTrust.verify(release.body(),release.signature(),asset.version(),current,floor,FxUpdateTrust.pinnedKey());
        if(!checked.equals(release.manifest())||!checked.forPlatform(asset.platform()).equals(asset)||!asset.platform().equals(FxUpdateTrust.currentPlatform()))throw new IOException("Asset not in verified manifest or wrong platform");
        Path root=cache.toAbsolutePath().normalize();Files.createDirectories(root);
        if(!Files.isDirectory(root,LinkOption.NOFOLLOW_LINKS)||!root.toRealPath().equals(root))throw new IOException("Unsafe cache root");
        if(Files.getFileStore(root).supportsFileAttributeView("posix"))Files.setPosixFilePermissions(root,PosixFilePermissions.fromString("rwx------"));
        // No mutable shared target: each verified result owns a UUID staging directory.
        Path owned=Files.createTempDirectory(root,"verified-");
        Path part=owned.resolve("download.part"),target=owned.resolve(asset.artifact());
        boolean success=false;
        try {
            Files.writeString(owned.resolve("owner"),FxUpdateCache.OWNER,StandardOpenOption.CREATE_NEW);
            try(OutputStream out=Files.newOutputStream(part,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE)){
                if(Files.getFileStore(part).supportsFileAttributeView("posix"))Files.setPosixFilePermissions(part,PosixFilePermissions.fromString("rw-------"));
                transfer(FxUpdateTrust.assetURL(asset),asset.bytes(),Duration.ofMinutes(10),cancelled,false,out,progress);
            }
            try(var file=FileChannel.open(part,StandardOpenOption.WRITE)){file.force(true);}
            FxUpdateTrust.validateFile(part,asset);
            if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new InterruptedIOException("Canceled");
            Path proof=owned.resolve(FxUpdateTrust.MANIFEST),signature=owned.resolve(FxUpdateTrust.SIGNATURE);
            Files.write(proof,release.body(),StandardOpenOption.CREATE_NEW);Files.write(signature,release.signature(),StandardOpenOption.CREATE_NEW);
            if(Files.getFileStore(proof).supportsFileAttributeView("posix")){Files.setPosixFilePermissions(proof,PosixFilePermissions.fromString("rw-------"));Files.setPosixFilePermissions(signature,PosixFilePermissions.fromString("rw-------"));}
            for(Path path:List.of(proof,signature))try(var channel=FileChannel.open(path,StandardOpenOption.WRITE)){channel.force(true);}
            Files.move(part,target,StandardCopyOption.ATOMIC_MOVE);
            success=true;progress.accept(100);return target;
        }finally{if(!success){Files.deleteIfExists(part);Files.deleteIfExists(target);Files.deleteIfExists(owned.resolve(FxUpdateTrust.MANIFEST));Files.deleteIfExists(owned.resolve(FxUpdateTrust.SIGNATURE));Files.deleteIfExists(owned.resolve("owner"));Files.deleteIfExists(owned);}}
    }

    private static byte[] read(URI uri,int max,Duration timeout,BooleanSupplier cancelled,boolean api)throws IOException{
        ByteArrayOutputStream output=new ByteArrayOutputStream();
        transfer(uri,max,timeout,cancelled,api,output,n->{});
        return output.toByteArray();
    }
    static boolean allowed(URI uri,boolean api){
        if(!api)return FxUpdateTrust.allowedDownload(uri);
        return uri!=null&&"https".equals(uri.getScheme())&&"api.github.com".equals(uri.getHost())&&uri.getUserInfo()==null&&uri.getFragment()==null&&uri.getPort()==-1&&uri.getPath().equals(API.getPath());
    }
    private static void transfer(URI start,long limit,Duration timeout,BooleanSupplier cancelled,boolean api,OutputStream out,IntConsumer progress)throws IOException{
        long end=System.nanoTime()+timeout.toNanos();
        URI uri=start;
        for(int redirect=0;redirect<=5;redirect++){
            if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new InterruptedIOException("Canceled");
            if(!allowed(uri,api))throw new IOException("Untrusted next-fx update endpoint");
            long remaining=end-System.nanoTime();if(remaining<=0)throw new SocketTimeoutException("Update deadline");
            HttpURLConnection connection=(HttpURLConnection)uri.toURL().openConnection();
            connection.setInstanceFollowRedirects(false);connection.setConnectTimeout((int)Math.max(1,Math.min(15_000,TimeUnit.NANOSECONDS.toMillis(remaining))));
            connection.setReadTimeout((int)Math.max(1,Math.min(15_000,TimeUnit.NANOSECONDS.toMillis(remaining))));
            connection.setRequestProperty("Accept-Encoding","identity");connection.setRequestProperty("User-Agent","MooTool-Next-FX-Updater");
            if(api)connection.setRequestProperty("Accept","application/vnd.github+json");
            var kill=DEADLINES.schedule(connection::disconnect,remaining,TimeUnit.NANOSECONDS);
            // Poll only while this exact connection exists; cancellation closes the wait immediately.
            var cancel=DEADLINES.scheduleWithFixedDelay(()->{if(cancelled.getAsBoolean())connection.disconnect();},100,100,TimeUnit.MILLISECONDS);
            try{
                int status=connection.getResponseCode();
                if(status>=300&&status<400&&!api){
                    String location=connection.getHeaderField("Location");
                    if(location==null||location.length()>4096)throw new IOException("Invalid update redirect");
                    uri=uri.resolve(location);continue;
                }
                if(status!=200)throw new IOException("Official next-fx release unavailable: HTTP "+status);
                String encoding=connection.getHeaderField("Content-Encoding");
                if(encoding!=null&&!encoding.equalsIgnoreCase("identity"))throw new IOException("Unexpected response encoding");
                long size=connection.getContentLengthLong();
                if(size>limit)throw new IOException("Oversized response");
                try(InputStream in=connection.getInputStream()){copyBounded(in,out,limit,end,cancelled,progress);}
                return;
            }finally{cancel.cancel(false);kill.cancel(false);connection.disconnect();}
        }
        throw new IOException("Too many update redirects");
    }
    static long copyBounded(InputStream in,OutputStream out,long limit,long end,BooleanSupplier cancelled,IntConsumer progress)throws IOException{
        long copied=0;int last=-1;byte[] chunk=new byte[64*1024];
        while(true){
            if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new InterruptedIOException("Canceled");
            if(System.nanoTime()>=end)throw new SocketTimeoutException("Update deadline");
            int count=in.read(chunk);
            if(count<0)break;
            if(count>limit-copied)throw new IOException("Signed length limit exceeded");
            out.write(chunk,0,count);copied+=count;
            int pct=(int)(copied*99/Math.max(1,limit));if(pct!=last){progress.accept(pct);last=pct;}
        }
        if(System.nanoTime()>=end)throw new SocketTimeoutException("Update deadline");
        return copied;
    }
}

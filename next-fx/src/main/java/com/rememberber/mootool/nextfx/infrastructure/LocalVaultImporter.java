package com.rememberber.mootool.nextfx.infrastructure;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.rememberber.mootool.nextfx.domain.image.DirectoryIdentity;
import com.rememberber.mootool.nextfx.domain.image.ImageEngine;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.time.Instant;
import java.util.*;
import java.util.function.BooleanSupplier;

/** Explicit selected exported-document import. Never opens another product's database,
 * modifies its source tree, reads credentials, or attaches its Git/remote metadata. */
public final class LocalVaultImporter {
    public enum Kind{JSON,NOTES}
    public record Item(String sourceRelative,String targetRelative,long bytes,String sha256,boolean attachment){}
    public record Preview(Path source,DirectoryIdentity identity,Kind kind,List<Item> items,int skipped,long bytes){}
    public record Result(Path directory,int documents,int attachments,int skipped){}
    private static final int MAX_ENTRIES=2000,MAX_DEPTH=12,MAX_FILE=20*1024*1024;
    private static final long MAX_TOTAL=128L*1024*1024;
    private final AppPaths paths;
    public LocalVaultImporter(AppPaths paths){this.paths=paths;}

    public Preview preview(Path source,Kind kind,BooleanSupplier cancel)throws IOException{
        source=source.toAbsolutePath().normalize();var identity=DirectoryIdentity.read(source);rejectSource(identity.real());
        final Path root=source;List<Item> items=new ArrayList<>();Set<String> names=new HashSet<>();int[] visited={0},skipped={0};long[] total={0};
        Files.walkFileTree(root,EnumSet.noneOf(FileVisitOption.class),MAX_DEPTH,new SimpleFileVisitor<>(){
            @Override public FileVisitResult preVisitDirectory(Path dir,BasicFileAttributes attrs)throws IOException{
                check(cancel);if(++visited[0]>MAX_ENTRIES)throw fail("limit");
                if(!dir.equals(root)){String name=dir.getFileName().toString();if(name.startsWith(".")&&!name.equals(".assets")){skipped[0]++;return FileVisitResult.SKIP_SUBTREE;}}
                if(!dir.toRealPath().startsWith(identity.real()))throw fail("path");return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFile(Path file,BasicFileAttributes attrs)throws IOException{
                check(cancel);if(++visited[0]>MAX_ENTRIES)throw fail("limit");
                String relative=root.relativize(file).toString().replace(File.separatorChar,'/');
                String lower=relative.toLowerCase(Locale.ROOT);
                boolean asset=kind==Kind.NOTES&&relative.matches("(?:[^/]+/)*\\.assets/[a-f0-9-]{36}\\.(png|jpg|gif)");
                boolean text=kind==Kind.JSON?lower.endsWith(".json"):lower.endsWith(".md")||lower.endsWith(".txt");
                if(!attrs.isRegularFile()||attrs.isSymbolicLink()||!asset&&!text||!safe(relative,asset)||relative.contains("/.assets/")&&!asset){skipped[0]++;return FileVisitResult.CONTINUE;}
                byte[] bytes;
                try{bytes=read(file,root,cancel);if(asset){
                    var decoded=ImageEngine.decode(bytes);if(!ImageEngine.extensionMatches(relative,decoded.format()))throw fail("image");
                }else StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes));}
                catch(IOException|IllegalArgumentException e){check(cancel);skipped[0]++;return FileVisitResult.CONTINUE;}
                String target=kind==Kind.NOTES&&!asset&&lower.endsWith(".txt")?relative.substring(0,relative.length()-4)+".md":relative;
                if(!names.add(Normalizer.normalize(target,Normalizer.Form.NFC).toLowerCase(Locale.ROOT)))throw fail("collision");
                total[0]+=bytes.length;if(total[0]>MAX_TOTAL)throw fail("size");
                items.add(new Item(relative,target,bytes.length,hash(bytes),asset));return FileVisitResult.CONTINUE;
            }
        });
        if(!DirectoryIdentity.read(root).equals(identity))throw fail("changed");
        items.sort(Comparator.comparing(Item::sourceRelative));
        if(items.stream().noneMatch(i->!i.attachment()))throw fail("empty");
        return new Preview(root,identity,kind,List.copyOf(items),skipped[0],total[0]);
    }

    public Result importConfirmed(Preview expected,BooleanSupplier cancel)throws IOException{
        check(cancel);var current=preview(expected.source(),expected.kind(),cancel);if(!current.equals(expected))throw fail("changed");
        Path vault=expected.kind()==Kind.JSON?paths.jsonVaultRoot():paths.quickNoteVaultRoot();Files.createDirectories(vault);
        var targetIdentity=DirectoryIdentity.read(vault);rejectSource(expected.identity().real());
        Path stage=Files.getFileStore(vault).supportsFileAttributeView("posix")?Files.createTempDirectory(vault,".fx-import-",PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))):Files.createTempDirectory(vault,".fx-import-");
        boolean moved=false;
        try{
            for(Item item:expected.items()){
                check(cancel);Path from=expected.source().resolve(item.sourceRelative()).normalize();byte[] bytes=read(from,expected.source(),cancel);
                if(bytes.length!=item.bytes()||!hash(bytes).equals(item.sha256()))throw fail("changed");
                Path to=stage.resolve(item.targetRelative()).normalize();if(!to.startsWith(stage)||to.equals(stage))throw fail("path");
                Files.createDirectories(to.getParent());Files.write(to,bytes,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE);
            }
            if(!preview(expected.source(),expected.kind(),cancel).equals(expected)||!DirectoryIdentity.read(vault).equals(targetIdentity))throw fail("changed");
            var report=Map.of("format",1,"kind",expected.kind().name(),"createdAt",Instant.now().toString(),"skipped",expected.skipped(),"files",expected.items());
            Files.write(stage.resolve(".fx-import-report.json"),new ObjectMapper().writeValueAsBytes(report),StandardOpenOption.CREATE_NEW);
            check(cancel);Path destination=vault.resolve("Imported-"+UUID.randomUUID());
            Files.move(stage,destination);moved=true;
            int assets=(int)expected.items().stream().filter(Item::attachment).count();
            return new Result(destination,expected.items().size()-assets,assets,expected.skipped());
        }finally{if(!moved&&Files.exists(stage,LinkOption.NOFOLLOW_LINKS))try(var stream=Files.walk(stage)){for(Path item:stream.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(item);}}
    }
    private void rejectSource(Path source)throws IOException{
        for(Path root:List.of(paths.dataRoot(),paths.configRoot(),paths.cacheRoot(),paths.stateRoot()))if(Files.exists(root,LinkOption.NOFOLLOW_LINKS)){
            Path ours=root.toRealPath();if(source.startsWith(ours)||ours.startsWith(source))throw fail("profile-source");
        }
    }
    private static boolean safe(String path,boolean asset){
        if(path.length()>400||path.contains("\\")||path.contains(":"))return false;
        for(String segment:path.split("/",-1)){
            String stem=segment.split("\\.",2)[0].toUpperCase(Locale.ROOT);
            if(segment.isEmpty()||segment.equals(".")||segment.equals("..")||segment.startsWith(".")&&!(asset&&segment.equals(".assets"))||
                segment.endsWith(" ")||segment.endsWith(".")||stem.matches("CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]")||
                segment.chars().anyMatch(c->Character.isISOControl(c)||"<>\"|?*".indexOf(c)>=0))return false;
        }return true;
    }
    private static byte[] read(Path file,Path source,BooleanSupplier cancel)throws IOException{
        check(cancel);var before=Files.readAttributes(file,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
        if(!before.isRegularFile()||before.isSymbolicLink()||before.size()>MAX_FILE||!file.toRealPath().startsWith(source.toRealPath()))throw fail("file");
        byte[] bytes;try(var in=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){bytes=in.readNBytes(MAX_FILE+1);}
        check(cancel);var after=Files.readAttributes(file,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
        if(bytes.length!=before.size()||bytes.length>MAX_FILE||!after.isRegularFile()||after.size()!=before.size()||!Objects.equals(before.fileKey(),after.fileKey())||!before.lastModifiedTime().equals(after.lastModifiedTime()))throw fail("changed");return bytes;
    }
    private static String hash(byte[] bytes){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}catch(Exception e){throw new IllegalStateException(e);}}
    private static void check(BooleanSupplier cancel)throws IOException{if(cancel.getAsBoolean()||Thread.currentThread().isInterrupted())throw fail("cancelled");}
    private static IOException fail(String code){return new IOException(code);}
}

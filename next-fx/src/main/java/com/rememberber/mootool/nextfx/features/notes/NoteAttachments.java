package com.rememberber.mootool.nextfx.features.notes;
import com.rememberber.mootool.nextfx.infrastructure.JsonVaultStore;
import java.nio.file.*;
import java.io.IOException;
import java.util.UUID;
import javax.imageio.ImageIO;
import java.io.ByteArrayInputStream;

/** Images only, local, never downloaded; bounded dimensions and bytes. */
public final class NoteAttachments {
    private static final long MAX_BYTES=10L*1024*1024,MAX_PIXELS=20_000_000L;
    static final long MAX_CLIPBOARD_PIXELS=8_000_000L;
    private final Path root;
    public NoteAttachments(Path root){this.root=root.toAbsolutePath().normalize();}
    private Path safeParent(String document){Path file=root.resolve(document).normalize();if(document.isBlank()||Path.of(document).isAbsolute()||!file.startsWith(root)||file.equals(root)||Files.isSymbolicLink(root)||java.util.Arrays.stream(document.replace('\\','/').split("/",-1)).anyMatch(part->part.isBlank()||part.startsWith(".")))throw new IllegalArgumentException("note.attachment.path");Path p=root;for(Path part:root.relativize(file.getParent())){p=p.resolve(part);if(Files.isSymbolicLink(p))throw new IllegalArgumentException("note.attachment.path");}Path assets=file.getParent().resolve(".assets");if(Files.isSymbolicLink(assets))throw new IllegalArgumentException("note.attachment.path");return assets;}
    public String importImage(String document,Path source) throws IOException {
       if(!Files.isRegularFile(source)||Files.size(source)>MAX_BYTES)throw new IllegalArgumentException("note.attachment.limit");
       byte[] bytes;try(var in=Files.newInputStream(source)){bytes=in.readNBytes((int)MAX_BYTES+1);if(bytes.length>MAX_BYTES)throw new IllegalArgumentException("note.attachment.limit");}
       return importBytes(document,bytes);
    }
    private String importBytes(String document,byte[] bytes)throws IOException {
       if(bytes.length==0||bytes.length>MAX_BYTES)throw new IllegalArgumentException("note.attachment.limit");
       String extension;try(var stream=ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))){if(stream==null)throw new IllegalArgumentException("note.attachment.type");var readers=ImageIO.getImageReaders(stream);if(!readers.hasNext())throw new IllegalArgumentException("note.attachment.type");var reader=readers.next();try{reader.setInput(stream,true,true);if((long)reader.getWidth(0)*reader.getHeight(0)>MAX_PIXELS)throw new IllegalArgumentException("note.attachment.limit");extension=switch(reader.getFormatName().toLowerCase(java.util.Locale.ROOT)){case "png"->"png";case "jpeg","jpg"->"jpg";case "gif"->"gif";default->throw new IllegalArgumentException("note.attachment.type");};}finally{reader.dispose();}}
       Path dest=safeParent(document);Files.createDirectories(dest);String name=UUID.randomUUID()+"."+extension;Path stage=Files.createTempFile(dest,".mootool-asset-",".tmp");try{Files.write(stage,bytes);Files.createLink(dest.resolve(name),stage);}finally{Files.deleteIfExists(stage);}return ".assets/"+name;
    }
    /** Accept a snapshot from an explicit clipboard action, never the system clipboard itself. */
    public String importPixels(String document,int width,int height,int[] argb)throws IOException{
        if(width<1||height<1||(long)width*height>MAX_CLIPBOARD_PIXELS||argb.length!=(long)width*height)
            throw new IllegalArgumentException("note.attachment.limit");
        var image=new java.awt.image.BufferedImage(width,height,java.awt.image.BufferedImage.TYPE_INT_ARGB);
        image.setRGB(0,0,width,height,argb,0,width);
        // A bounded output refuses an incompressible clipboard bitmap instead of allocating unbounded PNG bytes.
        try(var out=new java.io.ByteArrayOutputStream()){
            var limited=new java.io.FilterOutputStream(out){
                long count;
                private void reserve(int n)throws IOException{if(n<0||count+n>MAX_BYTES)throw new IOException("note.attachment.limit");count+=n;}
                @Override public void write(int value)throws IOException{reserve(1);out.write(value);}
                @Override public void write(byte[] data,int offset,int length)throws IOException{reserve(length);out.write(data,offset,length);}
            };
            if(!ImageIO.write(image,"png",limited))throw new IOException("note.attachment.type");
            return importBytes(document,out.toByteArray());
        }finally{image.flush();}
    }
    /** Decode one bounded frame from the exact local bytes; never let a replaced file load unbounded. */
    public byte[] thumbnail(String document,String reference)throws IOException{
        Path path=resolveImage(document,reference);byte[] data;
        try(var in=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)){data=in.readNBytes((int)MAX_BYTES+1);}
        if(data.length>MAX_BYTES)throw new IllegalArgumentException("note.attachment.limit");
        try(var stream=ImageIO.createImageInputStream(new ByteArrayInputStream(data))){
            var readers=ImageIO.getImageReaders(stream);if(!readers.hasNext())throw new IllegalArgumentException("note.attachment.type");var reader=readers.next();
            try{
                reader.setInput(stream,true,true);int width=reader.getWidth(0),height=reader.getHeight(0);
                if(width<1||height<1||(long)width*height>MAX_PIXELS)throw new IllegalArgumentException("note.attachment.limit");
                var image=reader.read(0);double scale=Math.min(1,Math.min(420d/width,300d/height));
                var thumb=new java.awt.image.BufferedImage(Math.max(1,(int)(width*scale)),Math.max(1,(int)(height*scale)),java.awt.image.BufferedImage.TYPE_INT_ARGB);
                var graphics=thumb.createGraphics();try{graphics.setRenderingHint(java.awt.RenderingHints.KEY_INTERPOLATION,java.awt.RenderingHints.VALUE_INTERPOLATION_BILINEAR);graphics.drawImage(image,0,0,thumb.getWidth(),thumb.getHeight(),null);}finally{graphics.dispose();image.flush();}
                try(var out=new java.io.ByteArrayOutputStream()){ImageIO.write(thumb,"png",out);return out.toByteArray();}finally{thumb.flush();}
            }finally{reader.dispose();}
        }
    }
    private static final java.util.regex.Pattern LINKED=java.util.regex.Pattern.compile("(?<=\\()\\.assets/[a-f0-9-]{36}\\.(?:png|jpg|gif)(?=\\))");
    private static java.util.List<String> references(String raw){
        var list=new java.util.LinkedHashSet<String>();var match=LINKED.matcher(raw);int count=0;
        while(match.find()){list.add(match.group());count++;}
        int occurrences=0,pos=0;while((pos=raw.indexOf(".assets/",pos))>=0){occurrences++;pos+=8;}
        if(count!=occurrences||list.size()>100)throw new IllegalArgumentException("note.attachment.move");
        return java.util.List.copyOf(list);
    }
    private static byte[] boundedBytes(Path file)throws IOException{
        if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))throw new IOException("Attachment is not a regular file");
        try(var input=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){byte[] bytes=input.readNBytes((int)MAX_BYTES+1);if(bytes.length==0||bytes.length>MAX_BYTES)throw new IOException("Attachment size limit");return bytes;}
    }
    /** Copies referenced assets into the destination directory before moving the note.
     * The original assets remain for other documents; no existing destination is replaced. */
    public void copyForMove(String from,String to,String raw)throws IOException{
        var refs=references(raw);if(refs.isEmpty())return;
        Path source=safeParent(from),destination=safeParent(to);
        if(source.equals(destination))return;
        if(Files.exists(root.resolve(to),LinkOption.NOFOLLOW_LINKS))throw new FileAlreadyExistsException(to);
        if(!Files.isDirectory(destination.getParent(),LinkOption.NOFOLLOW_LINKS))throw new IOException("Invalid destination folder");
        long total=0;
        for(String ref:refs){
            byte[] bytes=boundedBytes(resolveImage(from,ref));total+=bytes.length;if(total>64L*1024*1024)throw new IOException("Attachment move limit");
            Files.createDirectories(destination);Path target=destination.resolve(ref.substring(8));
            if(Files.exists(target,LinkOption.NOFOLLOW_LINKS)){if(!java.util.Arrays.equals(bytes,boundedBytes(target)))throw new FileAlreadyExistsException(target.toString());continue;}
            Path temp=Files.createTempFile(destination,".mootool-asset-",".tmp");
            try{Files.write(temp,bytes);try{Files.createLink(target,temp);}catch(FileAlreadyExistsException e){if(!java.util.Arrays.equals(bytes,boundedBytes(target)))throw e;}}
            finally{Files.deleteIfExists(temp);}
        }
    }
    /** Complete export bundle under one new ZIP filename with preserved relative references. */
    public void exportBundle(String document,String markdown,Path target)throws IOException{
        var refs=references(markdown);byte[] body=markdown.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        if(body.length>JsonVaultStore.MAX_BYTES)throw new IOException("Note export size limit");
        if(Files.exists(target,LinkOption.NOFOLLOW_LINKS))throw new FileAlreadyExistsException(target.toString());
        Path parent=target.toAbsolutePath().getParent();if(parent==null||!Files.isDirectory(parent))throw new IOException("Invalid export folder");
        Path temp=Files.createTempFile(parent,".mootool-note-",".tmp");long total=body.length;
        try{
            try(var zip=new java.util.zip.ZipOutputStream(Files.newOutputStream(temp))){
                zip.putNextEntry(new java.util.zip.ZipEntry(Path.of(document).getFileName().toString()));zip.write(body);zip.closeEntry();
                for(String ref:refs){byte[] bytes=boundedBytes(resolveImage(document,ref));total+=bytes.length;if(total>64L*1024*1024)throw new IOException("Note bundle size limit");zip.putNextEntry(new java.util.zip.ZipEntry(ref));zip.write(bytes);zip.closeEntry();}
            }
            Files.createLink(target.toAbsolutePath(),temp);
        }finally{Files.deleteIfExists(temp);}
    }
    private static final java.util.regex.Pattern GENERATED=java.util.regex.Pattern.compile("[a-f0-9-]{36}\\.(?:png|jpg|gif)",java.util.regex.Pattern.CASE_INSENSITIVE);
    public record Orphan(String relativePath,long bytes,java.nio.file.attribute.FileTime modified,String sha256){}
    /** Candidate audit is deliberately conservative: all local text and persisted drafts are scanned.
     * Any unreadable file, symlink or exceeded bound aborts the entire audit; nothing is deleted. */
    public java.util.List<Orphan> auditOrphans(java.util.Collection<String> drafts,java.time.Instant olderThan)throws IOException{
        if(!Files.isDirectory(root,LinkOption.NOFOLLOW_LINKS)||Files.isSymbolicLink(root))throw new IOException("Invalid Vault root");
        java.util.Set<String> referenced=new java.util.HashSet<>();java.util.List<Orphan> candidates=new java.util.ArrayList<>();long[] total={0};int[] entries={0};
        java.util.function.Consumer<String> references=text->{
            var matcher=GENERATED.matcher(text);while(matcher.find())referenced.add(matcher.group().toLowerCase(java.util.Locale.ROOT));
        };
        for(String draft:drafts){if(draft==null)continue;total[0]+=draft.length()*2L;if(total[0]>64L*1024*1024)throw new IOException("Audit limit");references.accept(draft);}
        Files.walkFileTree(root,java.util.EnumSet.noneOf(FileVisitOption.class),32,new SimpleFileVisitor<Path>(){
            private void count()throws IOException{if(++entries[0]>4000)throw new IOException("Audit entry limit");if(Thread.currentThread().isInterrupted())throw new IOException("Audit canceled");}
            @Override public FileVisitResult preVisitDirectory(Path dir,java.nio.file.attribute.BasicFileAttributes attrs)throws IOException{
                count();if(!dir.equals(root)&&java.util.Set.of(".git",".asset-quarantine").contains(dir.getFileName().toString()))return FileVisitResult.SKIP_SUBTREE;
                return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFile(Path file,java.nio.file.attribute.BasicFileAttributes attrs)throws IOException{
                count();if(attrs.isSymbolicLink()||!attrs.isRegularFile())throw new IOException("Audit requires regular local files");
                if(file.getParent().getFileName().toString().equals(".assets")){
                    if(GENERATED.matcher(file.getFileName().toString()).matches()&&attrs.lastModifiedTime().toInstant().isBefore(olderThan)){
                        if(attrs.size()>MAX_BYTES||total[0]+attrs.size()>64L*1024*1024)throw new IOException("Attachment audit limit");
                        byte[] bytes=boundedBytes(file);total[0]+=bytes.length;if(bytes.length!=attrs.size()||total[0]>64L*1024*1024)throw new IOException("Attachment audit changed");
                        candidates.add(new Orphan(root.relativize(file).toString().replace('\\','/'),attrs.size(),attrs.lastModifiedTime(),sha256(bytes)));
                    }
                    return FileVisitResult.CONTINUE;
                }
                if(attrs.size()>JsonVaultStore.MAX_BYTES||total[0]+attrs.size()>64L*1024*1024)throw new IOException("Audit limit");
                byte[] bytes;try(var in=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){bytes=in.readNBytes(JsonVaultStore.MAX_BYTES+1);}
                total[0]+=bytes.length;if(bytes.length>JsonVaultStore.MAX_BYTES||total[0]>64L*1024*1024)throw new IOException("Audit limit");
                references.accept(new String(bytes,java.nio.charset.StandardCharsets.UTF_8));return FileVisitResult.CONTINUE;
            }
        });
        return candidates.stream().filter(c->!referenced.contains(Path.of(c.relativePath()).getFileName().toString().toLowerCase(java.util.Locale.ROOT))).sorted(java.util.Comparator.comparing(Orphan::relativePath)).toList();
    }
    private static String sha256(byte[] bytes){
        try{return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes));}
        catch(java.security.NoSuchAlgorithmException impossible){throw new IllegalStateException(impossible);}
    }
    /** Reversible quarantine only. Re-scan all references and compare all exact
     * candidate identities against the user's reviewed set; do not remove newly
     * found or changed files. Manifest and directory layout preserve restoration. */
    public Path quarantine(java.util.List<Orphan> reviewed,java.util.Collection<String> drafts,java.time.Instant cutoff)throws IOException {
        if(reviewed.isEmpty())throw new IOException("No attachments selected");
        var fresh=auditOrphans(drafts,cutoff);if(!fresh.containsAll(reviewed)||new java.util.HashSet<>(reviewed).size()!=reviewed.size())throw new IOException("Attachment review changed");
        Path quarantineRoot=root.resolve(".asset-quarantine");if(Files.isSymbolicLink(quarantineRoot))throw new IOException("Unsafe quarantine folder");Files.createDirectories(quarantineRoot);
        Path batch=Files.createDirectory(quarantineRoot.resolve(UUID.randomUUID().toString()));
        var json=new com.fasterxml.jackson.databind.ObjectMapper();var manifest=json.createArrayNode();
        for(var entry:reviewed){var row=manifest.addObject();row.put("original",entry.relativePath());row.put("sha256",entry.sha256());row.put("size",entry.bytes());}
        Files.writeString(batch.resolve("manifest.json"),json.writerWithDefaultPrettyPrinter().writeValueAsString(manifest),StandardOpenOption.CREATE_NEW);
        java.util.List<Orphan> moved=new java.util.ArrayList<>();
        try{
            for(var entry:reviewed){
                Path source=root.resolve(entry.relativePath()).normalize(),dest=batch.resolve(entry.relativePath()).normalize();
                if(!source.startsWith(root)||!dest.startsWith(batch)||!Files.isRegularFile(source,LinkOption.NOFOLLOW_LINKS)||!sha256(boundedBytes(source)).equals(entry.sha256()))throw new IOException("Attachment changed");
                for(Path p=source.getParent();!p.equals(root);p=p.getParent())if(Files.isSymbolicLink(p))throw new IOException("Attachment path changed");
                Files.createDirectories(dest.getParent());Files.move(source,dest);moved.add(entry);
            }
            return batch;
        }catch(IOException ex){
            // Restore only when the original path is still vacant; never
            // overwrite a concurrent replacement. The manifest remains usable.
            for(var entry:moved){Path from=batch.resolve(entry.relativePath()),to=root.resolve(entry.relativePath());try{
                boolean safe=true;for(Path p=to.getParent();!p.equals(root);p=p.getParent())if(Files.isSymbolicLink(p)){safe=false;break;}
                if(safe&&Files.isDirectory(to.getParent(),LinkOption.NOFOLLOW_LINKS)&&!Files.exists(to,LinkOption.NOFOLLOW_LINKS))Files.move(from,to);
            }catch(IOException ignored){}}
            throw new IOException("Quarantine stopped. Recovery folder: "+batch,ex);
        }
    }
    public Path resolveImage(String document,String reference){if(!reference.matches("\\.assets/[a-f0-9-]{36}\\.(png|jpg|gif)"))throw new IllegalArgumentException("note.attachment.path");Path file=safeParent(document).resolve(reference.substring(8));if(Files.isSymbolicLink(file)||!Files.isRegularFile(file))throw new IllegalArgumentException("note.attachment.path");return file;}
}

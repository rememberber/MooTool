package com.rememberber.mootool.nextfx.infrastructure;

import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.DeserializationFeature;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.rememberber.mootool.nextfx.app.ProductIdentity;
import java.io.*;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.security.MessageDigest;
import java.sql.DriverManager;
import java.text.Normalizer;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ExecutionException;
import java.util.function.BooleanSupplier;
import java.util.zip.*;

/** Local, selected-scope backup and validated recovery into a new isolated profile.
 * No live profile replacement, cache, lock, WAL, Git metadata or system credential access. */
public final class BackupService {
    public static final int FORMAT=1,MAX_FILES=10_000,MAX_MANIFEST=2*1024*1024;
    public static final long MAX_FILE=64L*1024*1024,MAX_DB=256L*1024*1024,
            MAX_TOTAL=512L*1024*1024,MAX_ARCHIVE=MAX_TOTAL+32L*1024*1024;
    private static final String DB="data/MooToolNextFX.db",CONFIG="config/settings.json",MANIFEST="manifest.json";
    private static final ObjectMapper JSON=JsonMapper.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    public record Selection(boolean settings,boolean database,boolean vaults,boolean images){
        public static Selection defaults(){return new Selection(true,false,true,true);}
    }
    public record FileRecord(String name,long size,String sha256){}
    public record Manifest(int formatVersion,String productId,String profile,String appVersion,int dbSchema,String createdAt,
                           Selection selection,List<FileRecord> files){}
    public record Preview(Manifest manifest,long totalBytes,String archiveSha256){}
    private record Source(String name,Path path,Path allowedRoot){}
    private final AppPaths paths;private final SqliteDatabase database;
    public BackupService(AppPaths paths,SqliteDatabase database){this.paths=Objects.requireNonNull(paths);this.database=Objects.requireNonNull(database);}

    public Preview create(Path destination,Selection selection,BooleanSupplier cancelled)throws IOException{
        Objects.requireNonNull(selection);check(cancelled);
        destination=destination.toAbsolutePath().normalize();if(!destination.getFileName().toString().endsWith(".zip"))throw invalid("extension");
        if(Files.exists(destination,LinkOption.NOFOLLOW_LINKS))throw invalid("exists");
        Path parent=destination.getParent();requireDirectory(parent);rejectProfileDestination(parent);
        Path scratch=privateDirectory(parent,".next-fx-backup-");
        Path archive=scratch.resolve("backup.zip");
        try{
            List<Source> sources=new ArrayList<>();
            if(selection.settings()&&Files.exists(paths.settingsFile(),LinkOption.NOFOLLOW_LINKS))sources.add(new Source(CONFIG,paths.settingsFile(),paths.configRoot()));
            if(selection.database()){
                for(Path f:List.of(paths.databaseFile(),Path.of(paths.databaseFile()+"-wal")))if(Files.exists(f,LinkOption.NOFOLLOW_LINKS)&&Files.size(f)>MAX_DB)throw invalid("size");
                Path snapshot=scratch.resolve("snapshot.db");
                awaitSnapshot(database.backupSnapshot(snapshot));
                check(cancelled);verifyDatabase(snapshot,SqliteDatabase.SCHEMA_VERSION);sources.add(new Source(DB,snapshot,scratch));
            }
            if(selection.vaults()){
                collect(paths.jsonVaultRoot(),"data/vaults/json",sources,cancelled);
                collect(paths.quickNoteVaultRoot(),"data/vaults/quick-note",sources,cancelled);
            }
            if(selection.images())collect(paths.dataRoot().resolve("images"),"data/images",sources,cancelled);
            if(sources.isEmpty()||sources.size()>MAX_FILES)throw invalid("empty-or-limit");
            sources.sort(Comparator.comparing(Source::name));
            List<FileRecord> files=new ArrayList<>();Set<String> collision=new HashSet<>();long total=0;
            try(var out=new ZipOutputStream(new BufferedOutputStream(Files.newOutputStream(archive,StandardOpenOption.CREATE_NEW)))){
                out.setLevel(Deflater.BEST_SPEED);
                for(Source source:sources){
                    check(cancelled);validateName(source.name,selection);if(!collision.add(collisionKey(source.name)))throw invalid("duplicate");
                    var before=attributes(source.path,source.allowedRoot);long size=before.size();
                    if(size>limit(source.name)||total+size>MAX_TOTAL)throw invalid("size");
                    out.putNextEntry(new ZipEntry(source.name));MessageDigest digest=sha256();
                    long count;try(var in=Files.newInputStream(source.path,LinkOption.NOFOLLOW_LINKS)){count=transfer(in,out,digest,size,cancelled);}
                    out.closeEntry();var after=attributes(source.path,source.allowedRoot);
                    if(count!=size||!same(before,after))throw invalid("changed");
                    files.add(new FileRecord(source.name,count,hex(digest)));total+=count;
                }
                var manifest=new Manifest(FORMAT,ProductIdentity.PRODUCT_ID,paths.identity().profile().name(),paths.identity().version(),SqliteDatabase.SCHEMA_VERSION,Instant.now().toString(),selection,List.copyOf(files));
                byte[] metadata=JSON.writeValueAsBytes(manifest);if(metadata.length>MAX_MANIFEST)throw invalid("manifest");
                out.putNextEntry(new ZipEntry(MANIFEST));out.write(metadata);out.closeEntry();
            }
            if(Files.getFileStore(archive).supportsFileAttributeView("posix"))Files.setPosixFilePermissions(archive,PosixFilePermissions.fromString("rw-------"));
            try(var channel=FileChannel.open(archive,StandardOpenOption.WRITE)){channel.force(true);}
            Preview preview=inspect(archive,paths.identity(),cancelled);
            check(cancelled);requireDirectory(parent);rejectProfileDestination(parent);
            // A same-filesystem exclusive link never overwrites any pre-existing destination.
            Files.createLink(destination,archive);return preview;
        }finally{cleanup(scratch);}
    }

    public static Preview inspect(Path archive,ProductIdentity identity,BooleanSupplier cancelled)throws IOException{
        archive=archive.toAbsolutePath().normalize();var before=archiveAttrs(archive);validateCentralDirectory(archive,before.size());
        String digest=hashFile(archive,before.size(),cancelled);Manifest manifest;
        try(var zip=new ZipFile(archive.toFile())){
            manifest=manifest(zip,identity);verifyEntries(zip,manifest,null,cancelled);
        }
        if(!same(before,archiveAttrs(archive))||!digest.equals(hashFile(archive,before.size(),cancelled)))throw invalid("changed");
        return new Preview(manifest,manifest.files().stream().mapToLong(FileRecord::size).sum(),digest);
    }

    /** A second validation after explicit preview, into a fresh profile under the selected directory.
     * The active application and original archive are untouched. */
    public Path recover(Path archive,Preview confirmed,Path parent,BooleanSupplier cancelled)throws IOException{
        Objects.requireNonNull(confirmed);check(cancelled);
        parent=parent.toAbsolutePath().normalize();requireDirectory(parent);rejectProfileDestination(parent);
        archive=archive.toAbsolutePath().normalize();var before=archiveAttrs(archive);validateCentralDirectory(archive,before.size());
        if(!confirmed.archiveSha256().equals(hashFile(archive,before.size(),cancelled)))throw invalid("changed");
        Path scratch=privateDirectory(parent,".next-fx-restore-");
        Path dest=parent.resolve("MooTool-Next-FX-Recovered-"+UUID.randomUUID());boolean moved=false;
        try{
            Manifest manifest;
            try(var zip=new ZipFile(archive.toFile())){
                manifest=manifest(zip,paths.identity());
                if(!manifest.equals(confirmed.manifest()))throw invalid("changed");
                verifyEntries(zip,manifest,scratch,cancelled);
            }
            if(!same(before,archiveAttrs(archive))||!confirmed.archiveSha256().equals(hashFile(archive,before.size(),cancelled)))throw invalid("changed");
            Path db=scratch.resolve(DB);
            if(Files.exists(db,LinkOption.NOFOLLOW_LINKS)){
                verifyDatabase(db,manifest.dbSchema());
                var marker=JSON.createObjectNode();
                marker.put("productId",ProductIdentity.PRODUCT_ID).put("profile",paths.identity().profile().name().toLowerCase(Locale.ROOT)).put("appVersion",manifest.appVersion()).put("schema",manifest.dbSchema());
                Files.write(scratch.resolve("data/product.json"),JSON.writeValueAsBytes(marker),StandardOpenOption.CREATE_NEW);
            }
            check(cancelled);requireDirectory(parent);rejectProfileDestination(parent);Files.move(scratch,dest);moved=true;
            return dest;
        }finally{if(!moved)cleanup(scratch);}
    }


    private static void awaitSnapshot(java.util.concurrent.CompletableFuture<Void> task)throws IOException{
        // Do not delete the private destination while the queued SQLite operation can still write it.
        boolean interrupted=false;
        try{for(;;){try{task.get();break;}catch(InterruptedException e){interrupted=true;}}}
        catch(ExecutionException e){throw new IOException("snapshot",e.getCause());}
        finally{if(interrupted)Thread.currentThread().interrupt();}
        if(interrupted)throw invalid("cancelled");
    }
    /** Reject large/ambiguous central directories before ZipFile allocates its index.
     * The bounded FX format never requires ZIP64, split archives or comments. */
    private static void validateCentralDirectory(Path zip,long size)throws IOException{
        if(size<22)throw invalid("archive");
        var b=ByteBuffer.allocate(22).order(ByteOrder.LITTLE_ENDIAN);
        try(var channel=Files.newByteChannel(zip,Set.of(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS))){
            channel.position(size-22);while(b.hasRemaining())if(channel.read(b)<0)throw invalid("archive");
        }
        b.flip();if(b.getInt()!=0x06054b50||b.getShort()!=0||b.getShort()!=0)throw invalid("archive");
        int disk=Short.toUnsignedInt(b.getShort()),entries=Short.toUnsignedInt(b.getShort());
        long length=Integer.toUnsignedLong(b.getInt()),offset=Integer.toUnsignedLong(b.getInt());
        if(entries<1||entries>MAX_FILES+1||entries!=disk||length>8L*1024*1024||offset+length!=size-22||b.getShort()!=0)throw invalid("archive");
    }

    private static Manifest manifest(ZipFile zip,ProductIdentity identity)throws IOException{
        ZipEntry metadata=zip.getEntry(MANIFEST);if(metadata==null||metadata.isDirectory()||metadata.getSize()<1||metadata.getSize()>MAX_MANIFEST)throw invalid("manifest");
        byte[] bytes;try(var in=zip.getInputStream(metadata)){bytes=in.readNBytes(MAX_MANIFEST+1);}
        if(bytes.length!=metadata.getSize()||bytes.length>MAX_MANIFEST)throw invalid("manifest");
        Manifest m;
        try{m=JSON.readValue(bytes,Manifest.class);Instant.parse(m.createdAt());}catch(Exception e){throw invalid("manifest");}
        if(m.formatVersion()!=FORMAT||!ProductIdentity.PRODUCT_ID.equals(m.productId())||!identity.profile().name().equals(m.profile())||
            m.dbSchema()!=SqliteDatabase.SCHEMA_VERSION||newer(m.appVersion(),identity.version())||
            m.selection()==null||m.files()==null||m.files().isEmpty()||m.files().size()>MAX_FILES)throw invalid("identity-or-schema");
        long total=0;Set<String> collision=new HashSet<>();
        for(FileRecord f:m.files()){
            if(f==null)throw invalid("manifest");
            validateName(f.name(),m.selection());
            if(!collision.add(collisionKey(f.name()))||f.size()<0||f.size()>limit(f.name())||f.sha256()==null||!f.sha256().matches("[a-f0-9]{64}"))throw invalid("manifest");
            total+=f.size();if(total>MAX_TOTAL)throw invalid("size");
        }
        return m;
    }
    private static void verifyEntries(ZipFile zip,Manifest manifest,Path extract,BooleanSupplier cancelled)throws IOException{
        Map<String,FileRecord> expected=new HashMap<>();for(FileRecord f:manifest.files())expected.put(f.name(),f);
        Set<String> seen=new HashSet<>();int count=0;
        for(var entries=zip.entries();entries.hasMoreElements();){
            check(cancelled);ZipEntry entry=entries.nextElement();String name=entry.getName();
            if(++count>MAX_FILES+1||entry.isDirectory()||!seen.add(name))throw invalid("duplicate");
            if(name.equals(MANIFEST))continue;
            FileRecord f=expected.get(name);
            if(f==null||entry.getSize()!=f.size()||entry.getCompressedSize()<0||entry.getCompressedSize()>MAX_ARCHIVE)throw invalid("entry");
            Path target=extract==null?null:extract.resolve(name).normalize();
            if(target!=null){
                if(!target.startsWith(extract)||target.equals(extract))throw invalid("path");
                Files.createDirectories(target.getParent());
            }
            var digest=sha256();
            long n;try(var in=zip.getInputStream(entry);var out=target==null?OutputStream.nullOutputStream():Files.newOutputStream(target,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE)){
                n=transfer(in,out,digest,f.size(),cancelled);
            }
            if(n!=f.size()||!hex(digest).equals(f.sha256()))throw invalid("hash");
        }
        if(!seen.contains(MANIFEST)||count!=expected.size()+1||!seen.containsAll(expected.keySet()))throw invalid("entry");
    }

    private static void collect(Path root,String prefix,List<Source> output,BooleanSupplier cancelled)throws IOException{
        if(!Files.exists(root,LinkOption.NOFOLLOW_LINKS))return;requireDirectory(root);
        Files.walkFileTree(root,EnumSet.noneOf(FileVisitOption.class),32,new SimpleFileVisitor<>(){
            @Override public FileVisitResult preVisitDirectory(Path dir,BasicFileAttributes attrs)throws IOException{
                check(cancelled);if(!dir.equals(root)&&dir.getFileName().toString().equalsIgnoreCase(".git"))return FileVisitResult.SKIP_SUBTREE;
                if(!dir.toRealPath().startsWith(root.toRealPath()))throw invalid("path");return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFile(Path file,BasicFileAttributes attr)throws IOException{
                check(cancelled);String name=file.getFileName().toString();
                if(name.equalsIgnoreCase(".git")||name.equals(".DS_Store"))return FileVisitResult.CONTINUE;
                if(!attr.isRegularFile()||attr.isSymbolicLink())throw invalid("link");
                if(output.size()>=MAX_FILES)throw invalid("limit");
                String relative=root.relativize(file).toString().replace(File.separatorChar,'/');
                output.add(new Source(prefix+"/"+relative,file,root));return FileVisitResult.CONTINUE;
            }
        });
    }
    private static void validateName(String name,Selection selection)throws IOException{
        if(name==null||name.length()>512||name.indexOf('\\')>=0||name.startsWith("/")||name.contains(":"))throw invalid("path");
        String[] pieces=name.split("/",-1);if(pieces.length>34)throw invalid("path");
        for(String piece:pieces){
            String stem=piece.split("\\.",2)[0].toUpperCase(Locale.ROOT);
            if(piece.isEmpty()||piece.equals(".")||piece.equals("..")||piece.equalsIgnoreCase(".git")||piece.endsWith(".")||piece.endsWith(" ")||
               piece.chars().anyMatch(c->Character.isISOControl(c)||"<>\"|?*".indexOf(c)>=0)||stem.matches("CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]"))throw invalid("path");
        }
        boolean allowed=name.equals(CONFIG)&&selection.settings()||name.equals(DB)&&selection.database()||
                selection.vaults()&&(name.startsWith("data/vaults/json/")||name.startsWith("data/vaults/quick-note/"))||
                selection.images()&&name.startsWith("data/images/");
        if(!allowed)throw invalid("scope");
    }
    private static String collisionKey(String name){return Normalizer.normalize(name,Normalizer.Form.NFC).toLowerCase(Locale.ROOT);}
    private void rejectProfileDestination(Path parent)throws IOException{
        Path real=parent.toRealPath();
        for(Path root:List.of(paths.configRoot(),paths.dataRoot(),paths.cacheRoot(),paths.stateRoot())){
            if(Files.exists(root,LinkOption.NOFOLLOW_LINKS)&&real.startsWith(root.toRealPath()))throw invalid("profile-destination");
        }
    }
    private static BasicFileAttributes attributes(Path file,Path root)throws IOException{
        requireDirectory(root);var attrs=Files.readAttributes(file,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
        if(!attrs.isRegularFile()||attrs.isSymbolicLink()||!file.toRealPath().startsWith(root.toRealPath()))throw invalid("link");
        return attrs;
    }
    private static BasicFileAttributes archiveAttrs(Path file)throws IOException{
        var attrs=Files.readAttributes(file,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
        if(!attrs.isRegularFile()||attrs.isSymbolicLink()||attrs.size()<1||attrs.size()>MAX_ARCHIVE)throw invalid("archive");return attrs;
    }
    private static boolean same(BasicFileAttributes a,BasicFileAttributes b){return a.size()==b.size()&&a.lastModifiedTime().equals(b.lastModifiedTime())&&Objects.equals(a.fileKey(),b.fileKey());}
    private static long limit(String name){return name.equals(DB)?MAX_DB:MAX_FILE;}
    private static long transfer(InputStream in,OutputStream out,MessageDigest digest,long max,BooleanSupplier cancelled)throws IOException{
        byte[] buf=new byte[65536];long n=0;for(int read;(read=in.read(buf))>=0;){check(cancelled);if(read==0)continue;n+=read;if(n>max)throw invalid("size");digest.update(buf,0,read);out.write(buf,0,read);}return n;
    }
    private static String hashFile(Path file,long size,BooleanSupplier cancelled)throws IOException{
        MessageDigest digest=sha256();try(var in=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){if(transfer(in,OutputStream.nullOutputStream(),digest,size,cancelled)!=size)throw invalid("changed");}return hex(digest);
    }
    private static MessageDigest sha256(){try{return MessageDigest.getInstance("SHA-256");}catch(Exception e){throw new IllegalStateException(e);}}
    private static String hex(MessageDigest d){return HexFormat.of().formatHex(d.digest());}
    private static void requireDirectory(Path p)throws IOException{if(p==null||!Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS)||Files.isSymbolicLink(p))throw invalid("directory");}
    private static Path privateDirectory(Path parent,String prefix)throws IOException{
        return Files.getFileStore(parent).supportsFileAttributeView("posix")?Files.createTempDirectory(parent,prefix,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))):Files.createTempDirectory(parent,prefix);
    }
    private static boolean newer(String version,String current)throws IOException{
        if(version==null||!version.matches("[0-9]{1,5}\\.[0-9]{1,5}\\.[0-9]{1,5}(-SNAPSHOT)?"))throw invalid("version");
        String[] a=version.split("-")[0].split("\\."),b=current.split("-")[0].split("\\.");
        for(int i=0;i<3;i++){int cmp=Integer.compare(Integer.parseInt(a[i]),Integer.parseInt(b[i]));if(cmp!=0)return cmp>0;}return false;
    }
    private static void verifyDatabase(Path db,int schema)throws IOException{
        try(var c=DriverManager.getConnection("jdbc:sqlite:"+db.toUri()+"?mode=ro&immutable=1");var s=c.createStatement()){
            s.execute("PRAGMA query_only=ON");s.execute("PRAGMA trusted_schema=OFF");
            // Validate the known plain table layout before evaluating integrity of an untrusted archive.
            Map<String,Set<String>> expected=Map.of(
                "schema_version",Set.of("version","applied_at"),
                "window_state",Set.of("id","payload","updated_at"),
                "history_entry",Set.of("id","tool_id","summary","input_text","output_text","extra_data","created_at"),
                "tool_draft",Set.of("tool_id","payload","updated_at"),
                "favorite_entry",Set.of("id","kind","name","value","created_at"));
            Set<String> tables=new HashSet<>();
            try(var rs=s.executeQuery("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")){
                while(rs.next()){
                    String type=rs.getString(1),name=rs.getString(2),definition=rs.getString(3);
                    if(!"table".equals(type)||!expected.containsKey(name)||definition==null||
                        !definition.stripLeading().toUpperCase(Locale.ROOT).startsWith("CREATE TABLE "))throw invalid("database");
                    tables.add(name);
                }
            }
            if(!tables.equals(expected.keySet()))throw invalid("database");
            for(String name:expected.keySet()){
                Set<String> columns=new HashSet<>();
                try(var rs=s.executeQuery("PRAGMA table_xinfo("+name+")")){
                    while(rs.next()){
                        if(rs.getInt("hidden")!=0||!Set.of("TEXT","INTEGER").contains(rs.getString("type").toUpperCase(Locale.ROOT)))throw invalid("database");
                        columns.add(rs.getString("name"));
                    }
                }
                if(!columns.equals(expected.get(name)))throw invalid("database");
            }
            try(var rs=s.executeQuery("SELECT COALESCE(MAX(version),0) FROM schema_version")){if(!rs.next()||rs.getInt(1)!=schema)throw invalid("schema");}
            try(var rs=s.executeQuery("PRAGMA integrity_check")){if(!rs.next()||!"ok".equals(rs.getString(1))||rs.next())throw invalid("database");}
        }catch(java.sql.SQLException e){throw new IOException("database",e);}
    }
    private static IOException invalid(String code){return new IOException(code);}
    private static void check(BooleanSupplier cancelled)throws IOException{if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw invalid("cancelled");}
    private static void cleanup(Path p)throws IOException{if(Files.exists(p,LinkOption.NOFOLLOW_LINKS))try(var walk=Files.walk(p)){for(Path x:walk.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(x);}}
}

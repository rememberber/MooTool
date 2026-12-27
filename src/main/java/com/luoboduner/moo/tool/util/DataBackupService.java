package com.luoboduner.moo.tool.util;

import org.sqlite.SQLiteConnection;
import java.io.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.sql.*;
import java.util.*;
import java.util.zip.*;

/** Portable, verified local backup. Restore is staged and applied before the application opens its DB. */
public final class DataBackupService {
    public static final String DB="MooTool.db", CONFIG="config.setting";
    private static final String MANIFEST="manifest.properties";
    public static final Set<String> VAULTS=Set.of("quick-note-vault","json-vault","images");
    private static final long LIMIT=512L*1024*1024;
    private DataBackupService(){}
    public record Preview(Path directory, Set<String> entries) implements AutoCloseable {
        public void close() throws IOException {deleteTree(directory);}
    }
    public static void create(Path archive, Path db, Path config, boolean includeDb, boolean includeConfig)throws Exception{
        create(archive,db,config,includeDb,includeConfig,Map.of());
    }
    public static void create(Path archive,Path db,Path config,boolean includeDb,boolean includeConfig,Map<String,Path> vaults)throws Exception{
        if(!includeDb&&!includeConfig&&vaults.isEmpty())throw new IOException("Select at least one backup category");
        if(!VAULTS.containsAll(vaults.keySet()))throw new IOException("Unsupported vault category");
        if(Files.exists(archive))throw new IOException("Backup destination already exists");
        Path work=privateDirectory(archive.toAbsolutePath().getParent(),".mootool-backup-");
        try{
            Properties manifest=new Properties();manifest.setProperty("format","mootool-classic-1");
            if(includeDb){snapshot(db,work.resolve(DB));validateDb(work.resolve(DB));manifest.setProperty(DB,hash(work.resolve(DB)));}
            if(includeConfig){if(!Files.isRegularFile(config))throw new IOException("Configuration file missing");Files.copy(config,work.resolve(CONFIG));manifest.setProperty(CONFIG,hash(work.resolve(CONFIG)));}
            long total=0;int count=0;
            for(String name:List.of(DB,CONFIG))if(Files.exists(work.resolve(name)))total+=Files.size(work.resolve(name));
            for(var vault:vaults.entrySet()){
                Path source=vault.getValue().toRealPath();if(!Files.isDirectory(source)||work.toAbsolutePath().normalize().startsWith(source))throw new IOException("Choose a backup destination outside the source vault");
                try(var walk=Files.walk(source)){for(var iterator=walk.iterator();iterator.hasNext();){Path file=iterator.next();Path relative=source.relativize(file);
                    if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)||relative.toString().isEmpty()||java.util.stream.StreamSupport.stream(relative.spliterator(),false).anyMatch(part->part.toString().equals(".git")))continue;
                    String name=vault.getKey()+"/"+relative.toString().replace(File.separatorChar,'/');safeName(name);
                    if(++count>20000)throw new IOException("Too many vault files");long size=Files.size(file);if(size>LIMIT-total)throw new IOException("Backup exceeds 512 MiB limit");total+=size;
                    Path target=work.resolve(name);Files.createDirectories(target.getParent());Files.copy(file,target);long actual=Files.size(target);if(actual!=size)throw new IOException("Vault file changed during backup; retry");manifest.setProperty(name,hash(target));
                }}
            }
            if(manifest.size()<=1)throw new IOException("No selected data was available to back up");
            try(OutputStream out=Files.newOutputStream(work.resolve(MANIFEST))){manifest.store(out,"MooTool backup checksums");}
            Path zip=work.resolve("backup.zip");try(ZipOutputStream out=new ZipOutputStream(Files.newOutputStream(zip))){
                for(String name:manifest.stringPropertyNames().stream().filter(n->!n.equals("format")).sorted().toList()){Path source=work.resolve(name);out.putNextEntry(new ZipEntry(name));Files.copy(source,out);out.closeEntry();}
                out.putNextEntry(new ZipEntry(MANIFEST));Files.copy(work.resolve(MANIFEST),out);out.closeEntry();}
            restrict(zip);Files.move(zip,archive.toAbsolutePath());
        }finally{deleteTree(work);}
    }
    public static Preview inspect(Path archive,Path privateRoot)throws Exception{
        Path work=privateDirectory(privateRoot,".mootool-preview-");boolean success=false;
        try{
            Set<String> files=new HashSet<>();long total=0;
            try(ZipInputStream in=new ZipInputStream(Files.newInputStream(archive))){for(ZipEntry e;(e=in.getNextEntry())!=null;){
                String name=e.getName();safeName(name);if(e.isDirectory()||!files.add(name)||files.size()>20003)throw new IOException("Unsupported or duplicate backup entry");Files.createDirectories(work.resolve(name).getParent());
                try(OutputStream out=Files.newOutputStream(work.resolve(name),StandardOpenOption.CREATE_NEW)){byte[] buf=new byte[8192];for(int n;(n=in.read(buf))!=-1;){total+=n;if(total>LIMIT)throw new IOException("Backup exceeds 512 MiB limit");out.write(buf,0,n);}}}}
            if(!files.remove(MANIFEST)||files.isEmpty())throw new IOException("Backup manifest missing");
            Properties manifest=new Properties();try(InputStream in=Files.newInputStream(work.resolve(MANIFEST))){manifest.load(in);}
            if(!"mootool-classic-1".equals(manifest.getProperty("format")))throw new IOException("Unsupported backup version");
            for(String name:files)if(!hash(work.resolve(name)).equals(manifest.getProperty(name)))throw new IOException("Backup checksum mismatch: "+name);
            if(files.contains(DB))validateDb(work.resolve(DB));Set<String> categories=new HashSet<>();files.forEach(name->categories.add(name.split("/",2)[0]));success=true;return new Preview(work,Set.copyOf(categories));
        }finally{if(!success)deleteTree(work);}
    }
    /** Explicitly stage only the categories reviewed by the user. The database path is local, not read from the archive. */
    public static void stage(Preview preview,Path home,Path database,Set<String> selected)throws Exception{
        if(selected.isEmpty()||!preview.entries().containsAll(selected))throw new IOException("Invalid restore selection");
        Path pending=home.resolve("pending-restore");if(Files.exists(pending))throw new IOException("A restore is already pending restart");
        Path work=privateDirectory(home,".mootool-stage-");boolean success=false;
        try{
            Properties manifest=new Properties();manifest.setProperty("dbTarget",database.toAbsolutePath().normalize().toString());
            for(String name:selected){
                if(VAULTS.contains(name)){try(var walk=Files.walk(preview.directory().resolve(name))){for(Path file:walk.filter(Files::isRegularFile).toList()){
                    Path relative=preview.directory().relativize(file);String key=relative.toString().replace(File.separatorChar,'/');safeName(key);Path target=work.resolve(relative);Files.createDirectories(target.getParent());Files.copy(file,target);manifest.setProperty(key,hash(target));
                }}continue;}
                Files.copy(preview.directory().resolve(name),work.resolve(name));
                if(CONFIG.equals(name)) {
                    // Preserve the current local DB location instead of allowing an archive to redirect it.
                    var settings=new cn.hutool.setting.Setting(work.resolve(name).toFile(),java.nio.charset.StandardCharsets.UTF_8,false);
                    settings.putByGroup("dbFilePath","func.advanced",database.toAbsolutePath().getParent().toString());
                    settings.store(work.resolve(name).toString());
                }
                manifest.setProperty(name,hash(work.resolve(name)));}
            try(OutputStream out=Files.newOutputStream(work.resolve(MANIFEST))){manifest.store(out,"Local pending restore");}
            Files.move(work,pending,StandardCopyOption.ATOMIC_MOVE);success=true;
        }finally{if(!success)deleteTree(work);}
    }
    public static void applyPendingRestore(Path home)throws Exception{
        Path pending=home.resolve("pending-restore");if(!Files.isDirectory(pending,LinkOption.NOFOLLOW_LINKS))return;
        Properties manifest=new Properties();try(InputStream in=Files.newInputStream(pending.resolve(MANIFEST))){manifest.load(in);}
        Path db=Path.of(manifest.getProperty("dbTarget")).toAbsolutePath().normalize();if(!DB.equals(db.getFileName().toString()))throw new IOException("Invalid restore database target");
        Path config=home.resolve("config").resolve(CONFIG);boolean restoreDb=manifest.containsKey(DB),restoreConfig=manifest.containsKey(CONFIG);
        for(String name:manifest.stringPropertyNames())if(!name.equals("dbTarget")){safeName(name);if(!hash(pending.resolve(name)).equals(manifest.getProperty(name)))throw new IOException("Pending backup checksum changed");}
        if(restoreDb)validateDb(pending.resolve(DB));
        Path rollback=privateDirectory(home,"restore-rollback-");boolean oldDb=Files.exists(db),oldConfig=Files.exists(config);
        if(restoreDb&&oldDb)snapshot(db,rollback.resolve(DB));if(restoreConfig&&oldConfig)Files.copy(config,rollback.resolve(CONFIG));
        try{
            if(restoreDb){Files.createDirectories(db.getParent());restoreDb(db,pending.resolve(DB));validateDb(db);}
            if(restoreConfig){Files.createDirectories(config.getParent());replaceFile(pending.resolve(CONFIG),config);}
            if(VAULTS.stream().anyMatch(name->Files.isDirectory(pending.resolve(name)))){
                Path recovered=privateDirectory(home,".recovering-vaults-");boolean complete=false;
                try {for(String name:VAULTS)if(Files.isDirectory(pending.resolve(name))){
                    try(var walk=Files.walk(pending.resolve(name))){for(Path file:walk.filter(Files::isRegularFile).toList()){
                        Path target=recovered.resolve(pending.relativize(file));Files.createDirectories(target.getParent());Files.copy(file,target);
                    }}
                }Files.move(recovered,home.resolve("recovered-vaults-"+UUID.randomUUID()),StandardCopyOption.ATOMIC_MOVE);complete=true;}
                finally{if(!complete)deleteTree(recovered);}
            }
        }catch(Exception failure){
            try{if(restoreDb){if(oldDb)restoreDb(db,rollback.resolve(DB));else Files.deleteIfExists(db);}if(restoreConfig){if(oldConfig)replaceFile(rollback.resolve(CONFIG),config);else Files.deleteIfExists(config);}}
            catch(Exception rollbackFailure){failure.addSuppressed(rollbackFailure);}throw failure;
        }
        deleteTree(pending);
    }
    private static void safeName(String name)throws IOException{
        if(Set.of(DB,CONFIG,MANIFEST).contains(name))return;
        String[] pieces=name.split("/",-1);if(pieces.length<2||!VAULTS.contains(pieces[0])||name.length()>1024||name.indexOf('\\')>=0||name.indexOf(':')>=0||name.indexOf('\0')>=0)throw new IOException("Unsafe backup path");
        for(String piece:pieces)if(piece.isEmpty()||piece.equals(".")||piece.equals("..")||piece.equals(".git")||piece.endsWith(".")||piece.endsWith(" ")||piece.matches("(?i)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\\..*)?"))throw new IOException("Unsafe backup path");
    }
    private static void restoreDb(Path target,Path source)throws Exception{
        try(Connection c=DriverManager.getConnection("jdbc:sqlite:"+target)){int rc=c.unwrap(SQLiteConnection.class).getDatabase().restore("main",source.toString(),null);if(rc!=0)throw new IOException("SQLite restore failed: "+rc);}
    }
    public static void snapshot(Path source,Path target)throws Exception{
        if(!Files.isRegularFile(source)||Files.exists(target))throw new IOException("Invalid snapshot path");
        try(Connection c=DriverManager.getConnection("jdbc:sqlite:"+source.toUri().toASCIIString()+"?mode=ro")){int rc=c.unwrap(SQLiteConnection.class).getDatabase().backup("main",target.toString(),null);if(rc!=0)throw new IOException("SQLite backup failed: "+rc);}
    }
    public static void validateDb(Path source)throws Exception{
        try(Connection c=DriverManager.getConnection("jdbc:sqlite:"+source.toUri().toASCIIString()+"?mode=ro&immutable=1");Statement s=c.createStatement()){
            s.execute("PRAGMA trusted_schema=OFF");try(ResultSet r=s.executeQuery("PRAGMA quick_check")){if(!r.next()||!"ok".equals(r.getString(1))||r.next())throw new IOException("SQLite integrity check failed");}
            try(ResultSet r=s.executeQuery("SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN ('t_quick_note','t_host','t_func_content')")){if(!r.next()||r.getInt(1)!=3)throw new IOException("Not a MooTool database");}
        }
    }
    static Path privateDirectory(Path root,String prefix)throws IOException{Files.createDirectories(root);Path directory=Files.createTempDirectory(root,prefix);try{Files.setPosixFilePermissions(directory,java.nio.file.attribute.PosixFilePermissions.fromString("rwx------"));}catch(UnsupportedOperationException ignored){}return directory;}
    static void restrict(Path path)throws IOException{try{Files.setPosixFilePermissions(path,java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"));}catch(UnsupportedOperationException ignored){}}
    static void replaceFile(Path from,Path target)throws IOException{Path temp=Files.createTempFile(target.getParent(),".restore-",".tmp");try{Files.copy(from,temp,StandardCopyOption.REPLACE_EXISTING);restrict(temp);Files.move(temp,target,StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);}finally{Files.deleteIfExists(temp);}}
    static String hash(Path path)throws Exception{MessageDigest digest=MessageDigest.getInstance("SHA-256");try(InputStream in=Files.newInputStream(path)){byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;)digest.update(b,0,n);}return HexFormat.of().formatHex(digest.digest());}
    static void deleteTree(Path path)throws IOException{if(!Files.exists(path,LinkOption.NOFOLLOW_LINKS))return;try(var stream=Files.walk(path)){for(Path child:stream.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(child);}}
}

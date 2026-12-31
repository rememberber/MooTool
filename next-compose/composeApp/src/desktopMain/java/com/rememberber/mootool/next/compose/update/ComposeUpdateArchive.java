package com.rememberber.mootool.next.compose.update;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.zip.*;

/** Canonical next-compose package extraction. Signed archive digest is checked by the caller, each exact file by this inner manifest. */
public final class ComposeUpdateArchive {
    private static final int MAX_FILES=10_000, MAX_INNER=2*1024*1024;
    private static final long MAX_EXPANDED=2L*1024*1024*1024;
    private ComposeUpdateArchive(){}
    record Entry(String path,long size,String sha,String mode){}
    static List<Entry> manifest(byte[] bytes,String version,String platform)throws IOException{
        if(bytes.length==0||bytes.length>MAX_INNER||!version.matches("[0-9]+[.][0-9]+[.][0-9]+(?:-SNAPSHOT)?")||!ComposeUpdateTrust.PLATFORMS.contains(platform))throw new IOException("Invalid package metadata");
        for(byte b:bytes)if((b&255)>127||((b&255)<32&&b!='\n'&&b!='\t'))throw new IOException("Noncanonical inner manifest");
        String[] lines=new String(bytes,StandardCharsets.US_ASCII).split("\n",-1);
        if(lines.length<7||lines.length>MAX_FILES+6||!lines[0].equals("product=next-compose")||!lines[1].equals("version="+version)||!lines[2].equals("platform="+platform)||!lines[3].equals("dataSchema="+ComposeUpdateTrust.COMPATIBLE_DATA_SCHEMA)||!lines[4].equals("databaseMigration="+ComposeUpdateTrust.COMPATIBLE_DATABASE_MIGRATION)||!lines[lines.length-1].isEmpty())throw new IOException("Wrong package identity");
        List<Entry> result=new ArrayList<>();Set<String> files=new HashSet<>();Map<String,String> directories=new HashMap<>();long total=0;
        String previous="";
        for(int i=5;i<lines.length-1;i++){
            String[] p=lines[i].split("\t",-1);
            if(p.length!=4||!safe(p[0])||p[0].compareTo(previous)<=0||!p[1].matches("0|[1-9][0-9]{0,9}")||!p[2].matches("[0-9a-f]{64}")||!Set.of("644","755").contains(p[3]))throw new IOException("Unsafe or noncanonical entry");
            String lower=p[0].toLowerCase(Locale.ROOT);
            if(!files.add(lower)||directories.containsKey(lower))throw new IOException("Duplicate path alias");
            String[] names=p[0].split("/");String ancestor="";
            for(int n=0;n<names.length-1;n++){
                ancestor+=(n==0?"":"/")+names[n];String fold=ancestor.toLowerCase(Locale.ROOT);
                String actual=directories.putIfAbsent(fold,ancestor);
                if(files.contains(fold)||(actual!=null&&!actual.equals(ancestor)))throw new IOException("Conflicting parent alias");
            }
            previous=p[0];long size=Long.parseLong(p[1]);
            if(size>ComposeUpdateTrust.MAX_ARCHIVE||size>MAX_EXPANDED-total)throw new IOException("Expanded archive limit");
            total+=size;result.add(new Entry(p[0],size,p[2],p[3]));
        }
        return List.copyOf(result);
    }
    private static boolean safe(String name){
        if(name.length()>512)return false;
        for(String part:name.split("/",-1)){
            if(!part.matches("[A-Za-z0-9_.,+@() {}=\\[\\]$!%#&~\\-]+")||part.equals(".")||part.equals("..")||part.endsWith(".")||part.endsWith(" "))return false;
            String stem=part.split("[.]",-1)[0].toUpperCase(Locale.ROOT);
            if(stem.matches("CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]"))return false;
        }return true;
    }
    /** Caller provides a fresh nonexistent destination under a private owned staging directory. Never overwrite. */
    public static void extract(Path archive,Path destination,String version,String platform)throws IOException,GeneralSecurityException{
        if(!Files.isRegularFile(archive,LinkOption.NOFOLLOW_LINKS)||Files.size(archive)>ComposeUpdateTrust.MAX_ARCHIVE||Files.exists(destination,LinkOption.NOFOLLOW_LINKS))throw new IOException("Unsafe package or destination");
        Path parent=destination.toAbsolutePath().normalize().getParent();
        if(parent==null||!Files.isDirectory(parent,LinkOption.NOFOLLOW_LINKS)||!parent.equals(parent.toRealPath()))throw new IOException("Unsafe staging parent");
        try(ZipFile zip=new ZipFile(archive.toFile(),StandardCharsets.UTF_8)){
            if(zip.size()>MAX_FILES+1||zip.size()<2)throw new IOException("ZIP entry count");
            var enumeration=zip.entries();ZipEntry metadata=enumeration.nextElement();
            if(!metadata.getName().equals("package.tsv")||metadata.isDirectory()||metadata.getSize()<1||metadata.getSize()>MAX_INNER)throw new IOException("Missing canonical package manifest");
            byte[] inner;try(var input=zip.getInputStream(metadata)){inner=input.readNBytes(MAX_INNER+1);}
            if(inner.length!=metadata.getSize())throw new IOException("Manifest size mismatch");
            var expected=manifest(inner,version,platform);
            if(zip.size()!=expected.size()+1)throw new IOException("ZIP file set mismatch");
            Files.createDirectory(destination);
            boolean success=false;
            try{
                for(Entry item:expected){
                    if(Thread.currentThread().isInterrupted())throw new InterruptedIOException("Extraction canceled");
                    if(!enumeration.hasMoreElements())throw new IOException("Missing entry");
                    var entry=enumeration.nextElement();
                    if(!entry.getName().equals("files/"+item.path())||entry.isDirectory()||entry.getSize()!=item.size())throw new IOException("ZIP entry mismatch");
                    Path target=destination.resolve(item.path()).normalize();
                    if(!target.startsWith(destination.normalize()))throw new IOException("Traversal");
                    Files.createDirectories(target.getParent());
                    var hash=MessageDigest.getInstance("SHA-256");long count=0;
                    try(var in=zip.getInputStream(entry);var out=Files.newOutputStream(target,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)){
                        byte[] buffer=new byte[64*1024];int n;
                        while((n=in.read(buffer))!=-1){
                            if(Thread.currentThread().isInterrupted())throw new InterruptedIOException("Extraction canceled");
                            count+=n;if(count>item.size())throw new IOException("Entry expansion exceeded expected size");
                            hash.update(buffer,0,n);out.write(buffer,0,n);
                        }
                    }
                    if(count!=item.size()||!HexFormat.of().formatHex(hash.digest()).equals(item.sha()))throw new IOException("Entry checksum mismatch");
                    if(Files.getFileStore(target).supportsFileAttributeView("posix"))Files.setPosixFilePermissions(target,PosixFilePermissions.fromString(item.mode().equals("755")?"rwxr-xr-x":"rw-r--r--"));
                }
                if(enumeration.hasMoreElements())throw new IOException("Unexpected extra entry");
                verifyIdentity(destination,version,platform);
                success=true;
            }finally{if(!success)deleteOwnedTree(destination);}
        }
    }

    public static Path launcher(Path root,String platform){return switch(platform){
        case "macos-arm64" -> root.resolve("Contents/MacOS/MooTool Next Compose");
        case "windows-x64" -> root.resolve("MooTool Next Compose.exe");
        case "linux-x64" -> root.resolve("bin/MooTool Next Compose");
        default -> throw new IllegalArgumentException("Unsupported platform");
    };}
    public static Path embeddedJava(Path root,String platform){return switch(platform){
        case "macos-arm64" -> root.resolve("Contents/runtime/Contents/Home/bin/java");
        case "windows-x64" -> root.resolve("runtime/bin/java.exe");
        case "linux-x64" -> root.resolve("lib/runtime/bin/java");
        default -> throw new IllegalArgumentException("Unsupported platform");
    };}
    public static Path appDirectory(Path root,String platform){return switch(platform){
        case "macos-arm64" -> root.resolve("Contents/app");
        case "windows-x64" -> root.resolve("app");
        case "linux-x64" -> root.resolve("lib/app");
        default -> throw new IllegalArgumentException("Unsupported platform");
    };}
    public static Path mainJar(Path root,String platform)throws IOException{
        Path directory=appDirectory(root,platform);
        Path cfg=directory.resolve("MooTool Next Compose.cfg");
        if(!Files.isRegularFile(cfg,LinkOption.NOFOLLOW_LINKS)||Files.size(cfg)>1024*1024)throw new IOException("Missing bounded launcher config");
        List<String> lines=Files.readAllLines(cfg,StandardCharsets.UTF_8);
        if(lines.stream().filter(l->l.startsWith("app.mainclass=")).count()!=1||
            !lines.contains("app.mainclass=com.rememberber.mootool.next.compose.MainKt")||
            lines.stream().anyMatch(l->l.startsWith("app.mainjar=")))throw new IOException("Wrong Compose launcher");
        // OpenJDK writes app-directory-relative paths using the target filesystem separator.
        // Resolve only the verified leaf, never an absolute/relative path from the launcher config.
        String prefix="app.classpath=$APPDIR";
        List<String> jars=new ArrayList<>();
        Set<String> seen=new HashSet<>();
        for(String line:lines){
            if(!line.startsWith("app.classpath="))continue;
            if(!line.startsWith(prefix)||line.length()<=prefix.length())throw new IOException("Noncanonical Compose classpath");
            char separator=line.charAt(prefix.length());
            if(separator!='/'&&!(platform.equals("windows-x64")&&separator=='\\'))throw new IOException("Noncanonical Compose classpath");
            String leaf=line.substring(prefix.length()+1);
            String folded=leaf.toLowerCase(Locale.ROOT);
            if(!leaf.matches("[A-Za-z0-9_.+@() {}=\\[\\]$!%#&~-]+[.]jar")||!seen.add(folded))
                throw new IOException("Noncanonical or duplicate Compose classpath");
            if(folded.startsWith("composeapp-desktop-")){
                if(!leaf.matches("composeApp-desktop-[0-9a-f]{24,64}[.]jar"))throw new IOException("Noncanonical Compose main JAR");
                jars.add(leaf);
            }
        }
        if(jars.size()!=1)throw new IOException("Ambiguous Compose main JAR");
        Path jar=directory.resolve(jars.getFirst());
        if(!Files.isRegularFile(jar,LinkOption.NOFOLLOW_LINKS))throw new IOException("Missing exact Compose JAR");
        return jar;
    }
    public static void verifyIdentity(Path root,String version,String platform)throws IOException{
        Path jar=mainJar(root,platform),launcher=launcher(root,platform),java=embeddedJava(root,platform);
        for(Path file:List.of(jar,launcher,java))
            if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))throw new IOException("Missing exact packaged component");
        if(!Files.isExecutable(launcher)||!Files.isExecutable(java))throw new IOException("Missing launcher permissions");
        try(ZipFile z=new ZipFile(jar.toFile())){
            var entry=z.getEntry("next-compose-product.properties");if(entry==null||entry.getSize()<1||entry.getSize()>4096)throw new IOException("No compiled identity");
            Properties p=new Properties();try(var input=z.getInputStream(entry)){p.load(new ByteArrayInputStream(input.readNBytes(4096)));}
            if(!"next-compose".equals(p.getProperty("productId"))||!"com.rememberber.mootool.next.compose".equals(p.getProperty("bundleId"))||!version.equals(p.getProperty("version"))||
               !Integer.toString(ComposeUpdateTrust.COMPATIBLE_DATA_SCHEMA).equals(p.getProperty("dataSchema"))||
               !Integer.toString(ComposeUpdateTrust.COMPATIBLE_DATABASE_MIGRATION).equals(p.getProperty("databaseMigration")))throw new IOException("Wrong compiled Compose product/version");
        }
        assertArch(launcher,platform);assertArch(java,platform);
        if(platform.startsWith("macos")){
            Path plist=root.resolve("Contents/Info.plist");
            if(!Files.isRegularFile(plist,LinkOption.NOFOLLOW_LINKS)||Files.size(plist)>128*1024||!Files.readString(plist).contains("com.rememberber.mootool.next.compose"))throw new IOException("Wrong macOS bundle");
            if(ComposeUpdateTrust.currentPlatform().equals(platform)){
                Process process=new ProcessBuilder("/usr/bin/codesign","--verify","--deep","--strict",root.toString()).redirectErrorStream(true).start();
                var diagnostic=new java.util.concurrent.FutureTask<byte[]>(()->{
                    try(var output=process.getInputStream()){
                        byte[] head=output.readNBytes(4096);output.transferTo(OutputStream.nullOutputStream());return head;
                    }
                });
                Thread.ofVirtual().start(diagnostic);
                try{
                    if(!process.waitFor(60,TimeUnit.SECONDS))throw new IOException("macOS code signature verification timed out");
                    if(process.exitValue()!=0){
                        String detail="";
                        try{detail=new String(diagnostic.get(3,TimeUnit.SECONDS),StandardCharsets.UTF_8).strip();}
                        catch(java.util.concurrent.ExecutionException|java.util.concurrent.TimeoutException ignored){}
                        throw new IOException("macOS code signature verification failed (exit "+process.exitValue()+")"+(detail.isEmpty()?"":": "+detail));
                    }
                }
                catch(InterruptedException e){Thread.currentThread().interrupt();throw new InterruptedIOException("Code signature verification canceled");}
                finally{if(process.isAlive())process.destroyForcibly();diagnostic.cancel(true);}
            }
        }
    }
    static void assertArch(Path file,String platform)throws IOException{
        if(!ComposeUpdateTrust.PLATFORMS.contains(platform))throw new IOException("Unsupported Compose update platform");
        try(RandomAccessFile in=new RandomAccessFile(file.toFile(),"r")){
            byte[] header=new byte[64];in.readFully(header);ByteBuffer little=ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN);
            if(platform.startsWith("macos")){
                if(little.getInt(0)!=0xfeedfacf||little.getInt(4)!=(0x0100000c))throw new IOException("Wrong Mach-O architecture");
            }else if(platform.equals("linux-x64")){
                if(header[0]!=0x7f||header[1]!='E'||header[2]!='L'||header[3]!='F'||header[4]!=2||header[5]!=1||little.getShort(18)!=62)throw new IOException("Wrong ELF architecture");
            }else if(platform.equals("windows-x64")){
                if(header[0]!='M'||header[1]!='Z')throw new IOException("Wrong PE format");
                long offset=Integer.toUnsignedLong(little.getInt(60));if(offset>in.length()-6)throw new IOException("Unsafe PE offset");
                in.seek(offset);byte[] pe=new byte[6];in.readFully(pe);ByteBuffer b=ByteBuffer.wrap(pe).order(ByteOrder.LITTLE_ENDIAN);
                if(b.getInt()!=0x4550||Short.toUnsignedInt(b.getShort())!=0x8664)throw new IOException("Wrong PE architecture");
            }
        }
    }
    private static void deleteOwnedTree(Path root)throws IOException{
        try(var paths=Files.walk(root)){for(Path p:paths.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(p);}
    }
}

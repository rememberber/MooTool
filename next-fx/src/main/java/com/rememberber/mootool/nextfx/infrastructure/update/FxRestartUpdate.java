package com.rememberber.mootool.nextfx.infrastructure.update;

import com.rememberber.mootool.nextfx.app.ProductIdentity;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.infrastructure.RecoveredProfileLauncher;
import com.rememberber.mootool.nextfx.domain.image.DirectoryIdentity;
import java.io.*;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/** A separate-runtime native restart helper. Never replaces a protected, foreign or ambiguously identified installation. */
public final class FxRestartUpdate {
    static final String PREFIX=".next-fx-update-", OWNER="next-fx-restart-v1\n";
    static final String PLAN="plan.properties", LOG="update.log", PREVIOUS="previous", NEXT="next";
    private FxRestartUpdate(){}

    public record Plan(Path stage,Path target,String parentKey,String rootKey,String oldVersion,String newVersion,String platform,
                       String nonce,long parentPid,Instant parentStart,String isolatedRoot,Path stateRoot) {
        Path archive(){return stage.resolve(FxUpdateTrust.name(newVersion,platform));}
        Path previous(){return stage.resolve(PREVIOUS).resolve(target.getFileName());}
        Path next(){return stage.resolve(NEXT).resolve(target.getFileName());}
        List<String> launchArgs(){
            return isolatedRoot.isBlank()?List.of():List.of("--data-root="+isolatedRoot);
        }
    }

    static DirectoryIdentity identity(Path path)throws IOException {
        var id=DirectoryIdentity.read(path);
        if(!path.toAbsolutePath().normalize().equals(id.real()))throw new IOException("Noncanonical directory");
        return id;
    }
    static String directoryKey(Path path)throws IOException {return identity(path).key().toString();}
    static Path rootForLauncher(Path binary,String platform)throws IOException{
        Path root=switch(platform){
            case "macos-arm64","macos-x64" -> binary.getParent().getParent().getParent();
            case "windows-x64" -> binary.getParent();
            case "linux-x64" -> binary.getParent().getParent();
            default -> throw new IOException("Unsupported platform");
        };
        if(root==null||!root.getFileName().toString().equals(platform.startsWith("macos")?"MooTool Next FX.app":"MooTool Next FX")||
            !FxUpdateArchive.launcher(root,platform).equals(binary))throw new IOException("Unrecognized installation layout");
        return identity(root).real();
    }
    private static String profileRoot(AppPaths paths,ProductIdentity product)throws IOException{
        if(paths.portable())throw new IOException("Portable in-app data requires manual update");
        if(same(paths,AppPaths.standard(product)))return "";
        Path root=paths.configRoot().getParent();
        if(root==null||!same(paths,AppPaths.isolated(product,root)))throw new IOException("Unsupported custom profile layout");
        return root.toRealPath().toString();
    }
    private static boolean same(AppPaths a,AppPaths b){return a.configRoot().equals(b.configRoot())&&a.dataRoot().equals(b.dataRoot())&&a.cacheRoot().equals(b.cacheRoot())&&a.stateRoot().equals(b.stateRoot());}
    static AppPaths planPaths(Plan p)throws IOException {
        var product=new ProductIdentity(ProductIdentity.Profile.RELEASE,p.oldVersion());
        AppPaths paths=p.isolatedRoot().isBlank()?AppPaths.standard(product):AppPaths.isolated(product,Path.of(p.isolatedRoot()));
        if(!paths.stateRoot().equals(p.stateRoot()))throw new IOException("Profile identity mismatch");
        disjoint(p.target(),paths);
        return paths;
    }
    private static void disjoint(Path root,AppPaths paths)throws IOException {
        for(Path part:List.of(paths.configRoot(),paths.dataRoot(),paths.cacheRoot(),paths.stateRoot())){
            Path normalized=part.toAbsolutePath().normalize();
            if(normalized.startsWith(root)||root.startsWith(normalized))throw new IOException("Profile intersects installation");
        }
    }
    private static Path javaHome(Path root,String platform){return FxUpdateArchive.embeddedJava(root,platform).getParent().getParent();}
    private static Path helperJava(Path stage,String platform){return stage.resolve("helper-runtime/bin").resolve(platform.equals("windows-x64")?"java.exe":"java");}
    public static boolean supported(ProductIdentity product,AppPaths paths){
        try{
            if(product.development()||!FxUpdateTrust.trustConfigured())return false;
            FxUpdateTrust.stableVersion(product.version());String platform=FxUpdateTrust.currentPlatform();
            Path current=RecoveredProfileLauncher.currentLauncher().orElseThrow();
            Path root=rootForLauncher(current,platform);disjoint(root,paths);profileRoot(paths,product);
            if(!Files.isWritable(root.getParent())||!Files.getOwner(root).equals(Files.getOwner(root.getParent())) && !Files.isWritable(root))return false;
            if(!Path.of(System.getProperty("java.home")).toRealPath().equals(javaHome(root,platform).toRealPath()))return false;
            return true;
        }catch(Exception e){return false;}
    }
    private static void restrict(Path stage)throws IOException {
        if(Files.getFileStore(stage).supportsFileAttributeView("posix")){
            Files.setPosixFilePermissions(stage,PosixFilePermissions.fromString("rwx------"));
        }else{
            var view=Files.getFileAttributeView(stage,AclFileAttributeView.class,LinkOption.NOFOLLOW_LINKS);
            if(view==null)throw new IOException("Private staging ACL unavailable");
            var owner=Files.getOwner(stage,LinkOption.NOFOLLOW_LINKS);
            var entry=AclEntry.newBuilder().setType(AclEntryType.ALLOW).setPrincipal(owner)
                .setPermissions(EnumSet.allOf(AclEntryPermission.class)).setFlags(AclEntryFlag.DIRECTORY_INHERIT,AclEntryFlag.FILE_INHERIT).build();
            view.setAcl(List.of(entry));
        }
    }
    static boolean ownedStage(Path stage)throws IOException{
        if(!stage.getFileName().toString().matches("[.]next-fx-update-[0-9a-f-]{36}")||!Files.isDirectory(stage,LinkOption.NOFOLLOW_LINKS)||!stage.equals(stage.toRealPath()))return false;
        Path owner=stage.resolve("owner");
        if(!Files.isRegularFile(owner,LinkOption.NOFOLLOW_LINKS)||Files.size(owner)!=OWNER.length())return false;
        return Files.readString(owner,StandardCharsets.US_ASCII).equals(OWNER);
    }

    public static Path prepareAndStart(ProductIdentity product,AppPaths paths,FxUpdateCache.Cached selected,BooleanSupplier canceled)throws Exception {
        if(!supported(product,paths))throw new IOException("Manual install required");
        String platform=FxUpdateTrust.currentPlatform(),old=product.version();
        Path root=rootForLauncher(RecoveredProfileLauncher.currentLauncher().orElseThrow(),platform);
        Path parent=root.getParent();String floor=FxUpdateFloor.read(paths.stateRoot(),old);
        FxUpdateArchive.verifyIdentity(root,old,platform);
        var checked=FxUpdateCache.verify(selected.archive(),old,floor,platform,FxUpdateTrust.pinnedKey());
        if(!checked.asset().equals(selected.asset()))throw new IOException("Update selection changed");
        String nonce=UUID.randomUUID().toString();Path stage=parent.resolve(PREFIX+nonce);
        Files.createDirectory(stage);
        Process helper=null;boolean proceed=false;
        try {
            restrict(stage);
            if(!Files.getOwner(root,LinkOption.NOFOLLOW_LINKS).equals(Files.getOwner(stage,LinkOption.NOFOLLOW_LINKS)))throw new IOException("Installation owner differs; manual update required");
            writeNew(stage.resolve("owner"),OWNER);
            root=identity(root).real();
            var plan=new Plan(stage,root,directoryKey(parent),directoryKey(root),old,checked.asset().version(),platform,nonce,ProcessHandle.current().pid(),
                ProcessHandle.current().info().startInstant().orElseThrow(),profileRoot(paths,product),paths.stateRoot());
            if(canceled.getAsBoolean())throw new InterruptedIOException("Canceled");
            Files.copy(checked.archive(),plan.archive(),LinkOption.NOFOLLOW_LINKS);
            FxUpdateTrust.validateFile(plan.archive(),checked.asset());
            Files.write(stage.resolve(FxUpdateTrust.MANIFEST),checked.release().body(),StandardOpenOption.CREATE_NEW);
            Files.write(stage.resolve(FxUpdateTrust.SIGNATURE),checked.release().signature(),StandardOpenOption.CREATE_NEW);
            copyTree(javaHome(root,platform),stage.resolve("helper-runtime"),canceled);
            Path app=FxUpdateArchive.appDirectory(root,platform);
            Files.copy(app.resolve("mootool-next-fx.jar"),stage.resolve("helper.jar"),LinkOption.NOFOLLOW_LINKS);
            Path lib=Files.createDirectory(stage.resolve("helper-lib"));
            // The existing audited JNA/Platform libraries provide true Windows directory identity.
            for(String artifact:List.of("jna-jpms-5.19.1.jar","jna-platform-jpms-5.19.1.jar")){
                Path file=app.resolve("lib").resolve(artifact);
                if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))throw new IOException("Missing helper dependency");
                Files.copy(file,lib.resolve(artifact),LinkOption.NOFOLLOW_LINKS);
            }
            save(plan);
            String cp=stage.resolve("helper.jar")+File.pathSeparator+lib.resolve("jna-jpms-5.19.1.jar")+File.pathSeparator+lib.resolve("jna-platform-jpms-5.19.1.jar");
            var command=List.of(helperJava(stage,platform).toString(),"-Djava.awt.headless=true","--enable-native-access=ALL-UNNAMED","-cp",cp,FxUpdateHelper.class.getName(),stage.toString());
            helper=cleanProcess(command,stage).redirectErrorStream(true).redirectOutput(stage.resolve(LOG).toFile()).start();
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(120);
            while(helper.isAlive()&&System.nanoTime()<deadline&&!canceled.getAsBoolean()){
                if(matches(stage,"helper-started",nonce)){
                    if(canceled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new InterruptedIOException("Canceled");
                    writeNew(stage.resolve("proceed"),nonce+"\n");proceed=true;return stage;
                }
                Thread.sleep(100);
            }
            throw new IOException("Update helper did not become ready; current application retained");
        }finally{
            if(!proceed){
                if(helper!=null&&helper.isAlive()){helper.destroy();if(!helper.waitFor(8,TimeUnit.SECONDS)){helper.destroyForcibly();helper.waitFor();}}
                if(helper==null||!helper.isAlive())try{deleteOwnedTree(stage);}catch(IOException ignored){}
            }
        }
    }
    static ProcessBuilder cleanProcess(List<String> command,Path directory){
        var builder=new ProcessBuilder(command).directory(directory.toFile());
        var env=builder.environment();
        env.keySet().removeIf(k->Set.of("JAVA_TOOL_OPTIONS","JDK_JAVA_OPTIONS","_JAVA_OPTIONS","CLASSPATH","DYLD_INSERT_LIBRARIES","DYLD_LIBRARY_PATH","LD_PRELOAD","LD_LIBRARY_PATH").contains(k.toUpperCase(Locale.ROOT)));
        return builder;
    }
    private static void copyTree(Path source,Path target,BooleanSupplier canceled)throws IOException{
        Files.walkFileTree(source,new SimpleFileVisitor<Path>(){
            @Override public FileVisitResult preVisitDirectory(Path p,BasicFileAttributes a)throws IOException{
                if(canceled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new InterruptedIOException("Canceled");
                if(!a.isDirectory()||a.isSymbolicLink())throw new IOException("Unsafe runtime directory");
                Files.createDirectory(target.resolve(source.relativize(p)));return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult visitFile(Path p,BasicFileAttributes a)throws IOException{
                if(canceled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new InterruptedIOException("Canceled");
                if(!a.isRegularFile()||a.isSymbolicLink())throw new IOException("Unsafe runtime file");
                Files.copy(p,target.resolve(source.relativize(p)),StandardCopyOption.COPY_ATTRIBUTES,LinkOption.NOFOLLOW_LINKS);
                return FileVisitResult.CONTINUE;
            }
        });
    }
    static void writeNew(Path file,String text)throws IOException{
        Path scratch=Files.createTempFile(file.getParent(),".receipt-",".tmp");
        try {
            try(var channel=FileChannel.open(scratch,StandardOpenOption.WRITE,StandardOpenOption.TRUNCATE_EXISTING,LinkOption.NOFOLLOW_LINKS)){
                var data=StandardCharsets.UTF_8.encode(text);while(data.hasRemaining())channel.write(data);channel.force(true);
            }
            // Hard-link publication is atomic and exclusive; no partly written or overwritten receipt.
            Files.createLink(file,scratch);
        }finally{Files.deleteIfExists(scratch);}
    }
    static boolean matches(Path stage,String receipt,String nonce)throws IOException {
        Path path=stage.resolve(receipt);
        return Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)&&Files.size(path)<=128&&Files.readString(path).equals(nonce+"\n");
    }
    private static void save(Plan p)throws IOException{
        Properties data=new Properties();
        data.setProperty("product","next-fx");data.setProperty("target",p.target().toString());data.setProperty("parentKey",p.parentKey());data.setProperty("rootKey",p.rootKey());
        data.setProperty("oldVersion",p.oldVersion());data.setProperty("newVersion",p.newVersion());data.setProperty("platform",p.platform());
        data.setProperty("nonce",p.nonce());data.setProperty("parentPid",Long.toString(p.parentPid()));data.setProperty("parentStart",p.parentStart().toString());
        data.setProperty("isolatedRoot",p.isolatedRoot());data.setProperty("stateRoot",p.stateRoot().toString());
        try(var out=Files.newOutputStream(p.stage().resolve(PLAN),StandardOpenOption.CREATE_NEW)){data.store(out,"next-fx restart plan");}
        try(var channel=FileChannel.open(p.stage().resolve(PLAN),StandardOpenOption.WRITE)){channel.force(true);}
    }
    static Plan read(Path stage)throws IOException {
        stage=stage.toAbsolutePath().normalize();
        if(!ownedStage(stage))throw new IOException("Unsafe stage identity");
        Path file=stage.resolve(PLAN);
        if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)||Files.size(file)>16384)throw new IOException("Invalid update plan");
        Properties p=new Properties();try(var input=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){p.load(input);}
        try{
            String nonce=p.getProperty("nonce"),old=FxUpdateTrust.stableVersion(p.getProperty("oldVersion")),next=FxUpdateTrust.stableVersion(p.getProperty("newVersion")),platform=p.getProperty("platform");
            Path target=Path.of(p.getProperty("target")).toAbsolutePath().normalize();
            if(!"next-fx".equals(p.getProperty("product"))||!stage.getFileName().toString().equals(PREFIX+UUID.fromString(nonce))||
                !stage.getParent().equals(target.getParent())||!target.getFileName().toString().equals(platform.startsWith("macos")?"MooTool Next FX.app":"MooTool Next FX")||
                !platform.equals(FxUpdateTrust.currentPlatform())||FxUpdateTrust.compare(next,old)<=0||
                !directoryKey(stage.getParent()).equals(p.getProperty("parentKey")))throw new IOException("Incompatible update plan");
            Plan plan=new Plan(stage,target,p.getProperty("parentKey"),p.getProperty("rootKey"),old,next,platform,nonce,Long.parseLong(p.getProperty("parentPid")),
                Instant.parse(p.getProperty("parentStart")),p.getProperty("isolatedRoot"),Path.of(p.getProperty("stateRoot")).toAbsolutePath().normalize());
            planPaths(plan);return plan;
        }catch(RuntimeException e){throw new IOException("Malformed update plan",e);}
    }
    static void deleteOwnedTree(Path root)throws IOException{
        try(var stream=Files.walk(root)){for(Path file:stream.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(file);}
    }
    static boolean liveParent(Plan plan){
        return ProcessHandle.of(plan.parentPid()).filter(ProcessHandle::isAlive).flatMap(p->p.info().startInstant()).map(plan.parentStart()::equals).orElse(false);
    }
    /** Only called after real AppServices and visible stage startup with the actual verified candidate. */
    public static void markReady(ProductIdentity product,AppPaths paths,String[] args)throws Exception {
        Optional<String> value=Arrays.stream(args).filter(a->a.startsWith("--fx-update-ready=")).findFirst();
        if(value.isEmpty())return;
        Plan plan=read(Path.of(value.get().substring("--fx-update-ready=".length())));
        if(product.development()||!product.version().equals(plan.newVersion())||!same(paths,planPaths(plan))||
            !matches(plan.stage(),"proceed",plan.nonce())||!matches(plan.stage(),"helper-started",plan.nonce())||
            !rootForLauncher(RecoveredProfileLauncher.currentLauncher().orElseThrow(),plan.platform()).equals(plan.target()))throw new IOException("Update startup identity mismatch");
        FxUpdateArchive.verifyIdentity(plan.target(),plan.newVersion(),plan.platform());
        String start=ProcessHandle.current().info().startInstant().orElseThrow().toString();
        writeNew(plan.stage().resolve("ready"),plan.nonce()+"\n"+ProcessHandle.current().pid()+"\n"+start+"\n");
    }
    public static boolean awaitCommit(String[] args)throws Exception {
        Optional<String> value=Arrays.stream(args).filter(a->a.startsWith("--fx-update-ready=")).findFirst();
        if(value.isEmpty())return true;
        Plan plan=read(Path.of(value.get().substring("--fx-update-ready=".length())));
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(75);
        while(System.nanoTime()<deadline){
            if(matches(plan.stage(),"success",plan.nonce()))return true;
            if(matches(plan.stage(),"rolled-back",plan.nonce()))return false;
            Thread.sleep(150);
        }
        return false;
    }
    /** Remove only seven-day-old successful, edition-owned staging trees; not failed recoverable backups. */
    public static void cleanupConfirmed(ProductIdentity product,AppPaths paths)throws IOException {
        if(!supported(product,paths))return;
        String platform=FxUpdateTrust.currentPlatform();Path root=rootForLauncher(RecoveredProfileLauncher.currentLauncher().orElseThrow(),platform);
        try(var dirs=Files.newDirectoryStream(root.getParent(),PREFIX+"*")){
            int count=0;
            for(Path stage:dirs){
                if(++count>128)return;
                if(!ownedStage(stage)||Files.getLastModifiedTime(stage,LinkOption.NOFOLLOW_LINKS).toInstant().isAfter(Instant.now().minus(Duration.ofDays(7))))continue;
                try{
                    Plan p=read(stage);
                    if(p.target().equals(root)&&FxUpdateTrust.compare(product.version(),p.newVersion())>=0&&matches(stage,"success",p.nonce())&&
                        !liveParent(p)&&same(paths,planPaths(p))&&Files.isDirectory(p.previous(),LinkOption.NOFOLLOW_LINKS)&&directoryKey(p.previous()).equals(p.rootKey())){
                        FxUpdateArchive.verifyIdentity(p.previous(),p.oldVersion(),platform);
                        deleteOwnedTree(stage);
                    }
                }catch(Exception ignored){/* retain unrecognized recovery evidence */}
            }
        }
    }
}

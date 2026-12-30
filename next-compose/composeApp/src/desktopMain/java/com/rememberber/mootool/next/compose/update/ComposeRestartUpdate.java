package com.rememberber.mootool.next.compose.update;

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
public final class ComposeRestartUpdate {
    static final String PREFIX=".next-compose-update-", OWNER="next-compose-restart-v1\n";
    static final String PLAN="plan.properties", LOG="update.log", PREVIOUS="previous", NEXT="next";
    private ComposeRestartUpdate(){}

    public record Plan(Path stage,Path target,String parentKey,String rootKey,String oldVersion,String newVersion,String platform,
                       String nonce,long parentPid,Instant parentStart,String isolatedRoot,Path configRoot,Path dataRoot,Path cacheRoot,Path logRoot,Path noteRoot,Path jsonRoot,Path stateRoot) {
        Path archive(){return stage.resolve(ComposeUpdateTrust.name(newVersion,platform));}
        Path previous(){return stage.resolve(PREVIOUS).resolve(target.getFileName());}
        Path next(){return stage.resolve(NEXT).resolve(target.getFileName());}
        List<String> launchArgs(){
            return isolatedRoot.isBlank()?List.of():List.of("--compose-profile-dir="+isolatedRoot);
        }
    }

    static RestartDirectoryIdentity identity(Path path)throws IOException {
        var id=RestartDirectoryIdentity.read(path);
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
        if(root==null||!root.getFileName().toString().equals(platform.startsWith("macos")?"MooTool Next Compose.app":"MooTool Next Compose")||
            !ComposeUpdateArchive.launcher(root,platform).equals(binary))throw new IOException("Unrecognized installation layout");
        return identity(root).real();
    }
    public record Profile(String isolatedRoot, Path configRoot, Path dataRoot, Path cacheRoot, Path logRoot, Path noteRoot, Path jsonRoot) {
        public Profile {
            Objects.requireNonNull(isolatedRoot);
            for(Path part:List.of(configRoot,dataRoot,cacheRoot,logRoot,noteRoot,jsonRoot))
                if(!part.isAbsolute()||!part.equals(part.normalize()))throw new IllegalArgumentException("Noncanonical profile");
        }
        Path stateRoot(){return configRoot.resolve("update-state");}
    }
    private static Path currentLauncher()throws IOException{
        Path binary=ProcessHandle.current().info().command().map(Path::of).orElseThrow(()->new IOException("Native launcher unavailable"));
        return binary.toRealPath();
    }
    public static void openRecovered(Path root)throws IOException {
        String platform=ComposeUpdateTrust.currentPlatform();
        Path launcher=currentLauncher();
        Path installation=rootForLauncher(launcher,platform);
        if(root.startsWith(installation)||installation.startsWith(root)||!root.equals(root.toRealPath()))
            throw new IOException("Recovery overlaps installation");
        List<String> command=platform.startsWith("macos")?
            List.of("/usr/bin/open","-n",installation.toString(),"--args","--compose-profile-dir="+root):
            List.of(launcher.toString(),"--compose-profile-dir="+root);
        Process process=new ProcessBuilder(command).redirectOutput(ProcessBuilder.Redirect.DISCARD)
            .redirectError(ProcessBuilder.Redirect.DISCARD).start();
        if(platform.startsWith("macos")) {
            try { if(!process.waitFor(10,java.util.concurrent.TimeUnit.SECONDS)||process.exitValue()!=0)
                throw new IOException("Could not launch the recovered profile"); }
            catch(InterruptedException e) { Thread.currentThread().interrupt(); throw new IOException("Launch interrupted",e); }
        }
    }
    static Profile planPaths(Plan p)throws IOException{
        Profile paths=new Profile(p.isolatedRoot(),p.configRoot(),p.dataRoot(),p.cacheRoot(),p.logRoot(),p.noteRoot(),p.jsonRoot());
        if(!paths.stateRoot().equals(p.stateRoot()))throw new IOException("Profile identity mismatch");
        disjoint(p.target(),paths);
        return paths;
    }
    private static void disjoint(Path root,Profile paths)throws IOException {
        if(!paths.isolatedRoot().isBlank()){
            Path override=Path.of(paths.isolatedRoot());
            if(!override.equals(paths.configRoot())||!override.equals(override.toRealPath()))throw new IOException("Noncanonical isolated profile");
        }
        for(Path part:List.of(paths.configRoot(),paths.dataRoot(),paths.cacheRoot(),paths.logRoot(),paths.noteRoot(),paths.jsonRoot())){
            if(!part.equals(part.toRealPath())||part.startsWith(root)||root.startsWith(part))throw new IOException("Profile intersects installation or is noncanonical");
        }
        if(!paths.stateRoot().equals(paths.stateRoot().toRealPath()))throw new IOException("Noncanonical state root");
    }
    private static Path javaHome(Path root,String platform){return ComposeUpdateArchive.embeddedJava(root,platform).getParent().getParent();}
    private static Path helperJava(Path stage,String platform){return stage.resolve("helper-runtime/bin").resolve(platform.equals("windows-x64")?"java.exe":"java");}
    public static boolean supported(String version,Profile paths){
        try{
            if(!ComposeUpdateTrust.trustConfigured())return false;
            ComposeUpdateTrust.stableVersion(version);String platform=ComposeUpdateTrust.currentPlatform();
            Path current=currentLauncher();
            Path root=rootForLauncher(current,platform);disjoint(root,paths);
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
        if(!stage.getFileName().toString().matches("[.]next-compose-update-[0-9a-f-]{36}")||!Files.isDirectory(stage,LinkOption.NOFOLLOW_LINKS)||!stage.equals(stage.toRealPath()))return false;
        Path owner=stage.resolve("owner");
        if(!Files.isRegularFile(owner,LinkOption.NOFOLLOW_LINKS)||Files.size(owner)!=OWNER.length())return false;
        return Files.readString(owner,StandardCharsets.US_ASCII).equals(OWNER);
    }

    public static Path prepareAndStart(String version,Profile paths,ComposeUpdateCache.Cached selected,BooleanSupplier canceled)throws Exception {
        if(!supported(version,paths))throw new IOException("Manual install required");
        String platform=ComposeUpdateTrust.currentPlatform(),old=version;
        Path root=rootForLauncher(currentLauncher(),platform);
        Path parent=root.getParent();String floor=ComposeUpdateFloor.read(paths.stateRoot(),old);
        ComposeUpdateArchive.verifyIdentity(root,old,platform);
        var checked=ComposeUpdateCache.verify(selected.archive(),old,floor,platform,ComposeUpdateTrust.pinnedKey());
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
                ProcessHandle.current().info().startInstant().orElseThrow(),paths.isolatedRoot(),paths.configRoot(),paths.dataRoot(),paths.cacheRoot(),paths.logRoot(),paths.noteRoot(),paths.jsonRoot(),paths.stateRoot());
            if(canceled.getAsBoolean())throw new InterruptedIOException("Canceled");
            Files.copy(checked.archive(),plan.archive(),LinkOption.NOFOLLOW_LINKS);
            ComposeUpdateTrust.validateFile(plan.archive(),checked.asset());
            Files.write(stage.resolve(ComposeUpdateTrust.MANIFEST),checked.release().body(),StandardOpenOption.CREATE_NEW);
            Files.write(stage.resolve(ComposeUpdateTrust.SIGNATURE),checked.release().signature(),StandardOpenOption.CREATE_NEW);
            copyTree(javaHome(root,platform),stage.resolve("helper-runtime"),canceled);
            Path app=ComposeUpdateArchive.appDirectory(root,platform);
            Files.copy(ComposeUpdateArchive.mainJar(root,platform),stage.resolve("helper.jar"),LinkOption.NOFOLLOW_LINKS);
            Path lib=Files.createDirectory(stage.resolve("helper-lib"));
            List<String> helperClasspath=new ArrayList<>(List.of(stage.resolve("helper.jar").toString()));
            // The existing audited JNA/Platform libraries provide true Windows directory identity.
            for(String name:List.of("jna","jna-platform")){
                try(var candidates=Files.newDirectoryStream(app,name+"-5.17.0-*.jar")){
                    var matches=new ArrayList<Path>();for(Path file:candidates)matches.add(file);
                    if(matches.size()!=1||!matches.getFirst().getFileName().toString().matches(name+"-5[.]17[.]0-[0-9a-f]{24,64}[.]jar")||!Files.isRegularFile(matches.getFirst(),LinkOption.NOFOLLOW_LINKS))throw new IOException("Missing exact helper dependency");
                    Path dependency=lib.resolve(matches.getFirst().getFileName());
                    Files.copy(matches.getFirst(),dependency,LinkOption.NOFOLLOW_LINKS);helperClasspath.add(dependency.toString());
                }
            }
            save(plan);
            String cp=String.join(File.pathSeparator,helperClasspath);
            var command=List.of(helperJava(stage,platform).toString(),"-Djava.awt.headless=true","--enable-native-access=ALL-UNNAMED","-cp",cp,ComposeUpdateHelper.class.getName(),stage.toString());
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
        env.keySet().removeIf(k->Set.of("JAVA_TOOL_OPTIONS","JDK_JAVA_OPTIONS","_JAVA_OPTIONS","CLASSPATH","DYLD_INSERT_LIBRARIES","DYLD_LIBRARY_PATH","LD_PRELOAD","LD_LIBRARY_PATH","MOOTOOL_COMPOSE_DATA_DIR").contains(k.toUpperCase(Locale.ROOT)));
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
        data.setProperty("product","next-compose");data.setProperty("target",p.target().toString());data.setProperty("parentKey",p.parentKey());data.setProperty("rootKey",p.rootKey());
        data.setProperty("oldVersion",p.oldVersion());data.setProperty("newVersion",p.newVersion());data.setProperty("platform",p.platform());
        data.setProperty("nonce",p.nonce());data.setProperty("parentPid",Long.toString(p.parentPid()));data.setProperty("parentStart",p.parentStart().toString());
        data.setProperty("isolatedRoot",p.isolatedRoot());data.setProperty("configRoot",p.configRoot().toString());data.setProperty("dataRoot",p.dataRoot().toString());data.setProperty("cacheRoot",p.cacheRoot().toString());data.setProperty("logRoot",p.logRoot().toString());data.setProperty("noteRoot",p.noteRoot().toString());data.setProperty("jsonRoot",p.jsonRoot().toString());data.setProperty("stateRoot",p.stateRoot().toString());
        try(var out=Files.newOutputStream(p.stage().resolve(PLAN),StandardOpenOption.CREATE_NEW)){data.store(out,"next-compose restart plan");}
        try(var channel=FileChannel.open(p.stage().resolve(PLAN),StandardOpenOption.WRITE)){channel.force(true);}
    }
    static Plan read(Path stage)throws IOException {
        stage=stage.toAbsolutePath().normalize();
        if(!ownedStage(stage))throw new IOException("Unsafe stage identity");
        Path file=stage.resolve(PLAN);
        if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)||Files.size(file)>16384)throw new IOException("Invalid update plan");
        Properties p=new Properties();try(var input=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){p.load(input);}
        try{
            String nonce=p.getProperty("nonce"),old=ComposeUpdateTrust.stableVersion(p.getProperty("oldVersion")),next=ComposeUpdateTrust.stableVersion(p.getProperty("newVersion")),platform=p.getProperty("platform");
            Path target=Path.of(p.getProperty("target")).toAbsolutePath().normalize();
            if(!"next-compose".equals(p.getProperty("product"))||!stage.getFileName().toString().equals(PREFIX+UUID.fromString(nonce))||
                !stage.getParent().equals(target.getParent())||!target.getFileName().toString().equals(platform.startsWith("macos")?"MooTool Next Compose.app":"MooTool Next Compose")||
                !platform.equals(ComposeUpdateTrust.currentPlatform())||ComposeUpdateTrust.compare(next,old)<=0||
                !directoryKey(stage.getParent()).equals(p.getProperty("parentKey")))throw new IOException("Incompatible update plan");
            Plan plan=new Plan(stage,target,p.getProperty("parentKey"),p.getProperty("rootKey"),old,next,platform,nonce,Long.parseLong(p.getProperty("parentPid")),
                Instant.parse(p.getProperty("parentStart")),p.getProperty("isolatedRoot"),Path.of(p.getProperty("configRoot")),Path.of(p.getProperty("dataRoot")),Path.of(p.getProperty("cacheRoot")),Path.of(p.getProperty("logRoot")),Path.of(p.getProperty("noteRoot")),Path.of(p.getProperty("jsonRoot")),Path.of(p.getProperty("stateRoot")).toAbsolutePath().normalize());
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
    public static void markReady(String version,Profile paths,String[] args)throws Exception {
        Optional<String> value=Arrays.stream(args).filter(a->a.startsWith("--compose-update-ready=")).findFirst();
        if(value.isEmpty())return;
        Plan plan=read(Path.of(value.get().substring("--compose-update-ready=".length())));
        if(!version.equals(plan.newVersion())||!paths.equals(planPaths(plan))||
            !matches(plan.stage(),"proceed",plan.nonce())||!matches(plan.stage(),"helper-started",plan.nonce())||
            !rootForLauncher(currentLauncher(),plan.platform()).equals(plan.target()))throw new IOException("Update startup identity mismatch");
        ComposeUpdateArchive.verifyIdentity(plan.target(),plan.newVersion(),plan.platform());
        String start=ProcessHandle.current().info().startInstant().orElseThrow().toString();
        writeNew(plan.stage().resolve("ready"),plan.nonce()+"\n"+ProcessHandle.current().pid()+"\n"+start+"\n");
    }
    public static boolean awaitCommit(String[] args)throws Exception {
        Optional<String> value=Arrays.stream(args).filter(a->a.startsWith("--compose-update-ready=")).findFirst();
        if(value.isEmpty())return true;
        Plan plan=read(Path.of(value.get().substring("--compose-update-ready=".length())));
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(75);
        while(System.nanoTime()<deadline){
            if(matches(plan.stage(),"success",plan.nonce()))return true;
            if(matches(plan.stage(),"rolled-back",plan.nonce()))return false;
            Thread.sleep(150);
        }
        return false;
    }
    /** Remove only seven-day-old successful, edition-owned staging trees; not failed recoverable backups. */
    public static void cleanupConfirmed(String version,Profile paths)throws IOException {
        if(!supported(version,paths))return;
        String platform=ComposeUpdateTrust.currentPlatform();Path root=rootForLauncher(currentLauncher(),platform);
        try(var dirs=Files.newDirectoryStream(root.getParent(),PREFIX+"*")){
            int count=0;
            for(Path stage:dirs){
                if(++count>128)return;
                if(!ownedStage(stage)||Files.getLastModifiedTime(stage,LinkOption.NOFOLLOW_LINKS).toInstant().isAfter(Instant.now().minus(Duration.ofDays(7))))continue;
                try{
                    Plan p=read(stage);
                    if(p.target().equals(root)&&ComposeUpdateTrust.compare(version,p.newVersion())>=0&&matches(stage,"success",p.nonce())&&
                        !liveParent(p)&&paths.equals(planPaths(p))&&Files.isDirectory(p.previous(),LinkOption.NOFOLLOW_LINKS)&&directoryKey(p.previous()).equals(p.rootKey())){
                        ComposeUpdateArchive.verifyIdentity(p.previous(),p.oldVersion(),platform);
                        deleteOwnedTree(stage);
                    }
                }catch(Exception ignored){/* retain unrecognized recovery evidence */}
            }
        }
    }
}

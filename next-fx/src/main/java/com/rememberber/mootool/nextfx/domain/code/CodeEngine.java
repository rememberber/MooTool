package com.rememberber.mootool.nextfx.domain.code;

import com.rememberber.mootool.nextfx.domain.process.BoundedProcess;
import com.rememberber.mootool.nextfx.domain.variables.EnvProfileEngine;
import java.io.IOException;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.util.*;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Runs deliberately supplied local source with an explicitly selected runtime. This is NOT a security sandbox. */
public final class CodeEngine {
 private CodeEngine(){}
 public enum Language { JAVA, GROOVY, PYTHON, NODE }
 public record Request(Language language,Path executable,String source,String stdin,int seconds,Map<String,String> environment,List<String> arguments,Path workingDirectory,boolean bundledGroovy){
  public Request(Language language,Path executable,String source,String stdin,int seconds,Map<String,String> environment){this(language,executable,source,stdin,seconds,environment,List.of(),null,false);}
 }
 public record Result(String output,int exitCode,boolean truncated,long millis){}
 public static final int MAX_SOURCE=256*1024,MAX_INPUT=256*1024,MAX_OUTPUT=512*1024;
 public static Path defaultJava(){
  Path p=Path.of(System.getProperty("java.home"),"bin",System.getProperty("os.name","").toLowerCase(Locale.ROOT).contains("win")?"java.exe":"java");
  return Files.isExecutable(p)&&ModuleLayer.boot().findModule("jdk.compiler").isPresent()?p:null;
 }
 public static Result run(Request request,Path scratch,BooleanSupplier cancelled)throws IOException{return run(request,scratch,cancelled,chunk->{});}
 public static Result run(Request request,Path scratch,BooleanSupplier cancelled,Consumer<byte[]> output)throws IOException{
  Objects.requireNonNull(request);var executable=request.executable();
  if(executable==null||!executable.isAbsolute()||!Files.isRegularFile(executable)||!Files.isExecutable(executable))throw new IllegalArgumentException("runtime");
  Path real=executable.toRealPath();
  String name=executable.getFileName().toString().toLowerCase(Locale.ROOT);
  if(name.endsWith(".bat")||name.endsWith(".cmd")||name.endsWith(".ps1"))throw new IllegalArgumentException("runtime");
  byte[] source=bytes(request.source(),MAX_SOURCE),stdin=bytes(request.stdin(),MAX_INPUT);
  if(source.length==0||request.seconds()<1||request.seconds()>30)throw new IllegalArgumentException("size");
  var env=EnvProfileEngine.validate(request.environment());
  List<String> arguments=arguments(request.arguments());Path cwd=request.workingDirectory();
  if(cwd!=null&&(!cwd.isAbsolute()||!Files.isDirectory(cwd,LinkOption.NOFOLLOW_LINKS)))throw new IllegalArgumentException("directory");
  if(cancelled.getAsBoolean())throw new IllegalArgumentException("cancelled");
  Files.createDirectories(scratch);if(!Files.isDirectory(scratch,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("scratch");
  Path directory=Files.getFileStore(scratch).supportsFileAttributeView("posix")?Files.createTempDirectory(scratch,"run-",PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))):Files.createTempDirectory(scratch,"run-");
  Path file=directory.resolve(switch(request.language()){case JAVA->"Main.java";case GROOVY->"main.groovy";case PYTHON->"main.py";case NODE->"main.js";});
  Path groovyArguments=directory.resolve("groovy-arguments.bin");
  try{
   EnvProfileEngine.createPrivate(file,source);
   List<String> argv=new ArrayList<>();argv.add(real.toString());
   switch(request.language()){
    case JAVA->{argv.add("-Xmx256m");argv.addAll(List.of("-Dfile.encoding=UTF-8","-Dstdout.encoding=UTF-8","-Dstderr.encoding=UTF-8"));}
    case PYTHON->{argv.add("-I");argv.add("-B");}
    case NODE->argv.add("--max-old-space-size=256");
    case GROOVY->{if(request.bundledGroovy()){argv.add("-Xmx256m");argv.addAll(List.of("-Dfile.encoding=UTF-8","-Dstdout.encoding=UTF-8","-Dstderr.encoding=UTF-8"));argv.add("-cp");argv.add(bundledGroovyClasspath());argv.add(BundledGroovyMain.class.getName());}}
   }
   if(request.language()==Language.GROOVY&&request.bundledGroovy()){
    // Windows native Java launchers can narrow non-ASCII command-line arguments before Java main.
    // Exact strings travel only through a private bounded binary envelope, not the native argv.
    EnvProfileEngine.createPrivate(groovyArguments,BundledGroovyMain.encode(file,arguments));
    argv.add(Base64.getUrlEncoder().withoutPadding().encodeToString(groovyArguments.toString().getBytes(StandardCharsets.UTF_8)));
   }else{argv.add(file.toString());argv.addAll(arguments);}
   var r=BoundedProcess.run(argv,cwd==null?directory:cwd,stdin,Duration.ofSeconds(request.seconds()),MAX_OUTPUT,cancelled,env,output);
   return new Result(new String(r.output(),StandardCharsets.UTF_8).replaceAll("[\\p{Cntrl}&&[^\\r\\n\\t]]",""),r.exitCode(),r.truncated(),r.elapsedMillis());
  }finally{
   // Only the exact source created by us; do not recursively delete arbitrary script-created files.
   Files.deleteIfExists(groovyArguments);
   Files.deleteIfExists(file);
   try{Files.deleteIfExists(directory);}catch(DirectoryNotEmptyException ignored){}
  }
 }
 public static boolean isBundledGroovy(Path selected){try{Path java=defaultJava();return java!=null&&selected!=null&&java.toRealPath().equals(selected.toRealPath());}catch(Exception e){return false;}}
 private static Path groovyJar(){try{Path p=Path.of(groovy.lang.GroovyObject.class.getProtectionDomain().getCodeSource().getLocation().toURI());if(!Files.isRegularFile(p))throw new IllegalArgumentException();return p;}catch(Exception e){throw new IllegalArgumentException("groovy-runtime");}}
 private static String bundledGroovyClasspath(){
  try{Path bridge=Path.of(BundledGroovyMain.class.getProtectionDomain().getCodeSource().getLocation().toURI());
   if(!Files.isRegularFile(bridge)&&!Files.isDirectory(bridge))throw new IllegalArgumentException();
   return bridge+File.pathSeparator+groovyJar();
  }catch(Exception e){throw new IllegalArgumentException("groovy-runtime");}
 }
 public static List<String> arguments(List<String> args){if(args==null||args.size()>64)throw new IllegalArgumentException("arguments");long sum=0;for(String arg:args){if(arg==null||arg.length()>8192||arg.indexOf(0)>=0||!StandardCharsets.UTF_8.newEncoder().canEncode(arg))throw new IllegalArgumentException("arguments");sum+=arg.getBytes(StandardCharsets.UTF_8).length;}if(sum>32768)throw new IllegalArgumentException("arguments");return List.copyOf(args);}
 public static String version(Language language,Path executable,boolean bundledGroovy,BooleanSupplier cancelled)throws IOException{
  if(executable==null||!executable.isAbsolute()||!Files.isExecutable(executable)||!Files.isRegularFile(executable))throw new IllegalArgumentException("runtime");String n=executable.getFileName().toString().toLowerCase(Locale.ROOT);if(n.endsWith(".bat")||n.endsWith(".cmd")||n.endsWith(".ps1"))throw new IllegalArgumentException("runtime");
  List<String> argv=new ArrayList<>();argv.add(executable.toRealPath().toString());if(language==Language.GROOVY&&bundledGroovy)argv.addAll(List.of("-Xmx128m","-Dfile.encoding=UTF-8","-Dstdout.encoding=UTF-8","-Dstderr.encoding=UTF-8","-cp",groovyJar().toString(),"groovy.ui.GroovyMain"));
  argv.add("--version");var r=BoundedProcess.run(argv,null,new byte[0],Duration.ofSeconds(5),16384,cancelled);if(r.exitCode()!=0)throw new IllegalArgumentException("runtime");return new String(r.output(),StandardCharsets.UTF_8).strip();
 }
 private static byte[] bytes(String text,int max){if(text==null||text.length()>max||!StandardCharsets.UTF_8.newEncoder().canEncode(text))throw new IllegalArgumentException("size");byte[] b=text.getBytes(StandardCharsets.UTF_8);if(b.length>max)throw new IllegalArgumentException("size");return b;}
}

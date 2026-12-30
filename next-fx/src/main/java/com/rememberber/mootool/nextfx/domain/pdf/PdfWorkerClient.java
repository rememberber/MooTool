package com.rememberber.mootool.nextfx.domain.pdf;
import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.commons.logging.LogFactory;
import org.apache.fontbox.ttf.TTFParser;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.RandomAccessRead;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
/** Copies inputs into private staging. Child parsing has a fixed heap/deadline, no credentials or original paths. */
public final class PdfWorkerClient {
 private PdfWorkerClient(){}
 public static PdfWorker.Result execute(List<Path> sources,PdfWorker.Request request,Path output,Path scratch,BooleanSupplier cancel)throws IOException{
  return execute(sources,request,output,scratch,cancel,Duration.ofSeconds(100));
 }
 static PdfWorker.Result execute(List<Path> sources,PdfWorker.Request request,Path output,Path scratch,BooleanSupplier cancel,Duration budget)throws IOException{
  if(sources==null||sources.isEmpty()||sources.size()>PdfPageEngine.MAX_BATCH||request==null||request.ranges().size()!=sources.size()||
      !output.isAbsolute()||Files.exists(output,LinkOption.NOFOLLOW_LINKS)||!output.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".pdf")||
      budget.isZero()||budget.isNegative()||budget.compareTo(Duration.ofSeconds(100))>0)throw new IllegalArgumentException("input");
  check(cancel);Files.createDirectories(scratch);if(!Files.isDirectory(scratch,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("scratch");
  Path stage=Files.getFileStore(scratch).supportsFileAttributeView("posix")?Files.createTempDirectory(scratch,"pdf-",PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))):Files.createTempDirectory(scratch,"pdf-");
  Process process=null;ExecutorService streams=Executors.newVirtualThreadPerTaskExecutor();
  try{
   long total=0;
   for(int i=0;i<sources.size();i++){total+=snapshot(sources.get(i),PdfWorker.input(stage,i),cancel,PdfPageEngine.MAX_BYTES-total);}
   byte[] input=PdfWorker.JSON.writeValueAsBytes(request);if(input.length>65536)throw new IllegalArgumentException("input");
   Files.write(stage.resolve("request.json"),input,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE);
   String exe=System.getProperty("os.name","").toLowerCase(Locale.ROOT).contains("win")?"java.exe":"java";
   Path java=Path.of(System.getProperty("java.home"),"bin",exe);if(!Files.isExecutable(java))throw new IllegalArgumentException("worker");
   String cp=classpath();
   String envelope=Base64.getUrlEncoder().withoutPadding().encodeToString(stage.toAbsolutePath().toString().getBytes(StandardCharsets.UTF_8));
   var builder=new ProcessBuilder(java.toString(),"-Xmx640m","-XX:ActiveProcessorCount=2","-Dfile.encoding=UTF-8","-Djava.awt.headless=true","-cp",cp,PdfWorker.class.getName(),envelope);
   builder.directory(stage.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD);
   for(String key:List.of("JAVA_TOOL_OPTIONS","_JAVA_OPTIONS","JDK_JAVA_OPTIONS","CLASSPATH"))builder.environment().remove(key);
   process=builder.start();process.getOutputStream().close();Process owned=process;
   Future<byte[]> reader=streams.submit(()->{try(var in=owned.getInputStream()){return in.readNBytes(16385);}});
   long deadline=System.nanoTime()+budget.toNanos();
   while(process.isAlive()){check(cancel);if(System.nanoTime()>deadline)throw new IllegalArgumentException("timeout");if(reader.isDone()&&reader.get().length>16384)throw new IllegalArgumentException("worker");process.waitFor(30,TimeUnit.MILLISECONDS);}
   check(cancel);if(process.exitValue()!=0)throw new IllegalArgumentException("worker");
   byte[] response=reader.get(Math.max(1,deadline-System.nanoTime()),TimeUnit.NANOSECONDS);if(response.length==0||response.length>16384)throw new IllegalArgumentException("worker");
   var result=PdfWorker.JSON.readValue(response,PdfWorker.Result.class);
   if(!result.ok())throw new IllegalArgumentException(result.reason());
   if(result.before()!=total||result.after()<1||result.after()>PdfPageEngine.MAX_BYTES||result.pages()<0||result.pages()>PdfPageEngine.MAX_PAGES||result.rounds()<0||result.rounds()>8)throw new IllegalArgumentException("worker");
   Path candidate=stage.resolve("result.pdf");
   if(result.output()){
    if(!Files.isRegularFile(candidate,LinkOption.NOFOLLOW_LINKS)||Files.size(candidate)!=result.after())throw new IllegalArgumentException("worker");
    try(var in=Files.newInputStream(candidate,LinkOption.NOFOLLOW_LINKS)){if(!Arrays.equals(in.readNBytes(5),"%PDF-".getBytes(StandardCharsets.US_ASCII)))throw new IllegalArgumentException("worker");}
    publish(candidate,output,result.after(),cancel);
   }else if(request.operation()!=PdfWorker.Operation.COMPRESS||Files.exists(candidate,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("worker");
   return result;
  }catch(InterruptedException e){Thread.currentThread().interrupt();throw new IllegalArgumentException("cancelled");}
  catch(TimeoutException e){throw new IllegalArgumentException("timeout");}
  catch(ExecutionException e){throw new IllegalArgumentException("worker",e.getCause());}
  finally{
   if(process!=null&&process.isAlive()){process.descendants().forEach(ProcessHandle::destroyForcibly);process.destroyForcibly();try{process.waitFor(2,TimeUnit.SECONDS);}catch(InterruptedException e){Thread.currentThread().interrupt();}}
   streams.shutdownNow();cleanup(stage);
  }
 }
 private static String classpath(){
  try{var paths=new LinkedHashSet<String>();for(Class<?> type:List.of(PdfWorker.class,Loader.class,RandomAccessRead.class,TTFParser.class,LogFactory.class,ObjectMapper.class,JsonFactory.class,JsonCreator.class)){
    paths.add(Path.of(type.getProtectionDomain().getCodeSource().getLocation().toURI()).toString());}
   return String.join(File.pathSeparator,paths);
  }catch(Exception e){throw new IllegalArgumentException("worker",e);}
 }
 private static long snapshot(Path source,Path dest,BooleanSupplier cancel,long max)throws IOException{
  var before=Files.readAttributes(source,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
  if(!before.isRegularFile()||before.size()<1||before.size()>max)throw new IllegalArgumentException("size");
  long count=copy(source,dest,max,cancel);
  var after=Files.readAttributes(source,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
  if(!after.isRegularFile()||count!=before.size()||after.size()!=before.size()||!after.lastModifiedTime().equals(before.lastModifiedTime())||!Objects.equals(after.fileKey(),before.fileKey()))throw new IllegalArgumentException("changed");
  return count;
 }
 private static long copy(Path source,Path dest,long max,BooleanSupplier cancel)throws IOException{
  long total=0;try(var in=Files.newInputStream(source,LinkOption.NOFOLLOW_LINKS);var out=Files.newOutputStream(dest,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE)){
   byte[] buf=new byte[65536];for(int n;(n=in.read(buf))>=0;){check(cancel);if(n>max-total)throw new IllegalArgumentException("size");total+=n;out.write(buf,0,n);}}
  return total;
 }
 private static void publish(Path source,Path dest,long expected,BooleanSupplier cancel)throws IOException{
  Path parent=dest.getParent();if(parent==null||!Files.isDirectory(parent,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("file");
  Path staging=Files.createTempDirectory(parent,".next-fx-pdf-");Path stage=staging.resolve("result.pdf");
  try{if(copy(source,stage,expected,cancel)!=expected||Files.mismatch(source,stage)!=-1)throw new IllegalArgumentException("verify");check(cancel);Files.createLink(dest,stage);}
  finally{Files.deleteIfExists(stage);Files.deleteIfExists(staging);}
 }
 private static void cleanup(Path stage)throws IOException{
  // Only this invocation's private root, never follow links.
  try(var files=Files.walk(stage)){for(Path p:files.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(p);}
 }
 private static void check(BooleanSupplier cancel){if(cancel.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");}
}

package com.rememberber.mootool.nextfx.domain.image;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
public final class ImageVectorClient {
 private ImageVectorClient(){}
 public static byte[] vectorize(byte[] bytes,ImageVectorizer.Options options,Path scratch,BooleanSupplier cancel)throws IOException{
  return vectorize(bytes,options,scratch,cancel,15000);
 }
 static byte[] vectorize(byte[] bytes,ImageVectorizer.Options options,Path scratch,BooleanSupplier cancel,long timeout)throws IOException{
  check(cancel);if(bytes.length==0||bytes.length>BoundedRaster.MAX_BYTES||timeout<1||timeout>15000)throw new IllegalArgumentException("vector");
  Files.createDirectories(scratch);if(!Files.isDirectory(scratch,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("scratch");
  Path stage=Files.getFileStore(scratch).supportsFileAttributeView("posix")?Files.createTempDirectory(scratch,"svg-",PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))):Files.createTempDirectory(scratch,"svg-");
  Process p=null;
  try{
   Files.write(stage.resolve("source.img"),bytes,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE);
   String exe=System.getProperty("os.name","").toLowerCase(Locale.ROOT).contains("win")?"java.exe":"java";
   Path binary=Path.of(System.getProperty("java.home"),"bin",exe);String cp;
   try{cp=Path.of(ImageVectorWorker.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toString();}catch(Exception e){throw new IllegalArgumentException("worker",e);}
   String envelope=Base64.getUrlEncoder().withoutPadding().encodeToString(stage.toAbsolutePath().toString().getBytes(StandardCharsets.UTF_8));
   var builder=new ProcessBuilder(binary.toString(),"-Xmx256m","-XX:ActiveProcessorCount=2","-Djava.awt.headless=true","-cp",cp,ImageVectorWorker.class.getName(),envelope,options.preset().name(),""+options.colors(),options.detail().name(),""+options.speckle());
   builder.directory(stage.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD).redirectOutput(ProcessBuilder.Redirect.DISCARD);
   for(String key:List.of("JAVA_TOOL_OPTIONS","_JAVA_OPTIONS","JDK_JAVA_OPTIONS","CLASSPATH"))builder.environment().remove(key);
   p=builder.start();p.getOutputStream().close();long until=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(timeout);
   while(p.isAlive()){check(cancel);if(System.nanoTime()>until)throw new IllegalArgumentException("timeout");p.waitFor(30,TimeUnit.MILLISECONDS);}
   check(cancel);if(p.exitValue()!=0)throw new IllegalArgumentException("vector");
   Path result=stage.resolve("output.svg");if(!Files.isRegularFile(result,LinkOption.NOFOLLOW_LINKS)||Files.size(result)>8*1024*1024)throw new IllegalArgumentException("vector");
   byte[] output;try(var in=Files.newInputStream(result,LinkOption.NOFOLLOW_LINKS)){output=in.readNBytes(8*1024*1024+1);}
   if(output.length>8*1024*1024||!ImageVectorizer.valid(StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(output)).toString()))throw new IllegalArgumentException("vector");
   return output;
  }catch(InterruptedException e){Thread.currentThread().interrupt();throw new IllegalArgumentException("cancelled");}
  finally{
   if(p!=null&&p.isAlive()){p.destroyForcibly();try{p.waitFor(2,TimeUnit.SECONDS);}catch(InterruptedException e){Thread.currentThread().interrupt();}}
   Files.deleteIfExists(stage.resolve("output.svg"));Files.deleteIfExists(stage.resolve("source.img"));Files.deleteIfExists(stage);
  }
 }
 private static void check(BooleanSupplier cancel){if(cancel.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");}
}

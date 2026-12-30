package com.rememberber.mootool.nextfx.domain.variables;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.security.MessageDigest;
import java.util.*;

/** Explicit app-managed child-process environment. Never mutates the JVM's process map or login files. */
public final class EnvProfileEngine {
 private EnvProfileEngine(){}
 public static final int MAX_BYTES=256*1024, MAX_ENTRIES=256;
 private static final ObjectMapper JSON=new ObjectMapper().enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION).enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
 public record Snapshot(Path path,Map<String,String> values,String hash,boolean exists,Object fileKey){}
 public record Change(String key,String kind){}
 public record Preview(Snapshot before,Map<String,String> after,List<Change> changes,String hash){}
 public record Applied(Snapshot current,Path backup){}
 public static Map<String,String> validate(Map<String,String> source){
  if(source==null||source.size()>MAX_ENTRIES)throw new IllegalArgumentException("size");
  TreeMap<String,String> values=new TreeMap<>();long total=0;
  Set<String> folded=new HashSet<>();boolean windows=System.getProperty("os.name","").toLowerCase(Locale.ROOT).contains("win");
  for(var e:source.entrySet()){
   String k=e.getKey(),v=e.getValue();
   if(k==null||!k.matches("[A-Za-z_][A-Za-z0-9_]{0,127}"))throw new IllegalArgumentException("name");
   if(windows&&!folded.add(k.toUpperCase(Locale.ROOT)))throw new IllegalArgumentException("duplicate");
   if(v==null||v.length()>8192||v.indexOf(0)>=0||v.indexOf('\n')>=0||v.indexOf('\r')>=0||!StandardCharsets.UTF_8.newEncoder().canEncode(v))throw new IllegalArgumentException("value");
   total+=k.length()+v.getBytes(StandardCharsets.UTF_8).length;if(total>MAX_BYTES)throw new IllegalArgumentException("size");values.put(k,v);
  }
  return Collections.unmodifiableMap(values);
 }
 private static byte[] encodeJson(Map<String,String> values){try{byte[] b=JSON.writerWithDefaultPrettyPrinter().writeValueAsBytes(validate(values));if(b.length>MAX_BYTES)throw new IllegalArgumentException("size");return b;}catch(IOException e){throw new IllegalArgumentException("file",e);}}
 private static Map<String,String> decodeJson(byte[] b){
  if(b.length>MAX_BYTES)throw new IllegalArgumentException("size");
  try{var tree=JSON.readTree(b);if(tree==null||!tree.isObject())throw new IllegalArgumentException("file");Map<String,String> values=new HashMap<>();tree.fields().forEachRemaining(e->{if(!e.getValue().isTextual())throw new IllegalArgumentException("value");values.put(e.getKey(),e.getValue().textValue());});return validate(values);}
  catch(IOException e){throw new IllegalArgumentException("file",e);}
 }
 private static boolean shell(Path path){return path.getFileName().toString().endsWith(".sh");}
 private static final String MANAGED_HEADER="# MooTool FX managed POSIX shell profile v1; source explicitly in a trusted shell.\n";
 private static String literal(String value){return "'"+value.replace("'","'\"'\"'")+"'";}
 private static byte[] encode(Path path,Map<String,String> values){
  if(!shell(path))return encodeJson(values);
  StringBuilder text=new StringBuilder(MANAGED_HEADER);validate(values).forEach((k,v)->text.append("export ").append(k).append("=").append(literal(v)).append("\n"));
  byte[] b=text.toString().getBytes(StandardCharsets.UTF_8);if(b.length>MAX_BYTES)throw new IllegalArgumentException("size");return b;
 }
 private static Map<String,String> decode(Path path,byte[] bytes){
  if(!shell(path))return decodeJson(bytes);
  String text;try{text=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();}catch(Exception e){throw new IllegalArgumentException("file");}
  if(!text.startsWith(MANAGED_HEADER)||!text.endsWith("\n"))throw new IllegalArgumentException("unmanaged");
  Map<String,String> values=new TreeMap<>();
  String body=text.substring(MANAGED_HEADER.length());
  if(!body.isEmpty())for(String line:body.substring(0,body.length()-1).split("\n",-1)){
   if(!line.startsWith("export "))throw new IllegalArgumentException("unmanaged");
   int equals=line.indexOf('=',7);if(equals<8||line.length()<equals+3||line.charAt(equals+1)!='\''||!line.endsWith("'"))throw new IllegalArgumentException("unmanaged");
   String key=line.substring(7,equals),value=line.substring(equals+2,line.length()-1).replace("'\"'\"'","'");
   if(values.putIfAbsent(key,value)!=null)throw new IllegalArgumentException("duplicate");
  }
  var checked=validate(values);if(!Arrays.equals(bytes,encode(path,checked)))throw new IllegalArgumentException("unmanaged");return checked;
 }
 private static String sha(byte[] b){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));}catch(Exception e){throw new IllegalStateException(e);}}
 public static Snapshot read(Path file)throws IOException{
  Path path=file.toAbsolutePath().normalize();
  if(!Files.exists(path,LinkOption.NOFOLLOW_LINKS))return new Snapshot(path,Map.of(),"absent",false,null);
  var before=Files.readAttributes(path,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);if(!before.isRegularFile()||before.size()>MAX_BYTES)throw new IllegalArgumentException("file");
  byte[] b;try(var in=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)){b=in.readNBytes(MAX_BYTES+1);}
  var after=Files.readAttributes(path,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);if(b.length>MAX_BYTES||before.size()!=b.length||!before.lastModifiedTime().equals(after.lastModifiedTime())||before.size()!=after.size()||!Objects.equals(before.fileKey(),after.fileKey()))throw new IllegalArgumentException("changed");
  return new Snapshot(path,decode(path,b),sha(b),true,before.fileKey());
 }
 public static Preview preview(Snapshot before,Map<String,String> proposed){
  Map<String,String> after=validate(proposed);List<Change> changes=new ArrayList<>();Set<String> keys=new TreeSet<>(before.values().keySet());keys.addAll(after.keySet());
  for(String k:keys){if(!Objects.equals(before.values().get(k),after.get(k)))changes.add(new Change(k,!before.values().containsKey(k)?"add":!after.containsKey(k)?"delete":"edit"));}
  return new Preview(before,after,List.copyOf(changes),sha(encode(before.path(),after)));
 }
 private static boolean same(Snapshot a,Snapshot b){return a.path().equals(b.path())&&a.exists()==b.exists()&&a.hash().equals(b.hash())&&Objects.equals(a.fileKey(),b.fileKey());}
 public static Applied apply(Preview preview,Path backupRoot)throws IOException{
  var checked=preview(preview.before(),preview.after());if(!preview.hash().equals(checked.hash()))throw new IllegalArgumentException("changed");
  if(checked.changes().isEmpty())throw new IllegalArgumentException("unchanged");
  var path=checked.before().path();var current=read(path);if(!same(current,checked.before()))throw new IllegalArgumentException("changed");
  Files.createDirectories(path.getParent());if(!Files.isDirectory(path.getParent(),LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("file");
  Path backup=null;if(current.exists()){
   Files.createDirectories(backupRoot);if(!Files.isDirectory(backupRoot,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("backup");
   backup=backupRoot.resolve("variables-"+UUID.randomUUID()+(shell(path)?".sh":".json"));
   byte[] original;try(var stream=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)){original=stream.readNBytes(MAX_BYTES+1);}
   if(original.length>MAX_BYTES||!sha(original).equals(current.hash()))throw new IllegalArgumentException("changed");
   createPrivate(backup,original);if(!read(backup).hash().equals(current.hash()))throw new IllegalArgumentException("backup");
  }
  Path tmp=path.resolveSibling(".variables-"+UUID.randomUUID()+".tmp");
  try{
   createPrivate(tmp,encode(path,checked.after()));
   if(!same(read(path),current))throw new IllegalArgumentException("changed");
   if(current.exists())Files.move(tmp,path,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
   else{Files.createLink(path,tmp);Files.delete(tmp);}
   var result=read(path);if(!result.hash().equals(checked.hash()))throw new IllegalArgumentException("verify");return new Applied(result,backup);
  }finally{Files.deleteIfExists(tmp);}
 }
 public static Preview restore(Snapshot current,Path backup)throws IOException{if(shell(current.path())!=shell(backup))throw new IllegalArgumentException("backup");return preview(current,read(backup).values());}
 public static String exportShell(Map<String,String> values,boolean includeValues){
  // POSIX shell literal quoting, never evaluate user text or create an auto-sourced file.
  StringBuilder out=new StringBuilder("# Explicitly source this file in a chosen shell; it does not modify the parent environment.\n");
  validate(values).forEach((k,v)->out.append("export ").append(k).append("='").append((includeValues?v:"[redacted]").replace("'","'\\\"'\\\"'")).append("'\n"));return out.toString();
 }
 public static void createPrivate(Path path,byte[] bytes)throws IOException{
  if(Files.getFileStore(path.getParent()).supportsFileAttributeView("posix"))Files.createFile(path,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));else Files.createFile(path);
  try(var channel=FileChannel.open(path,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)){var b=ByteBuffer.wrap(bytes);while(b.hasRemaining())channel.write(b);channel.force(true);}
 }
 public static ProcessBuilder child(List<String> argv,Map<String,String> values){if(argv==null||argv.isEmpty()||!Path.of(argv.getFirst()).isAbsolute())throw new IllegalArgumentException("command");var b=new ProcessBuilder(List.copyOf(argv));b.environment().putAll(validate(values));return b;}
}

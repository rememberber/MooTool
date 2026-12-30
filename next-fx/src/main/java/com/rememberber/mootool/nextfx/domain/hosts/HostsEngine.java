package com.rememberber.mootool.nextfx.domain.hosts;

import com.rememberber.mootool.nextfx.domain.network.NetworkEngine;
import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.*;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;

/** File-based preview/backup/commit; no automatic elevation or shell commands. */
public final class HostsEngine {
 private HostsEngine(){}
 public static final int MAX_BYTES=1_048_576, MAX_LINES=20_000;
 public record Snapshot(Path path,String text,String sha256,long size,FileTime modified,Object fileKey){}
 public record Preview(Snapshot baseline,String proposed,String beforeSha,String afterSha,int oldRows,int newRows){}
 public record Applied(Path backup,String sha256){}
 public static Path systemPath(){
  String os=System.getProperty("os.name","").toLowerCase(Locale.ROOT);
  if(os.contains("win")){String root=System.getenv("SystemRoot");if(root==null||!Path.of(root).isAbsolute())throw new IllegalArgumentException("unsupported");return Path.of(root,"System32","drivers","etc","hosts");}
  if(os.contains("mac"))return Path.of("/private/etc/hosts");
  if(os.contains("linux"))return Path.of("/etc/hosts");
  throw new IllegalArgumentException("unsupported");
 }
 private static BasicFileAttributes attrs(Path p)throws IOException{
  var a=Files.readAttributes(p,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
  if(!a.isRegularFile()||a.size()>MAX_BYTES)throw new IllegalArgumentException("file");return a;
 }
 private static String sha(byte[] bytes){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}catch(Exception e){throw new IllegalStateException(e);}}
 private static byte[] encode(String text){
  if(text==null||text.length()>MAX_BYTES||text.indexOf(0)>=0)throw new IllegalArgumentException("encoding");
  try{var b=StandardCharsets.UTF_8.newEncoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).encode(java.nio.CharBuffer.wrap(text));if(b.remaining()>MAX_BYTES)throw new IllegalArgumentException("size");byte[] bytes=new byte[b.remaining()];b.get(bytes);return bytes;}
  catch(CharacterCodingException e){throw new IllegalArgumentException("encoding",e);}
 }
 private static String decode(byte[] bytes){
  try{String text=StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();if(text.indexOf(0)>=0)throw new IllegalArgumentException("encoding");return text;}
  catch(CharacterCodingException e){throw new IllegalArgumentException("encoding",e);}
 }
 public static Snapshot read(Path file)throws IOException{
  Path p=file.toAbsolutePath().normalize();var before=attrs(p);
  byte[] bytes;try(var in=Files.newInputStream(p,LinkOption.NOFOLLOW_LINKS)){bytes=in.readNBytes(MAX_BYTES+1);}
  var after=attrs(p);if(bytes.length>MAX_BYTES||before.size()!=bytes.length||before.size()!=after.size()||!before.lastModifiedTime().equals(after.lastModifiedTime())||!Objects.equals(before.fileKey(),after.fileKey()))throw new IllegalArgumentException("changed");
  return new Snapshot(p,decode(bytes),sha(bytes),before.size(),before.lastModifiedTime(),before.fileKey());
 }
 public static int validate(String content){
  encode(content);if(content.replace("\r\n","").contains("\r"))throw new IllegalArgumentException("encoding");
  String[] lines=content.split("\\r?\\n",-1);if(lines.length>MAX_LINES)throw new IllegalArgumentException("size");
  Map<String,String> seen=new HashMap<>();int count=0;
  for(int i=0;i<lines.length;i++){
   String line=lines[i].split("#",2)[0].strip();if(line.isEmpty())continue;
   String[] fields=line.split("[ \\t]+");if(fields.length<2||fields.length>128)throw new IllegalArgumentException("line "+(i+1));
   String ip=fields[0];String normalized;String family;
   try{
    if(ip.contains(":")){if(!ip.matches("[0-9a-fA-F:.]+"))throw new IllegalArgumentException();InetAddress addr=InetAddress.getByName(ip);if(!(addr instanceof Inet6Address))throw new IllegalArgumentException();normalized=addr.getHostAddress();family="6";}
    else{normalized=NetworkEngine.longToIpv4(Long.toString(NetworkEngine.ipv4ToLong(ip)));family="4";}
   }catch(Exception e){throw new IllegalArgumentException("line "+(i+1));}
   for(int j=1;j<fields.length;j++){
    String host=fields[j].toLowerCase(Locale.ROOT);
    if(host.length()>253||!host.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\\.?"))throw new IllegalArgumentException("line "+(i+1));
    host=host.endsWith(".")?host.substring(0,host.length()-1):host;String key=family+":"+host;
    String old=seen.putIfAbsent(key,normalized);if(old!=null&&!old.equals(normalized))throw new IllegalArgumentException("conflict "+(i+1));
   }
   count++;
  }
  return count;
 }
 public static Preview preview(Snapshot baseline,String proposed){
  Objects.requireNonNull(baseline);if(!sha(encode(baseline.text())).equals(baseline.sha256()))throw new IllegalArgumentException("changed");
  // Refuse unsupported original formats so the verified backup remains restorable.
  int oldRows=validate(baseline.text());
  int rows=validate(proposed);return new Preview(baseline,proposed,baseline.sha256(),sha(encode(proposed)),oldRows,rows);
 }
 private static boolean same(Snapshot a,Snapshot b){return a.path().equals(b.path())&&a.sha256().equals(b.sha256())&&a.size()==b.size()&&a.modified().equals(b.modified())&&Objects.equals(a.fileKey(),b.fileKey());}
 /** Caller must display and confirm the exact Preview. A denied write never changes the system file. */
 public static Applied apply(Preview preview,Path backupDirectory)throws IOException{
  var checked=preview(preview.baseline(),preview.proposed());if(!checked.afterSha().equals(preview.afterSha())||!checked.beforeSha().equals(preview.beforeSha()))throw new IllegalArgumentException("changed");
  var initial=read(preview.baseline().path());if(!same(initial,preview.baseline()))throw new IllegalArgumentException("changed");
  if(initial.sha256().equals(checked.afterSha()))throw new IllegalArgumentException("unchanged");
  Path path=initial.path(),parent=path.getParent(),temp=null;
  if(!Files.isWritable(path)||!Files.isWritable(parent))throw new AccessDeniedException(path.toString());
  Files.createDirectories(backupDirectory);if(!Files.isDirectory(backupDirectory,LinkOption.NOFOLLOW_LINKS)||Files.isSymbolicLink(backupDirectory))throw new IllegalArgumentException("backup");
  Path backup=backupDirectory.resolve("hosts-"+Instant.now().toEpochMilli()+"-"+UUID.randomUUID()+".bak");
  byte[] original=encode(initial.text()),next=encode(checked.proposed());
  writePrivate(backup,original);
  if(!sha(Files.readAllBytes(backup)).equals(initial.sha256()))throw new IllegalArgumentException("backup");
  try{
   temp=Files.createTempFile(parent,".mootool-hosts-", ".tmp");
   // Preserve effective permissions/owner/ACL for the destination; fail rather than weakening them.
   var posix=Files.getFileAttributeView(path,PosixFileAttributeView.class,LinkOption.NOFOLLOW_LINKS);
   if(posix!=null){var a=posix.readAttributes();var v=Files.getFileAttributeView(temp,PosixFileAttributeView.class,LinkOption.NOFOLLOW_LINKS);v.setOwner(a.owner());v.setGroup(a.group());v.setPermissions(a.permissions());}
   else{var acl=Files.getFileAttributeView(path,AclFileAttributeView.class,LinkOption.NOFOLLOW_LINKS);var ta=Files.getFileAttributeView(temp,AclFileAttributeView.class,LinkOption.NOFOLLOW_LINKS);if(acl==null||ta==null)throw new IllegalArgumentException("permissions");ta.setOwner(acl.getOwner());ta.setAcl(acl.getAcl());}
   try(var channel=FileChannel.open(temp,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)){ByteBuffer b=ByteBuffer.wrap(next);while(b.hasRemaining())channel.write(b);channel.force(true);}
   if(!same(read(path),initial))throw new IllegalArgumentException("changed");
   // Atomic replacement only; no non-atomic/truncating fallback.
   Files.move(temp,path,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
   temp=null;
   if(!read(path).sha256().equals(checked.afterSha()))throw new IllegalArgumentException("verify");
   return new Applied(backup,checked.afterSha());
  }finally{if(temp!=null)Files.deleteIfExists(temp);}
 }
 /** A backup is a new proposed input; requires a fresh current snapshot and preview before applying. */
 public static Preview restore(Snapshot current,Path backup)throws IOException{return preview(current,read(backup).text());}
 public static void writePrivate(Path path,byte[] bytes)throws IOException{
  try{if(Files.getFileStore(path.getParent()).supportsFileAttributeView("posix"))Files.createFile(path,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));else Files.createFile(path);
  }catch(IOException e){throw e;}
  try(var ch=FileChannel.open(path,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)){ByteBuffer b=ByteBuffer.wrap(bytes);while(b.hasRemaining())ch.write(b);ch.force(true);}
 }
}

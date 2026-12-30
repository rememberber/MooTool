package com.rememberber.mootool.nextfx.domain.code;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

/** Private subprocess entrypoint: preserve literal Unicode arguments across native launchers.
 * The source is trusted user code, not a sandbox. The parent owns all temporary files.
 */
public final class BundledGroovyMain {
 private static final int MAX_ENVELOPE=128*1024;
 private BundledGroovyMain(){}
 static byte[] encode(Path source,List<String> arguments)throws IOException{
  if(!source.isAbsolute())throw new IllegalArgumentException("source");
  var exact=CodeEngine.arguments(arguments);
  ByteArrayOutputStream bytes=new ByteArrayOutputStream();
  try(DataOutputStream out=new DataOutputStream(bytes)){
   out.writeUTF(source.toString());out.writeInt(exact.size());
   for(String value:exact)out.writeUTF(value);
  }
  if(bytes.size()>MAX_ENVELOPE)throw new IllegalArgumentException("arguments");
  return bytes.toByteArray();
 }
 static String[] decode(byte[] bytes)throws IOException{
  if(bytes.length>MAX_ENVELOPE)throw new IllegalArgumentException("arguments");
  try(DataInputStream in=new DataInputStream(new ByteArrayInputStream(bytes))){
   String source=in.readUTF();
   if(!Path.of(source).isAbsolute())throw new IllegalArgumentException("source");
   int count=in.readInt();
   if(count<0||count>64)throw new IllegalArgumentException("arguments");
   List<String> args=new ArrayList<>();
   for(int i=0;i<count;i++)args.add(in.readUTF());
   if(in.read()!=-1)throw new IllegalArgumentException("arguments");
   List<String> full=new ArrayList<>();full.add(source);full.addAll(CodeEngine.arguments(args));
   return full.toArray(String[]::new);
  }
 }
 public static void main(String[] args)throws Exception{
  if(args.length!=1||args[0].length()>MAX_ENVELOPE)throw new IllegalArgumentException("arguments");
  Path envelope=Path.of(new String(Base64.getUrlDecoder().decode(args[0]),StandardCharsets.UTF_8));
  if(!envelope.isAbsolute()||!Files.isRegularFile(envelope,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("arguments");
  byte[] bytes;
  try(InputStream in=Files.newInputStream(envelope,LinkOption.NOFOLLOW_LINKS)){bytes=in.readNBytes(MAX_ENVELOPE+1);}
  // Do not rely on the native console code page, including Groovy's print helpers.
  System.setOut(new PrintStream(new FileOutputStream(FileDescriptor.out),true,StandardCharsets.UTF_8));
  System.setErr(new PrintStream(new FileOutputStream(FileDescriptor.err),true,StandardCharsets.UTF_8));
  groovy.ui.GroovyMain.main(decode(bytes));
 }
}

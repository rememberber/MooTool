package com.rememberber.mootool.nextfx.domain.protobuf;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.protobuf.*;
import com.google.protobuf.util.JsonFormat;
import com.rememberber.mootool.nextfx.domain.process.BoundedProcess;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.*;
import java.util.function.BooleanSupplier;

/** Local, dynamic schema compiler. Only a single supplied definition is accepted; no imports or plugins. */
public final class ProtoEngine {
 private ProtoEngine(){}
 public enum Format { HEX, BASE64 }
 public static final class CompileError extends IllegalArgumentException {private final String diagnostic;CompileError(String message){super("compile");diagnostic=message;}public String diagnostic(){return diagnostic;}}
 public static final String SAMPLE_SCHEMA="syntax = \"proto3\";\npackage demo;\nmessage Person { string name = 1; int64 age = 2; }";
 public static final String SAMPLE_JSON="{\n  \"name\": \"MooTool\",\n  \"age\": \"25\"\n}";
 public static final int MAX_SCHEMA=1_048_576, MAX_BINARY=2_097_152, MAX_TEXT=4_194_304;
 private static final int MAX_DESCRIPTOR=8_388_608, MAX_FIELDS=20_000;
 private static final HexFormat HEX=HexFormat.of();
 private static final ObjectMapper JSON=new ObjectMapper().enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION).enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
 private static final Map<String,String> HELPER_HASH=Map.of(
 "osx-aarch_64","bdc43e54153911f625a50baf7d4f6bc05008712964141baedd5a61122f93a016",
 "osx-x86_64","461e34e09b392b7f5ce6696b1b5387112ac56ccc44088c599dc430905fa35e47",
 "linux-x86_64","5ae94ad986e83f0b52bd8139e036cbf94ddbba3ad348be8e4baf44447d7e19a4",
 "windows-x86_64","daea6bfd3d3304665835c694ceeab304e4e0c3ee52d653428fdcde3b6e4d19e1");
 static String classifier(){
  String os=System.getProperty("os.name","").toLowerCase(Locale.ROOT),arch=System.getProperty("os.arch","").toLowerCase(Locale.ROOT);
  boolean arm=arch.equals("aarch64")||arch.equals("arm64"),x64=arch.equals("amd64")||arch.equals("x86_64");
  if(os.contains("mac")&&arm)return "osx-aarch_64";
  if(os.contains("mac")&&x64)return "osx-x86_64";
  if(os.contains("linux")&&x64)return "linux-x86_64";
  if(os.contains("win")&&x64)return "windows-x86_64";
  throw new IllegalArgumentException("unsupported");
 }
 private static void check(BooleanSupplier cancelled){if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");}
 private static void validateSchema(String schema){
  if(schema==null||schema.isBlank()||schema.length()>MAX_SCHEMA||schema.getBytes(StandardCharsets.UTF_8).length>MAX_SCHEMA)throw new IllegalArgumentException("schema-size");
  int depth=0;
  for(int i=0;i<schema.length();){
   char c=schema.charAt(i);
   if(c=='/'&&i+1<schema.length()&&schema.charAt(i+1)=='/'){int end=schema.indexOf('\n',i+2);i=end<0?schema.length():end+1;continue;}
   if(c=='/'&&i+1<schema.length()&&schema.charAt(i+1)=='*'){int end=schema.indexOf("*/",i+2);if(end<0)throw new IllegalArgumentException("schema");i=end+2;continue;}
   if(c=='"'||c=='\''){char quote=c;boolean closed=false;i++;while(i<schema.length()){char a=schema.charAt(i++);if(a=='\\'){if(i<schema.length())i++;}else if(a==quote){closed=true;break;}}if(!closed)throw new IllegalArgumentException("schema");continue;}
   if(Character.isJavaIdentifierStart(c)){int start=i++;while(i<schema.length()&&Character.isJavaIdentifierPart(schema.charAt(i)))i++;if(schema.substring(start,i).equals("import"))throw new IllegalArgumentException("imports");continue;}
   if(c=='{'&&++depth>64)throw new IllegalArgumentException("schema-size");if(c=='}'&&--depth<0)throw new IllegalArgumentException("schema");i++;
  }
  if(depth!=0)throw new IllegalArgumentException("schema");
 }
 public static Descriptors.Descriptor descriptor(String schema,String message,BooleanSupplier cancel){
  validateSchema(schema);if(message==null||!message.matches("\\.?[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*")||message.length()>256)throw new IllegalArgumentException("message");
  check(cancel);Path dir=null;
  try{
   dir=Files.createTempDirectory("mootool-fx-proto-");
   String classifier=classifier();boolean windows=classifier.startsWith("windows");
   Path exe=dir.resolve(windows?"protoc.exe":"protoc");
   try(InputStream in=ProtoEngine.class.getResourceAsStream("/helpers/protoc-"+classifier+".exe")){
    if(in==null)throw new IllegalArgumentException("compiler");
    byte[] helper=in.readNBytes(32*1024*1024+1);
    if(helper.length>32*1024*1024||!HEX.formatHex(MessageDigest.getInstance("SHA-256").digest(helper)).equals(HELPER_HASH.get(classifier)))throw new IllegalArgumentException("compiler");
    Files.write(exe,helper,StandardOpenOption.CREATE_NEW);
   }
   if(!windows)Files.setPosixFilePermissions(exe,PosixFilePermissions.fromString("rwx------"));
   Path source=dir.resolve("message.proto"),out=dir.resolve("descriptor.pb");
   Files.writeString(source,schema,StandardOpenOption.CREATE_NEW);
   var result=BoundedProcess.run(List.of(exe.toAbsolutePath().toString(),"--proto_path="+dir.toAbsolutePath(),"--descriptor_set_out="+out.toAbsolutePath(),"message.proto"),dir,new byte[0],Duration.ofSeconds(8),65536,cancel);
   if(result.exitCode()!=0||result.truncated()){String diagnostic=new String(result.output(),StandardCharsets.UTF_8).replace(dir.toAbsolutePath().toString(),"[workspace]");throw new CompileError(diagnostic.substring(0,Math.min(diagnostic.length(),2000)));}
   if(!Files.isRegularFile(out,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("compile");
   byte[] bytes;try(var in=Files.newInputStream(out,LinkOption.NOFOLLOW_LINKS)){bytes=in.readNBytes(MAX_DESCRIPTOR+1);}
   if(bytes.length>MAX_DESCRIPTOR||bytes.length==0)throw new IllegalArgumentException("compile");
   var set=DescriptorProtos.FileDescriptorSet.parseFrom(bytes);
   if(set.getFileCount()!=1||!set.getFile(0).getName().equals("message.proto")||set.getFile(0).getDependencyCount()!=0)throw new IllegalArgumentException("imports");
   var desc=Descriptors.FileDescriptor.buildFrom(set.getFile(0),new Descriptors.FileDescriptor[0]);
   String requested=message.startsWith(".")?message.substring(1):message;
   ArrayList<Descriptors.Descriptor> found=new ArrayList<>();for(var m:desc.getMessageTypes())find(m,requested,found);
   if(found.size()!=1)throw new IllegalArgumentException("message");
   check(cancel);return found.getFirst();
  }catch(IllegalArgumentException e){throw e;}catch(Exception e){throw new IllegalArgumentException("compile",e);}
  finally{if(dir!=null)try(var files=Files.walk(dir)){files.sorted(Comparator.reverseOrder()).forEach(p->{try{Files.deleteIfExists(p);}catch(IOException ignored){}});}catch(IOException ignored){}}
 }
 private static void find(Descriptors.Descriptor d,String name,List<Descriptors.Descriptor> found){if((name.contains(".")?d.getFullName():d.getName()).equals(name))found.add(d);for(var nested:d.getNestedTypes())find(nested,name,found);}
 public static byte[] parseBinary(String raw,Format f){
  if(raw==null||raw.length()>MAX_TEXT)throw new IllegalArgumentException("size");String s=raw.replaceAll("[ \\r\\n\\t]","");
  try{
   byte[] bytes=f==Format.HEX?HEX.parseHex(s):Base64.getDecoder().decode(s);
   if(bytes.length>MAX_BINARY)throw new IllegalArgumentException("size");
   if(f==Format.BASE64&&!Base64.getEncoder().encodeToString(bytes).equals(s))throw new IllegalArgumentException("binary");
   return bytes;
  }catch(IllegalArgumentException e){if("size".equals(e.getMessage()))throw e;throw new IllegalArgumentException("binary");}
 }
 public static String format(byte[] bytes,Format f){if(bytes.length>MAX_BINARY)throw new IllegalArgumentException("size");return f==Format.HEX?HEX.formatHex(bytes):Base64.getEncoder().encodeToString(bytes);}
 public static String encode(String schema,String message,String json,Format f,BooleanSupplier cancelled){
  if(json==null||json.length()>MAX_TEXT)throw new IllegalArgumentException("size");
  var desc=descriptor(schema,message,cancelled);
  try{var tree=JSON.readTree(json);if(tree==null||!tree.isObject())throw new IllegalArgumentException("json");var builder=DynamicMessage.newBuilder(desc);JsonFormat.parser().merge(json,builder);check(cancelled);return format(builder.build().toByteArray(),f);}
  catch(IllegalArgumentException e){throw e;}catch(Exception e){throw new IllegalArgumentException("json",e);}
 }
 public static String decode(String schema,String message,String input,Format f,BooleanSupplier cancelled){
  var bytes=parseBinary(input,f);var desc=descriptor(schema,message,cancelled);
  try{
   var reader=CodedInputStream.newInstance(bytes);reader.setRecursionLimit(64);reader.setSizeLimit(MAX_BINARY);
   var m=DynamicMessage.parseFrom(desc,reader);reader.checkLastTagWas(0);if(!reader.isAtEnd()||unknown(m))throw new IllegalArgumentException("unknown");
   check(cancelled);String output=JsonFormat.printer().alwaysPrintFieldsWithNoPresence().preservingProtoFieldNames().print(m);if(output.length()>MAX_TEXT)throw new IllegalArgumentException("size");return output;
  }catch(IllegalArgumentException e){throw e;}catch(Exception e){throw new IllegalArgumentException("binary",e);}
 }
 private static boolean unknown(Message m){if(!m.getUnknownFields().asMap().isEmpty())return true;for(Object v:m.getAllFields().values()){if(v instanceof Message n&&unknown(n))return true;if(v instanceof List<?> list)for(Object o:list)if(o instanceof Message n&&unknown(n))return true;}return false;}
 public static String convert(String input,Format from,Format to){return format(parseBinary(input,from),to);}
 public static String wire(String input,Format f,BooleanSupplier cancelled){
  var reader=CodedInputStream.newInstance(parseBinary(input,f));reader.setRecursionLimit(64);reader.setSizeLimit(MAX_BINARY);
  StringBuilder out=new StringBuilder();int[] count={0};
  try{readWire(reader,out,count,0,0,cancelled);return out.isEmpty()?"(empty)":out.toString();}
  catch(IllegalArgumentException e){throw e;}catch(Exception e){throw new IllegalArgumentException("wire",e);}
 }
 public static String formatDefinition(String schema){
  validateSchema(schema);
  StringBuilder out=new StringBuilder(), token=new StringBuilder();int depth=0;boolean lineStart=true;
  for(int i=0;i<schema.length();){
   char c=schema.charAt(i);
   if(Character.isWhitespace(c)){if(token.length()>0&&token.charAt(token.length()-1)!=' ')token.append(' ');i++;continue;}
   if(c=='/'&&i+1<schema.length()&&(schema.charAt(i+1)=='/'||schema.charAt(i+1)=='*')){
    boolean line=schema.charAt(i+1)=='/';int end=line?schema.indexOf('\n',i+2):schema.indexOf("*/",i+2);
    end=end<0?schema.length():line?end:end+2;
    if(token.length()>0)token.append(' ');token.append(schema,i,end);appendLine(out,depth,token);i=end;continue;
   }
   if(c=='"'||c=='\''){char quote=c;token.append(c);i++;while(i<schema.length()){char a=schema.charAt(i++);token.append(a);if(a=='\\'&&i<schema.length()){token.append(schema.charAt(i++));continue;}if(a==quote)break;}continue;}
   if(c=='{'){token.append(c);appendLine(out,depth++,token);}
   else if(c=='}'){appendLine(out,depth,token);depth--;token.append(c);if(i+1>=schema.length()||schema.charAt(i+1)!=';')appendLine(out,depth,token);}
   else if(c==';'){token.append(c);appendLine(out,depth,token);}
   else token.append(c);
   i++;if(out.length()>MAX_TEXT)throw new IllegalArgumentException("size");
  }
  appendLine(out,depth,token);if(out.length()>MAX_TEXT)throw new IllegalArgumentException("size");return out.toString().stripTrailing();
 }
 private static void appendLine(StringBuilder out,int depth,StringBuilder token){String line=token.toString().trim();if(!line.isEmpty())out.append("  ".repeat(Math.max(0,depth))).append(line).append('\n');token.setLength(0);}
 private static void readWire(CodedInputStream reader,StringBuilder out,int[] count,int group,int depth,BooleanSupplier cancel)throws IOException{
  if(depth>64)throw new IllegalArgumentException("size");
  while(!reader.isAtEnd()){
   check(cancel);int tag=reader.readTag(),field=tag>>>3,type=tag&7;
   if(field==0||++count[0]>MAX_FIELDS)throw new IllegalArgumentException("wire");
   if(type==4){if(group!=field)throw new IllegalArgumentException("wire");return;}
   String value=switch(type){case 0->Long.toUnsignedString(reader.readUInt64());case 1->HEX.formatHex(reader.readRawBytes(8));case 2->{byte[] b=reader.readByteArray();yield "bytes["+b.length+"] "+HEX.formatHex(b);}case 3->"group";case 5->HEX.formatHex(reader.readRawBytes(4));default->throw new IllegalArgumentException("wire");};
   if((long)out.length()+value.length()+128>MAX_TEXT)throw new IllegalArgumentException("size");
   out.append("  ".repeat(depth)).append("#").append(count[0]).append(" field=").append(field).append(" wire_type=").append(type).append(" value=").append(value).append('\n');
   if(type==3)readWire(reader,out,count,field,depth+1,cancel);
  }
  if(group!=0)throw new IllegalArgumentException("wire");
 }
}

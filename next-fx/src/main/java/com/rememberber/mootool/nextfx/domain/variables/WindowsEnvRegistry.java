package com.rememberber.mootool.nextfx.domain.variables;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.*;
import com.rememberber.mootool.nextfx.domain.process.BoundedProcess;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Duration;
import java.security.MessageDigest;
import java.util.*;
import java.util.function.BooleanSupplier;

/** Explicit real registry scopes. No implicit elevation, no scripts from user data, and one entry per confirmed write. */
public final class WindowsEnvRegistry {
 private static final ObjectMapper JSON=new ObjectMapper().enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION).enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
 public enum Scope { USER,SYSTEM,FIXTURE }
 public enum Kind { String,ExpandString }
 public record Entry(String name,String value,Kind kind){}
 public record Snapshot(Scope scope,String fixture,List<Entry> entries,String hash){}
 public record Preview(Snapshot before,List<Entry> after,List<EnvProfileEngine.Change> changes,String hash){}
 public record Applied(Snapshot current,Path backup){}
 record Request(String operation,Scope scope,String fixture,List<Entry> before,List<Entry> after){}
 @FunctionalInterface interface Transport{List<Entry> perform(Request request)throws IOException;}
 private final Transport transport;
 public WindowsEnvRegistry(){this(WindowsEnvRegistry::powerShell);}
 WindowsEnvRegistry(Transport transport){this.transport=transport;}
 public static boolean supported(){return System.getProperty("os.name","").toLowerCase(Locale.ROOT).contains("win");}
 private static List<Entry> validate(List<Entry> input){
  if(input==null||input.size()>256)throw new IllegalArgumentException("size");
  Set<String> names=new HashSet<>();long total=0;
  for(var e:input){
   if(e==null||e.name()==null||e.name().isEmpty()||e.name().length()>128||e.name().contains("=")||e.name().chars().anyMatch(Character::isISOControl)||!names.add(e.name().toUpperCase(Locale.ROOT)))throw new IllegalArgumentException("name");
   if(e.kind()==null||e.value()==null||e.value().length()>8192||e.value().indexOf(0)>=0||!StandardCharsets.UTF_8.newEncoder().canEncode(e.value()))throw new IllegalArgumentException("value");
   total+=e.name().getBytes(StandardCharsets.UTF_8).length+e.value().getBytes(StandardCharsets.UTF_8).length;
   if(total>240000)throw new IllegalArgumentException("size");
  }
  return input.stream().sorted(Comparator.comparing(Entry::name,String.CASE_INSENSITIVE_ORDER)).toList();
 }
 private static byte[] json(Object o){try{return JSON.writeValueAsBytes(o);}catch(IOException e){throw new IllegalArgumentException("file",e);}}
 private static String sha(List<Entry> rows){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(json(rows)));}catch(Exception e){throw new IllegalStateException(e);}}
 private static Snapshot snapshot(Scope scope,String fixture,List<Entry> entries){var sorted=validate(entries);return new Snapshot(scope,fixture,sorted,sha(sorted));}
 private static void scope(Scope scope,String fixture){if(scope==null||scope==Scope.FIXTURE&&(fixture==null||!fixture.matches("[0-9a-f]{32}"))||scope!=Scope.FIXTURE&&fixture!=null)throw new IllegalArgumentException("scope");}
 public Snapshot read(Scope scope)throws IOException{if(scope==Scope.FIXTURE)throw new IllegalArgumentException("scope");return read(scope,null);}
 Snapshot read(Scope scope,String fixture)throws IOException{scope(scope,fixture);return snapshot(scope,fixture,transport.perform(new Request("read",scope,fixture,List.of(),List.of())));}
 public static Preview preview(Snapshot base,List<Entry> proposed){
  scope(base.scope(),base.fixture());var before=validate(base.entries());if(!sha(before).equals(base.hash()))throw new IllegalArgumentException("changed");
  var after=validate(proposed);Map<String,Entry> old=new TreeMap<>(String.CASE_INSENSITIVE_ORDER),next=new TreeMap<>(String.CASE_INSENSITIVE_ORDER);before.forEach(e->old.put(e.name(),e));after.forEach(e->next.put(e.name(),e));
  Set<String> keys=new TreeSet<>(String.CASE_INSENSITIVE_ORDER);keys.addAll(old.keySet());keys.addAll(next.keySet());List<EnvProfileEngine.Change> changes=new ArrayList<>();
  for(String k:keys){var a=old.get(k);var b=next.get(k);if(a!=null&&b!=null&&!a.name().equals(b.name()))throw new IllegalArgumentException("name");if(!Objects.equals(a,b))changes.add(new EnvProfileEngine.Change(k,a==null?"add":b==null?"delete":"edit"));}
  return new Preview(base,after,List.copyOf(changes),sha(after));
 }
 public Applied apply(Preview proposal,Path backupRoot)throws IOException{
  var checked=preview(proposal.before(),proposal.after());if(!checked.hash().equals(proposal.hash()))throw new IllegalArgumentException("changed");
  if(checked.changes().size()!=1)throw new IllegalArgumentException("one-change");
  var base=proposal.before();var current=read(base.scope(),base.fixture());if(!current.equals(base))throw new IllegalArgumentException("changed");
  Files.createDirectories(backupRoot);if(!Files.isDirectory(backupRoot,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("backup");
  Path backup=backupRoot.resolve("registry-"+base.scope().name().toLowerCase(Locale.ROOT)+"-"+UUID.randomUUID()+".json");
  EnvProfileEngine.createPrivate(backup,json(current));
  if(!readBackup(backup).equals(current))throw new IllegalArgumentException("backup");
  var result=snapshot(base.scope(),base.fixture(),transport.perform(new Request("apply",base.scope(),base.fixture(),current.entries(),checked.after())));
  if(!result.hash().equals(checked.hash()))throw new IllegalArgumentException("verify");return new Applied(result,backup);
 }
 private static Snapshot readBackup(Path path)throws IOException{
  if(!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)||Files.size(path)>1024*1024)throw new IllegalArgumentException("backup");
  try(var in=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)){byte[] bytes=in.readNBytes(1024*1024+1);if(bytes.length>1024*1024)throw new IllegalArgumentException("backup");var s=JSON.readValue(bytes,Snapshot.class);if(!snapshot(s.scope(),s.fixture(),s.entries()).equals(s))throw new IllegalArgumentException("backup");return s;}
 }
 public static Preview restore(Snapshot current,Path backup)throws IOException{var saved=readBackup(backup);if(current.scope()!=saved.scope()||!Objects.equals(current.fixture(),saved.fixture()))throw new IllegalArgumentException("scope");return preview(current,saved.entries());}
 Snapshot createFixture(String fixture)throws IOException{scope(Scope.FIXTURE,fixture);return snapshot(Scope.FIXTURE,fixture,transport.perform(new Request("fixture-create",Scope.FIXTURE,fixture,List.of(),List.of())));}
 void removeFixture(String fixture)throws IOException{scope(Scope.FIXTURE,fixture);transport.perform(new Request("fixture-remove",Scope.FIXTURE,fixture,List.of(),List.of()));}
 private static List<Entry> powerShell(Request request)throws IOException{
  if(!supported())throw new IllegalArgumentException("unsupported");
  String root=System.getenv("SystemRoot");if(root==null||!Path.of(root).isAbsolute())throw new IllegalArgumentException("unsupported");
  Path ps=Path.of(root,"System32","WindowsPowerShell","v1.0","powershell.exe");if(!Files.isRegularFile(ps)||!Files.isExecutable(ps))throw new IllegalArgumentException("unsupported");
  byte[] script;try(var in=WindowsEnvRegistry.class.getResourceAsStream("/helpers/env-registry.ps1")){if(in==null)throw new IllegalArgumentException("unsupported");script=in.readAllBytes();}
  String command=Base64.getEncoder().encodeToString(new String(script,StandardCharsets.UTF_8).getBytes(StandardCharsets.UTF_16LE));
  byte[] input=json(request);if(input.length>1024*1024)throw new IllegalArgumentException("size");
  var result=BoundedProcess.runProtocol(List.of(ps.toString(),"-NoProfile","-NonInteractive","-EncodedCommand",command),null,input,Duration.ofSeconds(10),1024*1024,()->Thread.currentThread().isInterrupted());
  if(result.exitCode()!=0||result.truncated())throw new IllegalArgumentException("registry");
  JsonNode response=JSON.readTree(result.output());if(response==null||!response.isObject())throw new IllegalArgumentException("registry");
  if(!response.path("ok").asBoolean(false)){String error=response.path("error").asText("registry");throw new IllegalArgumentException(Set.of("invalid","changed","size","unsupported","unavailable","one-change","verify","exists","denied").contains(error)?error:"registry");}
  var rows=response.path("rows");if(!rows.isArray())throw new IllegalArgumentException("registry");List<Entry> entries=new ArrayList<>();for(var row:rows)entries.add(JSON.treeToValue(row,Entry.class));return validate(entries);
 }
}

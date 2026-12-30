package com.rememberber.mootool.nextfx.domain.variables;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import static org.assertj.core.api.Assertions.*;
class EnvProfileEngineTest {
 @TempDir Path root;
 @Test void previewApplyBackupRestoreAndRedactedShell()throws Exception{
  Path file=root.resolve("profile.json"),backup=root.resolve("backups");var absent=EnvProfileEngine.read(file);
  var first=EnvProfileEngine.preview(absent,Map.of("MOOTOOL_SYNTHETIC","fixture ' $()"));
  assertThat(file).doesNotExist();assertThat(first.changes()).extracting(EnvProfileEngine.Change::kind).containsExactly("add");
  var initial=EnvProfileEngine.apply(first,backup).current();
  var second=EnvProfileEngine.apply(EnvProfileEngine.preview(initial,Map.of("MOOTOOL_SYNTHETIC","changed")),backup);
  assertThat(EnvProfileEngine.read(second.backup()).values()).isEqualTo(initial.values());
  assertThat(EnvProfileEngine.exportShell(initial.values(),false)).doesNotContain("fixture");
  assertThat(EnvProfileEngine.exportShell(initial.values(),true)).contains("fixture","$()");
  assertThat(EnvProfileEngine.apply(EnvProfileEngine.restore(second.current(),second.backup()),backup).current().values()).isEqualTo(initial.values());
 }
 @Test void exactManagedShellProfileAndNoExecutionOnRead()throws Exception{
  Path shell=root.resolve("managed.sh"),backup=root.resolve("backup");
  String literal="fixture ' $(echo not-executed) \\";
  var profile=EnvProfileEngine.apply(EnvProfileEngine.preview(EnvProfileEngine.read(shell),Map.of("MT_SHELL_FIXTURE",literal)),backup).current();
  assertThat(profile.values()).containsEntry("MT_SHELL_FIXTURE",literal);
  if(!System.getProperty("os.name").toLowerCase(Locale.ROOT).contains("win")){
   // Only the generated synthetic managed fixture is sourced in an isolated child shell.
   var actual=new ProcessBuilder("/bin/sh","-c",". \"$1\"; printf '%s' \"$MT_SHELL_FIXTURE\"","sh",shell.toString()).start();
   try{assertThat(actual.waitFor(5,TimeUnit.SECONDS)).isTrue();assertThat(actual.exitValue()).isZero();assertThat(new String(actual.getInputStream().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8)).isEqualTo(literal);}finally{if(actual.isAlive())actual.destroyForcibly();}
  }
  var next=EnvProfileEngine.apply(EnvProfileEngine.preview(profile,Map.of("MT_SHELL_FIXTURE","changed")),backup);
  assertThat(EnvProfileEngine.read(next.backup()).values()).isEqualTo(profile.values());
  assertThat(EnvProfileEngine.apply(EnvProfileEngine.restore(next.current(),next.backup()),backup).current().values()).isEqualTo(profile.values());
  Path unknown=root.resolve("not-managed.sh");Files.writeString(unknown,"export FOO=$(echo dangerous)\n");assertThatThrownBy(()->EnvProfileEngine.read(unknown)).hasMessage("unmanaged");
 }
 @Test void realIsolatedChildReceivesExactProfile()throws Exception{
  Path source=root.resolve("EnvProbe.java");Files.writeString(source,"class EnvProbe { public static void main(String[] args) { System.out.print(System.getenv(\"MOOTOOL_SYNTHETIC_FIXTURE\")); } }");
  String os=System.getProperty("os.name","").toLowerCase(Locale.ROOT);
  Path javaExe=Path.of(System.getProperty("java.home"),"bin",os.contains("win")?"java.exe":"java").toAbsolutePath();
  String value="synthetic ' $() value";
  Process child=EnvProfileEngine.child(List.of(javaExe.toString(),source.toString()),Map.of("MOOTOOL_SYNTHETIC_FIXTURE",value)).redirectErrorStream(true).start();
  try{assertThat(child.waitFor(20,TimeUnit.SECONDS)).isTrue();assertThat(child.exitValue()).isZero();assertThat(new String(child.getInputStream().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8)).isEqualTo(value);}
  finally{if(child.isAlive())child.destroyForcibly();}
 }
 @Test void rejectsInvalidAndStaleChanges()throws Exception{
  Path file=root.resolve("profile.json");var baseline=EnvProfileEngine.read(file);
  assertThatThrownBy(()->EnvProfileEngine.preview(baseline,Map.of("BAD-NAME","x"))).hasMessage("name");
  assertThatThrownBy(()->EnvProfileEngine.preview(baseline,Map.of("OK","x\ny"))).hasMessage("value");
  var proposal=EnvProfileEngine.preview(baseline,Map.of("OK","a"));Files.writeString(file,"{\"OK\":\"other\"}");
  assertThatThrownBy(()->EnvProfileEngine.apply(proposal,root.resolve("backup"))).hasMessage("changed");assertThat(Files.readString(file)).contains("other");
 }
}

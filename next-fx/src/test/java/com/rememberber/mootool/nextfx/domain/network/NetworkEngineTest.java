package com.rememberber.mootool.nextfx.domain.network;
import org.junit.jupiter.api.Test;
import com.rememberber.mootool.nextfx.domain.process.BoundedProcess;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import static org.assertj.core.api.Assertions.*;
class NetworkEngineTest {
 @Test void exactIpv4AndHostValidationWithoutDns(){
   assertThat(NetworkEngine.ipv4ToLong("255.255.255.255")).isEqualTo(4294967295L);
   assertThat(NetworkEngine.ipv4ToLong("0.0.0.0")).isZero();
   assertThat(NetworkEngine.longToIpv4("4294967295")).isEqualTo("255.255.255.255");
   assertThat(NetworkEngine.longToIpv4("0")).isEqualTo("0.0.0.0");
   for(String s: List.of("127.1","1.2.3.256","01.2.3.4","-n","localhost;echo","https://example.invalid","name@example.invalid","localhost ", "foo..bar"))
     assertThatThrownBy(()->NetworkEngine.host(s)).isInstanceOf(IllegalArgumentException.class);
   assertThat(NetworkEngine.host("::1")).isEqualTo("::1");
   assertThat(NetworkEngine.host("localhost")).isEqualTo("localhost");
   assertThatThrownBy(()->NetworkEngine.longToIpv4("4294967296")).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void actualSystemResolverOnlyLocalhost()throws Exception{
   var r=NetworkEngine.execute(NetworkEngine.Kind.DNS,"localhost",()->false);
   assertThat(r.exitCode()).isZero();assertThat(r.text()).containsAnyOf("127.0.0.1","0:0:0:0:0:0:0:1","::1");
 }
 public static class Fixture{public static void main(String[] args)throws Exception{if(args[0].equals("slow"))Thread.sleep(60_000);else if(args[0].equals("child")){Process child=new ProcessBuilder(cmd("slow")).start();System.out.println(child.pid());System.out.flush();Thread.sleep(400);}else if(args[0].equals("protocol")){System.err.print("#< CLIXML"+ "x".repeat(200_000));System.out.print("{\"ok\":true}");}else System.out.print("x".repeat(200_000));}}
 private static List<String> cmd(String flag){String exe=System.getProperty("os.name").toLowerCase().contains("win")?"java.exe":"java";return List.of(Path.of(System.getProperty("java.home"),"bin",exe).toString(),"-Xmx48m","-cp",System.getProperty("java.class.path"),Fixture.class.getName(),flag);}
 @Test void observedChildIsTerminatedEvenAfterParentExits()throws Exception{
  var r=BoundedProcess.run(cmd("child"),null,new byte[0],Duration.ofSeconds(5),4096,()->false);
  long pid=Long.parseLong(new String(r.output(),java.nio.charset.StandardCharsets.UTF_8).strip());
  var descendant=ProcessHandle.of(pid);
  try{if(descendant.isPresent()&&descendant.get().isAlive())descendant.get().onExit().get(5,java.util.concurrent.TimeUnit.SECONDS);}
  finally{descendant.filter(ProcessHandle::isAlive).ifPresent(ProcessHandle::destroyForcibly);}
  assertThat(ProcessHandle.of(pid).map(ProcessHandle::isAlive).orElse(false)).isFalse();
 }
 @Test void machineProtocolStdoutIsNotContaminatedByDiagnosticStream()throws Exception{
   var r=BoundedProcess.runProtocol(cmd("protocol"),null,new byte[0],Duration.ofSeconds(5),4096,()->false);
   assertThat(r.exitCode()).isZero();assertThat(r.truncated()).isFalse();
   assertThat(new String(r.output(),java.nio.charset.StandardCharsets.UTF_8)).isEqualTo("{\"ok\":true}");
 }
 @Test void boundedChildActuallyTruncatesTimesOutAndCancels()throws Exception{
   var r=BoundedProcess.run(cmd("large"),null,new byte[0],Duration.ofSeconds(3),4096,()->false);assertThat(r.truncated()).isTrue();assertThat(r.output()).hasSize(4096);
   assertThatThrownBy(()->BoundedProcess.run(cmd("slow"),null,new byte[0],Duration.ofMillis(250),4096,()->false)).hasMessage("timeout");
   long start=System.nanoTime();assertThatThrownBy(()->BoundedProcess.run(cmd("slow"),null,new byte[0],Duration.ofSeconds(3),4096,()->System.nanoTime()-start>200_000_000)).hasMessage("cancelled");
 }
 @Test void actualDnsWorkerProvidesBoundedStreamingSnapshot()throws Exception{
  var latest=new java.util.concurrent.atomic.AtomicReference<String>("");
  var result=NetworkEngine.execute(NetworkEngine.Kind.DNS,"localhost",()->false,latest::set);
  org.assertj.core.api.Assertions.assertThat(latest.get()).isNotBlank();
  org.assertj.core.api.Assertions.assertThat(result.text()).isEqualTo(latest.get());
  org.assertj.core.api.Assertions.assertThat(result.text()).containsAnyOf("127.0.0.1","::1","0:0:0:0:0:0:0:1");
 }
}

package com.rememberber.mootool.nextfx.domain.http;
import com.sun.net.httpserver.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import javax.net.ssl.*;
import java.net.InetSocketAddress;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
class HttpTransportSecurityTest {
 @TempDir Path root;
 private static HttpEngine.Request request(String url,HttpEngine.Proxy proxy){return new HttpEngine.Request(HttpEngine.Method.GET,url,List.of(),List.of(),List.of(),"","text/plain",5,false,proxy);}
 @Test void actualProxyAuthenticationStaysInProxyHeader()throws Exception {
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);var hits=new AtomicInteger();var authorized=new AtomicBoolean();var wrongHeader=new AtomicBoolean();
  server.createContext("/",e->{hits.incrementAndGet();String supplied=e.getRequestHeaders().getFirst("Proxy-Authorization");if(e.getRequestHeaders().containsKey("Authorization"))wrongHeader.set(true);
   if(!("Basic "+Base64.getEncoder().encodeToString("fixture:secret".getBytes(StandardCharsets.UTF_8))).equals(supplied)){e.getResponseHeaders().set("Proxy-Authenticate","Basic realm=\"fixture\"");e.sendResponseHeaders(407,-1);}else{authorized.set(true);byte[] b="proxy fixture".getBytes(StandardCharsets.UTF_8);e.getResponseHeaders().set("Content-Type","text/plain");e.sendResponseHeaders(200,b.length);e.getResponseBody().write(b);}e.close();});
  server.start();try{
   var proxy=new HttpEngine.Proxy(HttpEngine.ProxyMode.HTTP,"127.0.0.1",server.getAddress().getPort(),"fixture","secret");
   var response=HttpEngine.send(request("http://example.invalid/fixture",proxy),()->false);assertThat(response.status()).isEqualTo(200);assertThat(response.text()).isEqualTo("proxy fixture");assertThat(hits.get()).isGreaterThanOrEqualTo(2);assertThat(authorized).isTrue();assertThat(wrongHeader).isFalse();
  }finally{server.stop(0);}
 }
 @Test void selfSignedLoopbackTlsIsRejectedWithoutTrustOverride()throws Exception {
  Path store=root.resolve("synthetic.p12");String exe=System.getProperty("os.name").toLowerCase(Locale.ROOT).contains("win")?"keytool.exe":"keytool";
  var keytool=Path.of(System.getProperty("java.home"),"bin",exe);
  var p=new ProcessBuilder(keytool.toString(),"-genkeypair","-alias","synthetic","-keyalg","RSA","-keysize","2048","-keystore",store.toString(),"-storetype","PKCS12","-storepass","fixturepass","-keypass","fixturepass","-dname","CN=localhost","-ext","SAN=DNS:localhost,IP:127.0.0.1","-validity","1","-noprompt").redirectErrorStream(true).start();
  try{assertThat(p.waitFor(20,TimeUnit.SECONDS)).isTrue();assertThat(p.exitValue()).isZero();}finally{if(p.isAlive())p.destroyForcibly();}
  KeyStore ks=KeyStore.getInstance("PKCS12");try(var in=Files.newInputStream(store)){ks.load(in,"fixturepass".toCharArray());}
  var km=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());km.init(ks,"fixturepass".toCharArray());SSLContext ctx=SSLContext.getInstance("TLS");ctx.init(km.getKeyManagers(),null,null);
  var server=HttpsServer.create(new InetSocketAddress("127.0.0.1",0),0);server.setHttpsConfigurator(new HttpsConfigurator(ctx));var hits=new AtomicInteger();server.createContext("/",e->{hits.incrementAndGet();e.sendResponseHeaders(200,-1);e.close();});server.start();
  try{assertThatThrownBy(()->HttpEngine.send(request("https://127.0.0.1:"+server.getAddress().getPort()+"/",HttpEngine.Proxy.direct()),()->false)).isInstanceOf(HttpEngine.HttpFailure.class).hasMessage("tls");assertThat(hits.get()).isZero();}finally{server.stop(0);}
 }
}

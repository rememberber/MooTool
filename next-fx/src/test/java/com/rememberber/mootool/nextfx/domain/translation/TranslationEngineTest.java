package com.rememberber.mootool.nextfx.domain.translation;
import com.rememberber.mootool.nextfx.domain.http.*;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
class TranslationEngineTest {
 @Test void actualLoopbackGoogleAndAzureProtocolAndSegmentation()throws Exception{
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);var requests=new ArrayList<String>();var hit=new AtomicInteger();
  server.createContext("/",exchange->{try{String body=new String(exchange.getRequestBody().readAllBytes(),StandardCharsets.UTF_8);boolean google=exchange.getRequestHeaders().containsKey("X-Goog-Api-Key");requests.add((google?"G ":"M ")+body);int n=hit.incrementAndGet();
    byte[] bytes=(google?"{\"data\":{\"translations\":[{\"translatedText\":\""+n+"\"}]}}":"[{\"translations\":[{\"text\":\""+n+"\"}]}]").getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().set("Content-Type","application/json");exchange.sendResponseHeaders(200,bytes.length);exchange.getResponseBody().write(bytes);
   }finally{exchange.close();}});
  server.start();try{
   String local="http://127.0.0.1:"+server.getAddress().getPort()+"/";
   TranslationEngine.Transport transport=(r,c)->{assertThat(r.url()).startsWith(TranslationEngine.endpoint(r.headers().getFirst().name().equals("X-Goog-Api-Key")?TranslationEngine.Provider.GOOGLE_CLOUD:TranslationEngine.Provider.MICROSOFT_AZURE));assertThat(r.followSameOrigin()).isFalse();assertThat(r.headers().getFirst().value()).isEqualTo("synthetic-key");return HttpEngine.send(new HttpEngine.Request(r.method(),local,r.params(),r.headers(),r.cookies(),r.body(),r.mime(),r.timeoutSeconds(),false,r.proxy()),c);};
   var google=TranslationEngine.translate(new TranslationEngine.Request(TranslationEngine.Provider.GOOGLE_CLOUD,TranslationEngine.Language.AUTO,TranslationEngine.Language.JA,"a".repeat(3999)+"\uD83D\uDE00"+"b","synthetic-key","",HttpEngine.Proxy.direct()),()->false,transport);
   assertThat(google.segments()).isEqualTo(2);assertThat(google.text()).isEqualTo("12");assertThat(requests.get(0)).contains("\"target\":\"ja\"").doesNotContain("\"source\"");
   var azure=TranslationEngine.translate(new TranslationEngine.Request(TranslationEngine.Provider.MICROSOFT_AZURE,TranslationEngine.Language.EN,TranslationEngine.Language.ZH_SIMPLIFIED,"fixture","synthetic-key","westus",HttpEngine.Proxy.direct()),()->false,transport);
   assertThat(azure.text()).isEqualTo("3");assertThat(requests.get(2)).contains("fixture");assertThat(hit.get()).isEqualTo(3);
  }finally{server.stop(0);}
 }
 @Test void invalidKeyAndCancellationNeverSend(){
  var r=new TranslationEngine.Request(TranslationEngine.Provider.GOOGLE_CLOUD,TranslationEngine.Language.EN,TranslationEngine.Language.JA,"fixture","key","",HttpEngine.Proxy.direct());
  assertThatThrownBy(()->new TranslationEngine.Request(r.provider(),r.source(),r.target(),r.text(),"key","",r.proxy(),61)).hasMessage("timeout");
  assertThatThrownBy(()->TranslationEngine.translate(r,()->true,(req,c)->{throw new AssertionError();})).hasMessage("cancelled");
  assertThatThrownBy(()->TranslationEngine.translate(new TranslationEngine.Request(r.provider(),r.source(),r.target(),r.text(),"","",r.proxy()),()->false,(req,c)->{throw new AssertionError();})).hasMessage("key");
 }
}

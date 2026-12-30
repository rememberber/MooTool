package com.rememberber.mootool.nextfx.features.http;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import java.util.Optional;
import com.rememberber.mootool.nextfx.domain.http.HttpEngine.ProxyMode;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class HttpViewTest {
 @TempDir Path profile;
 @Test void nativeTemplateCurlExportAndMetadataWithoutProxySecret()throws Exception{
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);var hits=new AtomicInteger();byte[] payload={0,1,2,3,4};
  server.createContext("/demo",e->{hits.incrementAndGet();e.getResponseHeaders().set("Content-Type","application/octet-stream");e.sendResponseHeaders(200,payload.length);try(var o=e.getResponseBody()){o.write(payload);}});server.start();
  var service=new AtomicReference<AppServices>();var view=new AtomicReference<HttpView>();var curlOut=new AtomicReference<String>();Path dest=profile.resolve("response.bin");
  String url="http://127.0.0.1:"+server.getAddress().getPort()+"/demo";
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile.resolve("isolated")));service.set(svc);
    var v=new HttpView(svc.translator(),svc.executors(),svc.database(),k->true,()->Optional.of("Synthetic fixture"),(value,editable)->{if(editable)return Optional.of("curl -X POST -H 'X-Flag: first' -H 'X-Flag: second' --data-raw 'synthetic-body' '"+url+"'");curlOut.set(value);return Optional.empty();},()->dest);view.set(v);new Scene(v,1080,800);v.applyCss();v.layout();
    ((TitledPane)v.lookup("#http-collection")).setExpanded(true);v.layout();
    ((Button)v.lookup("#http-importCurl")).fire();assertThat(((TextField)v.lookup("#http-url")).getText()).isEqualTo(url);assertThat(hits.get()).isZero();
    ((Button)v.lookup("#http-viewCurl")).fire();assertThat(curlOut.get()).contains("first","second","synthetic-body");
    ((TitledPane)v.lookup("#http-advanced")).setExpanded(true);v.layout();((ComboBox<ProxyMode>)v.lookup("#http-proxy-mode")).setValue(ProxyMode.HTTP);((TextField)v.lookup("#http-proxy-host")).setText("127.0.0.1");((PasswordField)v.lookup("#http-proxy-password")).setText("synthetic-proxy-secret");
    ((Button)v.lookup("#http-saveTemplate")).fire();
   });
   long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(10);
   while(service.get().database().favorites().list("http-template").isEmpty()&&System.nanoTime()<deadline)Thread.sleep(50);
   var saved=service.get().database().favorites().list("http-template");assertThat(saved).hasSize(1);assertThat(saved.getFirst().value()).contains("synthetic-body").doesNotContain("synthetic-proxy-secret");
   waitFx(()->((ComboBox<?>)view.get().lookup("#http-templates")).getItems().size()==1);
   FxSupport.run(()->{var v=view.get();((TextField)v.lookup("#http-url")).setText("https://example.invalid");((ComboBox<?>)v.lookup("#http-templates")).getSelectionModel().select(0);((Button)v.lookup("#http-loadTemplate")).fire();});
   waitFx(()->((TextField)view.get().lookup("#http-url")).getText().equals(url));
   FxSupport.run(()->{var v=view.get();assertThat(((PasswordField)v.lookup("#http-proxy-password")).getText()).isEmpty();((ComboBox<ProxyMode>)v.lookup("#http-proxy-mode")).setValue(ProxyMode.DIRECT);((Button)v.lookup("#http-send")).fire();});
   waitFx(()->!view.get().lookup("#http-export").isDisabled());assertThat(hits.get()).isEqualTo(1);
   FxSupport.run(()->((Button)view.get().lookup("#http-export")).fire());while(!Files.exists(dest)&&System.nanoTime()<deadline)Thread.sleep(50);assertThat(Files.readAllBytes(dest)).containsExactly(payload);
   assertThat(service.get().database().history().latest("http-metadata",10)).hasSize(1).allSatisfy(row->{assertThat(row.input()).isEmpty();assertThat(row.output()).isEmpty();assertThat(row.summary()).doesNotContain(url,"synthetic-body","synthetic-proxy-secret");});
  }finally{server.stop(0);if(view.get()!=null)FxSupport.run(()->view.get().close());if(service.get()!=null)FxSupport.run(()->service.get().close());}
 }
 private static void waitFx(java.util.function.BooleanSupplier check)throws Exception{var ready=new AtomicBoolean();long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(10);while(System.nanoTime()<deadline){FxSupport.run(()->ready.set(check.getAsBoolean()));if(ready.get())return;Thread.sleep(40);}throw new AssertionError("not ready");}
 @Test void actualNativeSendShowsServerErrorBodyAndEditsCancelOldResult()throws Exception{
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);var hit=new AtomicInteger();
  server.createContext("/fixture",e->{hit.incrementAndGet();e.getResponseHeaders().set("Content-Type","text/plain; charset=UTF-8");e.getResponseHeaders().add("Set-Cookie","fixture=1");byte[] data="Actual synthetic response".getBytes(StandardCharsets.UTF_8);e.sendResponseHeaders(418,data.length);try(var o=e.getResponseBody()){o.write(data);}});server.start();
  var service=new AtomicReference<AppServices>();var view=new AtomicReference<HttpView>();String url="http://127.0.0.1:"+server.getAddress().getPort()+"/fixture?token=test-only-url-sentinel";
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));service.set(svc);var v=(HttpView)svc.session(ToolId.HTTP).view();view.set(v);new Scene(v,860,720);v.applyCss();v.layout();((TextField)v.lookup("#http-url")).setText(url);assertThat(hit.get()).isZero();((Button)v.lookup("#http-send")).fire();});
   var ready=new AtomicBoolean();for(int i=0;i<250&&!ready.get();i++){FxSupport.run(()->ready.set(((TextArea)view.get().lookup("#http-response")).getText().contains("Actual synthetic response")));if(!ready.get())Thread.sleep(20);}assertThat(ready.get()).isTrue();assertThat(hit.get()).isEqualTo(1);
   FxSupport.run(()->{var v=view.get();((Button)v.lookup("#http-send")).fire();((TextField)v.lookup("#http-url")).setText("https://example.invalid");});Thread.sleep(250);FxSupport.run(()->assertThat(((TextArea)view.get().lookup("#http-response")).getText()).isEmpty());
  }finally{server.stop(0);if(service.get()!=null)FxSupport.run(()->service.get().close());}
  try(var files=Files.walk(profile)){for(Path file:files.filter(Files::isRegularFile).toList())if(Files.size(file)<16000000){String text=new String(Files.readAllBytes(file),StandardCharsets.ISO_8859_1);assertThat(text).doesNotContain("test-only-url-sentinel","Actual synthetic response");}}
 }
}

package com.rememberber.mootool.nextfx.domain.http;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.io.*;
import java.util.*;
import java.util.concurrent.atomic.*;
import java.util.zip.GZIPOutputStream;
import static org.assertj.core.api.Assertions.*;
import static com.rememberber.mootool.nextfx.domain.http.HttpEngine.*;
class HttpEngineTest {
 static Request request(Method method,String url,List<Row> params,List<Row> headers,List<Row> cookies,String body,int timeout,boolean redirects){return new Request(method,url,params,headers,cookies,body,"application/json",timeout,redirects,Proxy.direct());}
 static Row row(String a,String b){return new Row(true,a,b);}
 static void write(com.sun.net.httpserver.HttpExchange e,int status,byte[] data)throws IOException{e.getResponseHeaders().set("Content-Type","text/plain; charset=UTF-8");e.sendResponseHeaders(status,data.length);try(var o=e.getResponseBody()){o.write(data);}}
 @Test void duplicateQueryFormsCookiesStatusAndStrictHeaders()throws Exception{
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
  server.createContext("/echo",e->{String body=new String(e.getRequestBody().readAllBytes(),StandardCharsets.UTF_8);String response=e.getRequestMethod()+"|"+e.getRequestURI().getRawQuery()+"|"+body+"|"+e.getRequestHeaders().get("X-Example")+"|"+e.getRequestHeaders().getFirst("Cookie");e.getResponseHeaders().add("Set-Cookie","a=1");e.getResponseHeaders().add("Set-Cookie","b=2");write(e,422,response.getBytes(StandardCharsets.UTF_8));});server.start();
  try{String base="http://127.0.0.1:"+server.getAddress().getPort()+"/echo?existing=1";var params=List.of(row("q","one"),row("q","two words"),new Row(false,"ignored","x"));var headers=List.of(row("X-Example","a"),row("X-Example","b"));var cookies=List.of(row("session","synthetic"));
   var get=send(request(Method.GET,base,params,headers,cookies,"ignored-body",5,false),()->false);assertThat(get.status()).isEqualTo(422);assertThat(get.text()).contains("GET|existing=1&q=one&q=two+words||","a, b","session=synthetic");assertThat(get.headers().get("set-cookie")).containsExactly("a=1","b=2");
   var post=send(request(Method.POST,base,params,headers,cookies,"",5,false),()->false);assertThat(post.text()).contains("POST|existing=1|q=one&q=two+words|");
   var json=send(request(Method.PATCH,base,params,headers,List.of(),"{\"local\":true}",5,false),()->false);assertThat(json.text()).contains("PATCH|existing=1|{\"local\":true}|");
   for(Row invalid:List.of(row("Host","evil.invalid"),row("X-Test","x\r\nCookie: bad"),row("Connection","close")))assertThatThrownBy(()->prepare(request(Method.GET,base,List.of(),List.of(invalid),List.of(),"",5,false))).isInstanceOf(HttpFailure.class);
   assertThatThrownBy(()->uri("http://user:secret@127.0.0.1/")).isInstanceOf(HttpFailure.class);
  }finally{server.stop(0);}
 }
 @Test void sameOriginRedirectNeverLeaksCredentialsAndDoesNotRepeatPost()throws Exception{
  var source=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);var third=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);AtomicInteger externalHits=new AtomicInteger();
  third.createContext("/",e->{externalHits.incrementAndGet();write(e,200,"wrong".getBytes());});
  source.createContext("/same",e->{e.getResponseHeaders().set("Location","/final");e.sendResponseHeaders(302,-1);e.close();});
  source.createContext("/external",e->{e.getResponseHeaders().set("Location","http://127.0.0.1:"+third.getAddress().getPort()+"/");e.sendResponseHeaders(302,-1);e.close();});
  source.createContext("/final",e->write(e,200,e.getRequestHeaders().getFirst("Authorization").getBytes()));
  source.start();third.start();String base="http://127.0.0.1:"+source.getAddress().getPort();
  try{
   var creds=List.of(row("Authorization","Bearer test-only"));var a=send(request(Method.GET,base+"/same",List.of(),creds,List.of(),"",5,true),()->false);assertThat(a.text()).isEqualTo("Bearer test-only");assertThat(a.redirects()).isEqualTo(1);
   var b=send(request(Method.GET,base+"/external",List.of(),creds,List.of(),"",5,true),()->false);assertThat(b.status()).isEqualTo(302);assertThat(b.notice()).isEqualTo("cross-origin");assertThat(externalHits).hasValue(0);
   var c=send(request(Method.POST,base+"/same",List.of(),creds,List.of(),"body",5,true),()->false);assertThat(c.status()).isEqualTo(302);assertThat(c.notice()).isEqualTo("method-redirect");
  }finally{source.stop(0);third.stop(0);}
 }
 @Test void binaryGzipBoundsTimeoutAndCancellationAreReal()throws Exception{
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.setExecutor(java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor());
  server.createContext("/gzip",e->{var data=new ByteArrayOutputStream();try(var gzip=new GZIPOutputStream(data)){gzip.write("hello".getBytes());}e.getResponseHeaders().set("Content-Encoding","gzip");write(e,200,data.toByteArray());});
  server.createContext("/limit",e->{var data=new ByteArrayOutputStream();try(var gzip=new GZIPOutputStream(data)){gzip.write(new byte[MAX_RESPONSE+1]);}e.getResponseHeaders().set("Content-Encoding","gzip");write(e,200,data.toByteArray());});
  server.createContext("/binary",e->{e.getResponseHeaders().set("Content-Type","application/octet-stream");e.sendResponseHeaders(200,3);try(var o=e.getResponseBody()){o.write(new byte[]{1,2,(byte)255});}});
  server.createContext("/slow",e->{try{e.getResponseHeaders().set("Content-Type","text/plain");e.sendResponseHeaders(200,0);e.getResponseBody().write('x');e.getResponseBody().flush();Thread.sleep(2000);e.close();}catch(Exception ignored){}});
  server.start();String base="http://127.0.0.1:"+server.getAddress().getPort();
  try{
    assertThat(send(request(Method.GET,base+"/gzip",List.of(),List.of(),List.of(),"",5,false),()->false).text()).isEqualTo("hello");
    assertThatThrownBy(()->send(request(Method.GET,base+"/limit",List.of(),List.of(),List.of(),"",5,false),()->false)).hasMessage("response-limit");
    var binary=send(request(Method.GET,base+"/binary",List.of(),List.of(),List.of(),"",5,false),()->false);assertThat(binary.binary()).isTrue();assertThat(binary.body()).containsExactly((byte)1,(byte)2,(byte)255);
    assertThatThrownBy(()->send(request(Method.GET,base+"/slow",List.of(),List.of(),List.of(),"",1,false),()->false)).hasMessage("timeout");
    long start=System.nanoTime();assertThatThrownBy(()->send(request(Method.GET,base+"/slow",List.of(),List.of(),List.of(),"",5,false),()->System.nanoTime()-start>200_000_000)).hasMessage("cancelled");
  }finally{server.stop(0);}
 }
}

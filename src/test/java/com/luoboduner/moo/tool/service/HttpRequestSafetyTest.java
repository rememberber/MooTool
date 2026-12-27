package com.luoboduner.moo.tool.service;
import org.junit.jupiter.api.*;
import com.sun.net.httpserver.HttpServer;
import okhttp3.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;

class HttpRequestSafetyTest {
    HttpServer server;
    String origin;
    @BeforeEach void start() throws Exception {
        server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        origin="http://127.0.0.1:"+server.getAddress().getPort();
        server.createContext("/error",ex->{byte[] data="error body".getBytes();ex.getResponseHeaders().add("Set-Cookie","sid=test");ex.sendResponseHeaders(422,data.length);try(var out=ex.getResponseBody()){out.write(data);}});
        server.createContext("/big",ex->{byte[] data=new byte[HttpMsgSender.MAX_RESPONSE_BYTES+10];Arrays.fill(data,(byte)'a');ex.sendResponseHeaders(200,data.length);try(var out=ex.getResponseBody()){out.write(data);}});
        server.createContext("/slow",ex->{try{Thread.sleep(3000);}catch(InterruptedException ignored){}finally{ex.close();}});
        server.createContext("/redirect",ex->{ex.getResponseHeaders().add("Location","/error");ex.sendResponseHeaders(302,-1);ex.close();});
        server.start();
    }
    @AfterEach void stop(){server.stop(0);}
    HttpMsgSender sender(String path, int timeout){return new HttpMsgSender(new Request.Builder().url(origin+path).build(),new OkHttpClient.Builder().callTimeout(timeout,TimeUnit.MILLISECONDS).build());}
    @Test void non2xxBodyAndMetadata(){var r=sender("/error",3000).send();assertEquals(422,r.getStatusCode());assertFalse(r.isSuccess());assertEquals("error body",r.getBody());assertEquals("sid=test",r.getCookies());assertEquals(10,r.getReceivedBytes());}
    @Test void boundedPreview(){var r=sender("/big",3000).send();assertTrue(r.isTruncated());assertEquals(HttpMsgSender.MAX_RESPONSE_BYTES,r.getBody().length());}
    @Test void cancellationAndTimeout() throws Exception {var s=sender("/slow",5000);try(var pool=Executors.newVirtualThreadPerTaskExecutor()){var f=pool.submit(s::send);Thread.sleep(100);s.cancel();assertTrue(f.get(2,TimeUnit.SECONDS).isCancelled());}var r=sender("/slow",100).send();assertFalse(r.isSuccess());assertFalse(r.isCancelled());assertEquals("Timeout",r.getInfo());assertTrue(r.getElapsedMs()<2000);}
    @Test void immutableEnvironmentCurlAndPrivacy(){var fields=new ArrayList<HttpMsgMaker.Field>();fields.add(new HttpMsgMaker.Field("x","${TOKEN}"));var snap=new HttpMsgMaker.Snapshot("GET",origin+"/error","", "text/plain",fields,List.of(),List.of());fields.clear();assertEquals("secret",snap.request(Map.of("TOKEN","secret")).url().queryParameter("x"));assertThrows(IllegalArgumentException.class,()->snap.request(Map.of()));assertTrue(snap.curl().contains("${TOKEN}"));assertEquals(origin+"/",HttpHistoryPrivacy.safeUrl(origin+"/secret?token=abc"));}
    @Test void redirectsAndProxyAreExplicit() throws Exception{
        var base=new OkHttpClient.Builder().build();
        var direct=HttpMsgSender.withOptions(base,Proxy.NO_PROXY,false);
        var request=new Request.Builder().url(origin+"/redirect").build();
        assertEquals(302,new HttpMsgSender(request,direct).send().getStatusCode());
        assertEquals(422,new HttpMsgSender(request,HttpMsgSender.withOptions(base,Proxy.NO_PROXY,true)).send().getStatusCode());
        HttpServer proxy=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var requests=new java.util.concurrent.atomic.AtomicInteger();
        proxy.createContext("/",ex->{requests.incrementAndGet();byte[] bytes="proxy".getBytes();ex.sendResponseHeaders(200,bytes.length);try(var out=ex.getResponseBody()){out.write(bytes);}});
        proxy.start();
        try{
            var configured=new Proxy(Proxy.Type.HTTP,new InetSocketAddress("127.0.0.1",proxy.getAddress().getPort()));
            var proxied=HttpMsgSender.withOptions(base,configured,false);
            assertEquals("proxy",new HttpMsgSender(request,proxied).send().getBody());
            assertEquals(1,requests.get());
            server.createContext("/foreign",ex->{ex.getResponseHeaders().add("Location","http://127.0.0.1:"+proxy.getAddress().getPort()+"/");ex.sendResponseHeaders(302,-1);ex.close();});
            var cross=new Request.Builder().url(origin+"/foreign").header("X-API-Key","secret").build();
            var blocked=new HttpMsgSender(cross,HttpMsgSender.withOptions(base,Proxy.NO_PROXY,true)).send();
            assertFalse(blocked.isSuccess());assertEquals(1,requests.get(),"cross-origin target must not be contacted");
        }finally{proxy.stop(0);}
    }
    @Test void historyMetadataNeverRetainsRequestOrResponseSecrets(){
        var snap=new HttpMsgMaker.Snapshot("POST",origin+"/secret?key=token","raw secret","text/plain",List.of(),List.of(new HttpMsgMaker.Field("Authorization","secret")),List.of(new HttpMsgMaker.Field("cookie","secret")));
        var response=new HttpSendResult();response.setStatusCode(401);response.setElapsedMs(23);response.setBody("response secret");response.setHeaders("secret");response.setCookies("secret");
        var row=HttpHistoryPrivacy.metadata(42,snap,response);
        assertEquals(42,row.getRequestId());assertEquals(origin+"/",row.getUrl());assertEquals("[]",row.getHeaders());assertEquals("",row.getBody());assertEquals("",row.getResponseBody());assertEquals("",row.getResponseHeaders());assertEquals("",row.getResponseCookies());assertEquals("401",row.getStatus());assertEquals(23,row.getCostTime());
    }
}

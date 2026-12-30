package com.rememberber.mootool.next.compose.domain
import com.rememberber.mootool.next.compose.sessions.HttpSession
import com.rememberber.mootool.next.compose.storage.HistoryPrivacy
import com.rememberber.mootool.next.compose.model.HistoryRecord
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*
class HttpTransportPrivacyP5Test {
 @Test fun crossOriginAndWriteRedirectNotFollowedAndExactBody(){
  val a=HttpServer.create(InetSocketAddress("127.0.0.1",0),0)
  val b=HttpServer.create(InetSocketAddress("127.0.0.1",0),0)
  val other=AtomicInteger();val same=AtomicInteger()
  b.createContext("/steal"){e->other.incrementAndGet();e.sendResponseHeaders(200,0);e.close()}
  a.createContext("/cross"){e->e.responseHeaders.add("Location","http://127.0.0.1:${b.address.port}/steal");e.sendResponseHeaders(302,-1);e.close()}
  a.createContext("/write"){e->e.responseHeaders.add("Location","/same");e.sendResponseHeaders(307,-1);e.close()}
  val raw="{\"hello\":\"中文\"}\n".encodeToByteArray()
  a.createContext("/same"){e->same.incrementAndGet();e.responseHeaders.add("Content-Type","application/json; charset=utf-8");e.sendResponseHeaders(200,raw.size.toLong());e.responseBody.write(raw);e.close()}
  a.createContext("/redir"){e->e.responseHeaders.add("Location","/same");e.sendResponseHeaders(302,-1);e.close()}
  a.start();b.start()
  try{
   val origin="http://127.0.0.1:${a.address.port}"
   val draft=HttpEngine.emptyDraft().copy(url="$origin/cross",headers=listOf(HttpEngine.pair("Authorization","Bearer synthetic"),HttpEngine.pair("X-Secret","fixture")),cookies=listOf(HttpEngine.cookie("token","synthetic")))
   assertEquals(302,HttpEngine.send(draft,"cross",5000).status);assertEquals(0,other.get())
   assertEquals(307,HttpEngine.send(draft.copy(url="$origin/write",method=HttpMethod.POST,body="fixture"),"write",5000).status);assertEquals(0,same.get())
   val response=HttpEngine.send(draft.copy(url="$origin/redir"),"same",5000)
   assertEquals(200,response.status);assertContentEquals(raw,HttpEngine.downloadBytes(response));assertEquals(1,same.get())
   val canceled=HttpEngine.send(draft.copy(url="$origin/same"),"cancelled",5000,cancelled={true});assertEquals(HttpErrorCode.ABORTED,canceled.errorCode);assertEquals(1,same.get())
   val invalid=HttpEngine.send(draft.copy(url="$origin/same",headers=listOf(HttpEngine.pair("Proxy-Authorization","secret"))),"invalid",5000)
   assertEquals(HttpErrorCode.INVALID_REQUEST,invalid.errorCode);assertEquals(1,same.get())
  }finally{a.stop(0);b.stop(0)}
 }
 @Test fun preferencesAndMetadataHistoryNeverRetainRequestContents(){
  val s=HttpSession();s.url="https://example.invalid/private?token=synthetic";s.name="secret-title";s.headers=listOf(HttpEngine.pair("Authorization","synthetic"));s.cookies=listOf(HttpEngine.cookie("sid","synthetic"));s.body="secret";s.applyBodyToEditor();s.method=HttpMethod.POST
  val persisted=s.privatePersistenceSnapshot()
  assertEquals("",persisted.url);assertEquals("",persisted.name);assertEquals("",persisted.body);assertTrue(persisted.headers.isEmpty()&&persisted.cookies.isEmpty());assertEquals("POST",persisted.method)
  val record=HistoryRecord(toolId="http",operation="GET",summary="GET 200",input=HistoryPrivacy.REDACTED,output=HistoryPrivacy.REDACTED,createdAt="")
  HttpHistoryRestore.apply(s,record);assertEquals("https://example.invalid/private?token=synthetic",s.url);assertEquals(HttpMethod.GET,s.method)
 }
}

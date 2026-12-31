package com.rememberber.mootool.next.compose.domain
import com.sun.net.httpserver.HttpServer
import com.fasterxml.jackson.databind.ObjectMapper
import java.net.InetSocketAddress
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.*
class OfficialTranslationTest {
 @Test fun googleAndAzureOfficialProtocolNoFallbackAndLiteralChunks(){
  val server=HttpServer.create(InetSocketAddress("127.0.0.1",0),0);val g=AtomicInteger();val a=AtomicInteger();val mapper=ObjectMapper()
  server.createContext("/google"){e->
   assertEquals("synthetic-key",e.requestHeaders.getFirst("X-goog-api-key"))
   assertFalse(e.requestURI.toString().contains("synthetic-key"));val q=mapper.readTree(e.requestBody.readBytes()).path("q").asText()
   g.incrementAndGet();val body=mapper.createObjectNode().apply{putObject("data").putArray("translations").addObject().put("translatedText",q)}.toString().encodeToByteArray()
   e.sendResponseHeaders(200,body.size.toLong());e.responseBody.write(body);e.close()
  }
  server.createContext("/azure"){e->
   assertEquals("synthetic-key",e.requestHeaders.getFirst("Ocp-Apim-Subscription-Key"));assertEquals("testregion",e.requestHeaders.getFirst("Ocp-Apim-Subscription-Region"));assertTrue(e.requestURI.rawQuery.contains("api-version=3.0"))
   val q=mapper.readTree(e.requestBody.readBytes()).path(0).path("Text").asText();a.incrementAndGet()
   val out=mapper.createArrayNode().apply{addObject().putArray("translations").addObject().put("text",q)}.toString().encodeToByteArray()
   e.sendResponseHeaders(200,out.size.toLong());e.responseBody.write(out);e.close()
  }
  server.createContext("/fail"){e->e.sendResponseHeaders(500,-1);e.close()};server.start()
  try{
   val origin="http://127.0.0.1:${server.address.port}";val ep=OfficialTranslation.Endpoints("$origin/google","$origin/azure");val text="x".repeat(1799)+"😀中文"
   val input=TranslationInput("g",text,"auto","en")
   val auth=OfficialTranslation.Credential("synthetic-key","testregion")
   val rg=OfficialTranslation.execute(input,auth,HttpProxyConfig(),{false},ep);assertTrue(rg.ok);assertEquals(text,rg.text);assertEquals(2,g.get());assertEquals(0,a.get())
   val ra=OfficialTranslation.execute(input.copy(requestId="a",preferredProvider=TranslationProvider.Bing),auth,HttpProxyConfig(),{false},ep);assertTrue(ra.ok);assertEquals(text,ra.text);assertEquals(2,a.get())
   val bad=OfficialTranslation.execute(input.copy(requestId="bad"),auth,HttpProxyConfig(),{false},ep.copy(google="$origin/fail"));assertFalse(bad.ok);assertEquals(2,a.get())
   assertEquals(TranslationErrorCode.ABORTED,OfficialTranslation.execute(input.copy(requestId="stop"),auth,HttpProxyConfig(),{true},ep).errorCode)
   assertFalse(TranslationEngine.translate(input).ok)
  }finally{server.stop(0)}
 }
}

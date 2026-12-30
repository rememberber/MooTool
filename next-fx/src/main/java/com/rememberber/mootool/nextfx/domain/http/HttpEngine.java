package com.rememberber.mootool.nextfx.domain.http;

import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.nio.charset.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.Flow;
import java.util.function.BooleanSupplier;
import java.util.zip.GZIPInputStream;

public final class HttpEngine {
 private HttpEngine(){}
 public static final int MAX_BODY=2*1024*1024,MAX_RESPONSE=10*1024*1024;
 public enum Method { GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS }
 public enum ProxyMode { DIRECT,SYSTEM,HTTP }
 public record Row(boolean enabled,String name,String value){public Row{Objects.requireNonNull(name);Objects.requireNonNull(value);}}
 public record Proxy(ProxyMode mode,String host,int port,String user,String password){
  public Proxy{Objects.requireNonNull(mode);if(mode==ProxyMode.HTTP&&(!validHost(host)||port<1||port>65535||user==null||password==null||user.length()>256||password.length()>1024||hasControls(user)||hasControls(password)))throw error("proxy");}
  public static Proxy direct(){return new Proxy(ProxyMode.DIRECT,"",0,"","");}
 }
 public record Request(Method method,String url,List<Row> params,List<Row> headers,List<Row> cookies,String body,String mime,int timeoutSeconds,boolean followSameOrigin,Proxy proxy){
  public Request{Objects.requireNonNull(method);Objects.requireNonNull(url);Objects.requireNonNull(body);Objects.requireNonNull(mime);Objects.requireNonNull(proxy);params=List.copyOf(params);headers=List.copyOf(headers);cookies=List.copyOf(cookies);if(timeoutSeconds<1||timeoutSeconds>120||params.size()>128||headers.size()>128||cookies.size()>128||body.length()>MAX_BODY)throw error("limit");}
 }
 public record Prepared(URI uri,Method method,List<Row> headers,byte[] body){}
 public record Response(int status,URI uri,Map<String,List<String>> headers,byte[] body,String text,boolean binary,int redirects,long millis,String notice){
  public Response{headers=Map.copyOf(headers);body=body.clone();}
  @Override public byte[] body(){return body.clone();}
 }
 public static final class HttpFailure extends RuntimeException{
  public final String code;HttpFailure(String code){super(code);this.code=code;}
 }
 private static HttpFailure error(String code){return new HttpFailure(code);}
 private static boolean hasControls(String s){return s.chars().anyMatch(c->c<32||c==127);}
 private static boolean validHost(String host){if(host==null||host.length()>253||host.isBlank()||hasControls(host))return false;try{com.rememberber.mootool.nextfx.domain.network.NetworkEngine.host(host);return true;}catch(RuntimeException e){return false;}}
 public static URI uri(String url){
  if(url.length()>8192||hasControls(url)||!url.equals(url.strip()))throw error("url");
  try{
   URI u=URI.create(url);if(!("http".equalsIgnoreCase(u.getScheme())||"https".equalsIgnoreCase(u.getScheme()))||u.getHost()==null||u.getRawUserInfo()!=null||u.getRawFragment()!=null||u.getPort()>65535||u.getPort()==0)throw error("url");
   return u;
  }catch(IllegalArgumentException e){throw error("url");}
 }
 private static String form(List<Row> rows){
  StringJoiner join=new StringJoiner("&");int bytes=0;
  for(Row r:rows)if(r.enabled()){
   if(r.name().length()>4096||r.value().length()>65536)throw error("limit");
   strictUtf8(r.name());strictUtf8(r.value());String s=URLEncoder.encode(r.name(),StandardCharsets.UTF_8)+"="+URLEncoder.encode(r.value(),StandardCharsets.UTF_8);bytes+=s.length();if(bytes>MAX_BODY)throw error("limit");join.add(s);
  }
  return join.toString();
 }
 private static byte[] strictUtf8(String text){
  try{var b=StandardCharsets.UTF_8.newEncoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).encode(java.nio.CharBuffer.wrap(text));if(b.remaining()>MAX_BODY)throw error("limit");byte[] bytes=new byte[b.remaining()];b.get(bytes);return bytes;}catch(CharacterCodingException e){throw error("encoding");}
 }
 private static boolean token(String s){return !s.isEmpty()&&s.length()<=256&&s.matches("[!#$%&'*+.^_`|~0-9A-Za-z-]+");}
 private static final Set<String> RESTRICTED=Set.of("connection","content-length","expect","host","upgrade","transfer-encoding","proxy-connection","proxy-authorization","te","trailer","accept-encoding");
 public static Prepared prepare(Request r){
  URI u=uri(r.url());String params=form(r.params());boolean query=r.method()==Method.GET||r.method()==Method.HEAD||r.method()==Method.OPTIONS;
  byte[] body=new byte[0];String type="";
  if(query&&!params.isEmpty()){
   String raw=u.toASCIIString();raw+=(u.getRawQuery()==null?"?":u.getRawQuery().isEmpty()?"":"&")+params;
   if(raw.length()>8192)throw error("limit");u=uri(raw);
  }else if(!query){
   if(!r.body().isEmpty()){body=strictUtf8(r.body());type=r.mime();}
   else if(!params.isEmpty()){body=params.getBytes(StandardCharsets.UTF_8);type="application/x-www-form-urlencoded";}
  }
  if(body.length>MAX_BODY)throw error("limit");
  List<Row> headers=new ArrayList<>();boolean suppliedType=false,suppliedCookie=false;int total=0;
  for(Row row:r.headers())if(row.enabled()){
   String name=row.name(),value=row.value();String lower=name.toLowerCase(Locale.ROOT);
   if(!token(name)||value.length()>8192||hasControls(value)||RESTRICTED.contains(lower)||value.chars().anyMatch(c->c>255))throw error("header");
   total+=name.length()+value.length();if(total>65536)throw error("limit");
   if(lower.equals("content-type")){if(suppliedType)throw error("header");suppliedType=true;}
   if(lower.equals("cookie"))suppliedCookie=true;
   headers.add(row);
  }
  StringJoiner cookie=new StringJoiner("; ");
  for(Row row:r.cookies())if(row.enabled()){
   if(!token(row.name())||row.value().length()>4096||!row.value().chars().allMatch(c->c>=0x21&&c<=0x7e&&c!='"'&&c!=','&&c!=';'&&c!='\\'))throw error("cookie");
   cookie.add(row.name()+"="+row.value());
  }
  if(cookie.length()>8192)throw error("limit");
  if(cookie.length()>0){if(suppliedCookie)throw error("cookie");headers.add(new Row(true,"Cookie",cookie.toString()));}
  if(!type.isBlank()&&!suppliedType){if(type.length()>128||hasControls(type)||!type.matches("[A-Za-z0-9!#$&^_.+-]+/[A-Za-z0-9!#$&^_.+-]+"))throw error("header");headers.add(new Row(true,"Content-Type",type+(type.startsWith("text/")?"; charset=UTF-8":"")));}
  // Force no transparent decompression, then retain explicit encoded bytes if a server still sends a coding.
  headers.add(new Row(true,"Accept-Encoding","identity"));
  return new Prepared(u,r.method(),List.copyOf(headers),body);
 }
 private static HttpClient client(Proxy config){
  var builder=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).version(HttpClient.Version.HTTP_1_1);
  if(config.mode()==ProxyMode.DIRECT)builder.proxy(ProxySelector.of(null));
  if(config.mode()==ProxyMode.SYSTEM){var p=ProxySelector.getDefault();builder.proxy(p==null?ProxySelector.of(null):p);}
  if(config.mode()==ProxyMode.HTTP){
    builder.proxy(ProxySelector.of(InetSocketAddress.createUnresolved(config.host(),config.port())));
    if(!config.user().isBlank())builder.authenticator(new Authenticator(){
      @Override protected PasswordAuthentication getPasswordAuthentication(){
       if(getRequestorType()==RequestorType.PROXY&&config.host().equalsIgnoreCase(getRequestingHost())&&config.port()==getRequestingPort())return new PasswordAuthentication(config.user(),config.password().toCharArray());
       return null;
      }});
  }
  return builder.build();
 }
 private static int port(URI u){return u.getPort()<0?("https".equalsIgnoreCase(u.getScheme())?443:80):u.getPort();}
 private static boolean sameOrigin(URI a,URI b){return a.getScheme().equalsIgnoreCase(b.getScheme())&&a.getHost().equalsIgnoreCase(b.getHost())&&port(a)==port(b);}
 private static boolean redirect(int status){return Set.of(301,302,303,307,308).contains(status);}
 private static void check(BooleanSupplier canceled,long deadline){if(canceled.getAsBoolean()||Thread.currentThread().isInterrupted())throw error("cancelled");if(System.nanoTime()>=deadline)throw error("timeout");}
 public static Response send(Request request,BooleanSupplier cancelled){
  Prepared prepared=prepare(request);long start=System.nanoTime(),deadline=start+TimeUnit.SECONDS.toNanos(request.timeoutSeconds());check(cancelled,deadline);
  HttpClient client=client(request.proxy());URI url=prepared.uri();int redirects=0;CompletableFuture<HttpResponse<byte[]>> active=null;
  try{
   for(;;){
    check(cancelled,deadline);HttpRequest.Builder builder=HttpRequest.newBuilder(url).timeout(Duration.ofNanos(Math.max(1,deadline-System.nanoTime())));
    for(Row h:prepared.headers())builder.header(h.name(),h.value());
    HttpRequest.BodyPublisher payload=prepared.body().length==0?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofByteArray(prepared.body());
    HttpRequest message=builder.method(prepared.method().name(),payload).build();
    active=client.sendAsync(message,info->new LimitedBody(MAX_RESPONSE));
    HttpResponse<byte[]> response;
    for(;;){check(cancelled,deadline);try{response=active.get(50,TimeUnit.MILLISECONDS);break;}catch(TimeoutException ignored){}}
    String notice="";
    if(redirect(response.statusCode())&&request.followSameOrigin()&&response.headers().firstValue("location").isPresent()){
      try{URI next=uri(url.resolve(response.headers().firstValue("location").get()).toString());if(!sameOrigin(url,next))notice="cross-origin";else if(prepared.method()!=Method.GET&&prepared.method()!=Method.HEAD)notice="method-redirect";else if(redirects>=5)notice="redirect-limit";else{url=next;redirects++;continue;}}catch(HttpFailure e){notice="invalid-redirect";}
    }
    byte[] body=response.body();String coding=response.headers().firstValue("content-encoding").orElse("identity").strip();boolean unknownCoding=false;
    if(coding.equalsIgnoreCase("gzip"))body=inflate(body,cancelled,deadline);
    else if(!coding.equalsIgnoreCase("identity")&&!coding.isEmpty()){unknownCoding=true;notice=notice.isEmpty()?"unsupported-encoding":notice;}
    String text=unknownCoding?null:decodeText(response.headers().firstValue("content-type").orElse(""),body);
    check(cancelled,deadline);
    return new Response(response.statusCode(),url,response.headers().map(),body,text,text==null,redirects,TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start),notice);
   }
  }catch(InterruptedException e){Thread.currentThread().interrupt();throw error("cancelled");}
  catch(ExecutionException e){Throwable c=e.getCause();while(c!=null){if(c instanceof HttpFailure failure)throw failure;if(c instanceof HttpTimeoutException)throw error("timeout");if(c instanceof javax.net.ssl.SSLException)throw error("tls");c=c.getCause();}throw error("network");}
  catch(IllegalArgumentException e){throw error("header");}
  finally{if(active!=null&&!active.isDone())active.cancel(true);client.shutdownNow();}
 }
 private static byte[] inflate(byte[] input,BooleanSupplier cancelled,long deadline){
  try(var stream=new GZIPInputStream(new ByteArrayInputStream(input));var bytes=new ByteArrayOutputStream()){
   byte[] chunk=new byte[65536];for(;;){check(cancelled,deadline);int n=stream.read(chunk);if(n<0)break;if(bytes.size()+n>MAX_RESPONSE)throw error("response-limit");bytes.write(chunk,0,n);}return bytes.toByteArray();
  }catch(IOException e){throw error("encoding");}
 }
 private static String decodeText(String type,byte[] data){
  String mime=type.split(";",2)[0].strip().toLowerCase(Locale.ROOT);if(data.length==0)return "";
  if(!(mime.startsWith("text/")||mime.contains("json")||mime.contains("xml")||mime.contains("javascript")||mime.equals("application/x-www-form-urlencoded")))return null;
  Charset charset=StandardCharsets.UTF_8;
  for(String s:type.split(";")){String p=s.strip();if(p.toLowerCase(Locale.ROOT).startsWith("charset=")){String name=p.substring(8).strip().replace("\"","");try{charset=Charset.forName(name);}catch(Exception e){return null;}}}
  try{return charset.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(data)).toString();}catch(CharacterCodingException e){return null;}
 }
 private static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]>{
  private final CompletableFuture<byte[]> body=new CompletableFuture<>();private final ByteArrayOutputStream out=new ByteArrayOutputStream();private final int max;private Flow.Subscription subscription;
  LimitedBody(int max){this.max=max;}
  @Override public CompletionStage<byte[]> getBody(){return body;}
  @Override public void onSubscribe(Flow.Subscription sub){if(subscription!=null){sub.cancel();return;}subscription=sub;sub.request(1);}
  @Override public void onNext(List<ByteBuffer> buffers){
   if(body.isDone())return;try{for(ByteBuffer buffer:buffers){int n=buffer.remaining();if(n>max-out.size())throw error("response-limit");byte[] data=new byte[n];buffer.get(data);out.writeBytes(data);}subscription.request(1);}
   catch(RuntimeException e){subscription.cancel();body.completeExceptionally(e);}
  }
  @Override public void onError(Throwable error){body.completeExceptionally(error);}
  @Override public void onComplete(){body.complete(out.toByteArray());}
 }
}

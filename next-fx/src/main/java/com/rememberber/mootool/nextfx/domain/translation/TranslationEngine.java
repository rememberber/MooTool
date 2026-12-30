package com.rememberber.mootool.nextfx.domain.translation;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.core.JsonParser;
import com.rememberber.mootool.nextfx.domain.http.HttpEngine;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/** Official authenticated REST endpoints; every request must follow an explicit user choice. */
public final class TranslationEngine {
 private TranslationEngine(){}
 public enum Provider { GOOGLE_CLOUD, MICROSOFT_AZURE }
 public enum Language { AUTO, EN, ZH_SIMPLIFIED, ZH_TRADITIONAL, JA, KO, FR, DE, ES, RU }
 public record Request(Provider provider,Language source,Language target,String text,String key,String region,HttpEngine.Proxy proxy,int timeoutSeconds){
  public Request(Provider provider,Language source,Language target,String text,String key,String region,HttpEngine.Proxy proxy){this(provider,source,target,text,key,region,proxy,15);}
  public Request{if(timeoutSeconds<1||timeoutSeconds>60)throw new IllegalArgumentException("timeout");}
 }
 public record Result(Provider provider,String text,int segments,long millis){}
 @FunctionalInterface interface Transport{HttpEngine.Response send(HttpEngine.Request request,BooleanSupplier cancelled);}
 private static final ObjectMapper JSON=new ObjectMapper().enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION).enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
 public static final int MAX_CHARS=20000,SEGMENT_CHARS=4000;
 public static String endpoint(Provider provider){return switch(provider){case GOOGLE_CLOUD->"https://translation.googleapis.com/language/translate/v2";case MICROSOFT_AZURE->"https://api.cognitive.microsofttranslator.com/translate";};}
 private static String language(Provider p,Language l){return switch(l){case AUTO->"";case ZH_SIMPLIFIED->p==Provider.GOOGLE_CLOUD?"zh-CN":"zh-Hans";case ZH_TRADITIONAL->p==Provider.GOOGLE_CLOUD?"zh-TW":"zh-Hant";default->l.name().toLowerCase(Locale.ROOT);};}
 static List<String> segments(String text){
  if(text==null||text.isBlank()||text.length()>MAX_CHARS||!StandardCharsets.UTF_8.newEncoder().canEncode(text))throw new IllegalArgumentException("text");
  List<String> parts=new ArrayList<>();int from=0;
  while(from<text.length()){int end=Math.min(text.length(),from+SEGMENT_CHARS);if(end<text.length()){
   int line=text.lastIndexOf('\n',end-1);if(line>=from+SEGMENT_CHARS/2)end=line+1;
   if(Character.isHighSurrogate(text.charAt(end-1)))end--;
  }parts.add(text.substring(from,end));from=end;}
  return List.copyOf(parts);
 }
 public static Result translate(Request input,BooleanSupplier cancelled){return translate(input,cancelled,HttpEngine::send);}
 static Result translate(Request input,BooleanSupplier cancelled,Transport transport){
  Objects.requireNonNull(input);Objects.requireNonNull(input.provider());Objects.requireNonNull(input.source());Objects.requireNonNull(input.target());
  if(input.target()==Language.AUTO||input.source()==input.target())throw new IllegalArgumentException("language");
  if(input.key()==null||input.key().isBlank()||input.key().length()>512||!input.key().matches("[!-~]+"))throw new IllegalArgumentException("key");
  String region=input.region()==null?"":input.region().strip();if(!region.isEmpty()&&!region.matches("[a-zA-Z0-9-]{1,80}"))throw new IllegalArgumentException("region");
  if(input.proxy()==null)throw new IllegalArgumentException("proxy");
  var parts=segments(input.text());long start=System.nanoTime(),deadline=start+TimeUnit.SECONDS.toNanos(input.timeoutSeconds());StringBuilder translated=new StringBuilder();
  for(String part:parts){
   if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");
   long remaining=deadline-System.nanoTime();if(remaining<=0)throw new IllegalArgumentException("timeout");
   var provider=input.provider();String source=language(provider,input.source()),target=language(provider,input.target());String url=endpoint(provider);
   List<HttpEngine.Row> headers=new ArrayList<>();String body;
   try{
    if(provider==Provider.GOOGLE_CLOUD){
     var data=JSON.createObjectNode();data.put("q",part);data.put("target",target);data.put("format","text");if(!source.isEmpty())data.put("source",source);body=JSON.writeValueAsString(data);headers.add(new HttpEngine.Row(true,"X-Goog-Api-Key",input.key()));
    }else{
     url+="?api-version=3.0&to="+target+(source.isEmpty()?"":"&from="+source)+"&textType=plain";
     body=JSON.writeValueAsString(List.of(Map.of("Text",part)));headers.add(new HttpEngine.Row(true,"Ocp-Apim-Subscription-Key",input.key()));if(!region.isEmpty())headers.add(new HttpEngine.Row(true,"Ocp-Apim-Subscription-Region",region));
    }
   }catch(Exception e){throw new IllegalArgumentException("request");}
   var response=transport.send(new HttpEngine.Request(HttpEngine.Method.POST,url,List.of(),headers,List.of(),body,"application/json",Math.max(1,(int)TimeUnit.NANOSECONDS.toSeconds(remaining)),false,input.proxy()),cancelled);
   if(cancelled.getAsBoolean())throw new IllegalArgumentException("cancelled");if(System.nanoTime()>deadline)throw new IllegalArgumentException("timeout");
   if(response.status()!=200)throw new IllegalArgumentException("http-"+response.status());
   if(response.body().length>1024*1024||response.text()==null)throw new IllegalArgumentException("response");
   try{
    JsonNode json=JSON.readTree(response.text());JsonNode result=provider==Provider.GOOGLE_CLOUD?json.path("data").path("translations").path(0).path("translatedText"):json.path(0).path("translations").path(0).path("text");
    if(!result.isTextual()||result.textValue().length()>MAX_CHARS*4)throw new IllegalArgumentException("response");
    // No HTML rendering or evaluation: provider returns plain text, shown literally.
    translated.append(result.textValue());if(translated.length()>MAX_CHARS*4)throw new IllegalArgumentException("response");
   }catch(Exception e){throw new IllegalArgumentException("response");}
  }
  return new Result(input.provider(),translated.toString(),parts.size(),TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start));
 }
}

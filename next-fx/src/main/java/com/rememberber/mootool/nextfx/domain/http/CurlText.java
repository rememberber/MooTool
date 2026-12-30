package com.rememberber.mootool.nextfx.domain.http;
import java.nio.charset.StandardCharsets;
import java.util.*;
import com.rememberber.mootool.nextfx.domain.http.HttpEngine.*;
/** Local cURL data parser only; never invokes a shell, opens @files or expands substitutions. */
public final class CurlText {
 private CurlText(){}
 private static IllegalArgumentException invalid(){return new IllegalArgumentException("curl");}
 private static List<String> tokens(String input){
  if(input==null||input.length()>HttpEngine.MAX_BODY+65536)throw invalid();
  List<String> out=new ArrayList<>();StringBuilder token=new StringBuilder();char quote=0;boolean started=false;
  for(int i=0;i<input.length();i++){
   char c=input.charAt(i);if(c==0||c=='\r')throw invalid();
   if(quote=='\''){if(c=='\'')quote=0;else token.append(c);continue;}
   if(c=='\\'){
    if(i+1==input.length())throw invalid();char next=input.charAt(++i);if(next=='\n')continue;
    if(quote=='"'&&"\\\"$`".indexOf(next)<0)token.append('\\');
    token.append(next);started=true;continue;
   }
   if(quote=='"'){if(c=='"')quote=0;else if(c=='$'||c=='`')throw invalid();else token.append(c);continue;}
   if(c=='\''||c=='"'){quote=c;started=true;continue;}
   if(Character.isWhitespace(c)){if(started){out.add(token.toString());token.setLength(0);started=false;}continue;}
   if(";|&<>`$()".indexOf(c)>=0)throw invalid();token.append(c);started=true;
  }
  if(quote!=0)throw invalid();if(started)out.add(token.toString());if(out.size()>512)throw invalid();return out;
 }
 public static Request parse(String text){
  List<String> words=tokens(text);if(words.isEmpty()||!words.getFirst().equals("curl"))throw invalid();
  String url=null;Method method=null;List<Row> headers=new ArrayList<>();List<String> data=new ArrayList<>(),cookies=new ArrayList<>();
  int timeout=30;boolean redirect=false,explicitBody=false;Proxy proxy=Proxy.direct();
  for(int i=1;i<words.size();i++){
   String w=words.get(i);
   if(w.equals("-L")||w.equals("--location")){redirect=true;continue;}
   if(w.equals("-I")||w.equals("--head")){if(method!=null&&method!=Method.HEAD)throw invalid();method=Method.HEAD;continue;}
   if(w.equals("-X")||w.equals("--request")){if(++i>=words.size()||method!=null)throw invalid();try{method=Method.valueOf(words.get(i).toUpperCase(Locale.ROOT));}catch(Exception e){throw invalid();}continue;}
   if(w.equals("-H")||w.equals("--header")){if(++i>=words.size())throw invalid();String value=words.get(i);int sep=value.indexOf(':');if(sep<=0)throw invalid();headers.add(new Row(true,value.substring(0,sep).strip(),value.substring(sep+1).stripLeading()));continue;}
   if(w.equals("-b")||w.equals("--cookie")){if(++i>=words.size())throw invalid();String value=words.get(i);if(value.startsWith("@")||!value.contains("="))throw invalid();cookies.add(value);continue;}
   if(w.equals("-d")||w.equals("--data")||w.equals("--data-raw")){
    if(++i>=words.size())throw invalid();String value=words.get(i);if(!w.equals("--data-raw")&&value.startsWith("@"))throw invalid();data.add(value);explicitBody=true;continue;
   }
   if(w.equals("--url")){if(++i>=words.size()||url!=null)throw invalid();url=words.get(i);continue;}
   if(w.equals("--max-time")){if(++i>=words.size())throw invalid();try{timeout=Integer.parseInt(words.get(i));}catch(Exception e){throw invalid();}continue;}
   if(w.equals("--noproxy")){if(++i>=words.size()||!words.get(i).equals("*"))throw invalid();continue;}
   if(w.startsWith("-")||url!=null)throw invalid();url=w;
  }
  if(url==null)throw invalid();
  if(!cookies.isEmpty())headers.add(new Row(true,"Cookie",String.join("; ",cookies)));
  if(method==null)method=explicitBody?Method.POST:Method.GET;
  // Empty explicit data cannot be silently confused with form/URL semantics.
  String body=String.join("&",data);if(explicitBody&&body.isEmpty())throw invalid();
  String mime=explicitBody?"application/x-www-form-urlencoded":"application/json";
  Request request=new Request(method,url,List.of(),headers,List.of(),body,mime,timeout,redirect,proxy);
  HttpEngine.prepare(request);return request;
 }
 private static String quote(String s){return "'"+s.replace("'","'\\''")+"'";}
 public static String export(Request request){
  if(request.proxy().mode()!=ProxyMode.DIRECT)throw invalid(); // curl proxy settings differ; never export proxy credentials
  Prepared p=HttpEngine.prepare(request);
  StringBuilder out=new StringBuilder("curl --noproxy '*' --max-time ").append(request.timeoutSeconds()).append(" -X ").append(p.method().name()).append(" --url ").append(quote(p.uri().toASCIIString()));
  if(request.followSameOrigin())throw invalid(); // do not export a broader redirect policy
  for(Row row:p.headers())if(!row.name().equalsIgnoreCase("Accept-Encoding"))out.append(" -H ").append(quote(row.name()+": "+row.value()));
  if(p.body().length>0)out.append(" --data-raw ").append(quote(new String(p.body(),StandardCharsets.UTF_8)));
  return out.toString();
 }
}

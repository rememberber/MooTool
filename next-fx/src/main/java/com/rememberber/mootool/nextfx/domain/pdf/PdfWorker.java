package com.rememberber.mootool.nextfx.domain.pdf;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.core.JsonParser;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
/** Private worker entrypoint; only private staged input-N.pdf and result.pdf are accessed. */
public final class PdfWorker {
 private PdfWorker(){}
 static final ObjectMapper JSON=new ObjectMapper().enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION).enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
 public enum Operation{SPLIT,MERGE,COMPRESS}
 public record Request(Operation operation,List<String> ranges,PdfPages.Mode mode,String custom,PdfCompressionEngine.Options options){}
 public record Result(boolean ok,String reason,long before,long after,int pages,Boolean targetMet,int rounds,int dpi,int quality,int changedImages,boolean output){}
 static Path input(Path stage,int i){return stage.resolve("input-"+i+".pdf");}
 public static void main(String[] args)throws Exception{
  Result result;
  try{
   if(args.length!=1||args[0].length()>32768)throw new IllegalArgumentException("worker");
   Path dir=Path.of(new String(Base64.getUrlDecoder().decode(args[0]),StandardCharsets.UTF_8));
   if(!dir.isAbsolute()||!Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("worker");
   byte[] json;try(var in=Files.newInputStream(dir.resolve("request.json"),LinkOption.NOFOLLOW_LINKS)){json=in.readNBytes(65537);}
   if(json.length>65536)throw new IllegalArgumentException("worker");
   var request=JSON.readValue(json,Request.class);
   result=execute(dir,request);
  }catch(Exception e){
   String reason=e instanceof IllegalArgumentException&&e.getMessage()!=null&&e.getMessage().matches("[a-z-]{1,40}")?e.getMessage():"pdf";
   result=new Result(false,reason,0,0,0,null,0,0,0,0,false);
  }
  System.out.write(JSON.writeValueAsBytes(result));System.out.flush();
 }
 private static Result execute(Path dir,Request request)throws Exception{
  if(request==null||request.operation()==null||request.ranges()==null||request.ranges().isEmpty()||request.ranges().size()>PdfPageEngine.MAX_BATCH)throw new IllegalArgumentException("batch");
  for(String r:request.ranges())if(r==null||r.length()>4096)throw new IllegalArgumentException("range");
  Path output=dir.resolve("result.pdf");long before=0;
  for(int i=0;i<request.ranges().size();i++){Path p=input(dir,i);if(!Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS))throw new IllegalArgumentException("file");before+=Files.size(p);if(before>PdfPageEngine.MAX_BYTES)throw new IllegalArgumentException("size");}
  if(request.operation()!=Operation.MERGE&&request.ranges().size()!=1)throw new IllegalArgumentException("batch");
  if(request.operation()==Operation.COMPRESS){
   if(request.options()==null)throw new IllegalArgumentException("input");var c=PdfCompressionEngine.compress(input(dir,0),output,request.options(),()->false);
   return new Result(true,c.reason(),c.beforeBytes(),c.afterBytes(),0,c.targetMet(),c.rounds(),c.dpi(),c.quality(),c.changedImages(),Files.exists(output,LinkOption.NOFOLLOW_LINKS));
  }
  PdfPageEngine.Output out;
  if(request.operation()==Operation.SPLIT){if(request.mode()==null||request.custom()==null||request.custom().length()>4096)throw new IllegalArgumentException("range");out=PdfPageEngine.split(input(dir,0),request.ranges().getFirst(),request.mode(),request.custom(),()->false);}
  else{List<PdfPageEngine.Input> inputs=new ArrayList<>();for(int i=0;i<request.ranges().size();i++)inputs.add(new PdfPageEngine.Input(input(dir,i),request.ranges().get(i)));out=PdfPageEngine.merge(inputs,()->false);}
  Files.write(output,out.bytes(),StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE);
  return new Result(true,"complete",before,out.bytes().length,out.pages(),null,0,0,0,0,true);
 }
}

package com.rememberber.mootool.nextfx.domain.image;
import jankovicsandras.imagetracer.ImageTracer;
import java.awt.image.BufferedImage;
import java.util.*;
/** Genuine SVG paths, not embedded raster. This method runs in the isolated vector worker. */
public final class ImageVectorizer {
 private ImageVectorizer(){}
 public enum Preset{POSTER,PHOTO,BW}
 public enum Detail{LOW,MEDIUM,HIGH}
 public record Options(Preset preset,int colors,Detail detail,int speckle){
  public Options{if(preset==null||detail==null||colors<2||colors>64||speckle<0||speckle>128)throw new IllegalArgumentException("vector");}
 }
 private static class Bin{long count,r,g,b,a;int red(){return (int)(r/count);}int green(){return (int)(g/count);}int blue(){return (int)(b/count);}}
 private record Box(List<Bin> bins){
  long count(){return bins.stream().mapToLong(v->v.count).sum();}
  int range(int c){var stats=bins.stream().mapToInt(v->channel(v,c)).summaryStatistics();return stats.getMax()-stats.getMin();}
  long score(){return count()*Math.max(range(0),Math.max(range(1),range(2)));}
  List<Box> split(){int c=range(1)>=range(0)&&range(1)>=range(2)?1:range(2)>=range(0)?2:0;bins.sort(Comparator.comparingInt(v->channel(v,c)));long half=count()/2,seen=0;int index=1;for(int i=0;i<bins.size()-1;i++){seen+=bins.get(i).count;index=i+1;if(seen>=half)break;}return List.of(new Box(new ArrayList<>(bins.subList(0,index))),new Box(new ArrayList<>(bins.subList(index,bins.size()))));}
  byte[] average(){long n=count(),r=0,g=0,b=0,a=0;for(var v:bins){r+=v.r;g+=v.g;b+=v.b;a+=v.a;}return color((int)(r/n),(int)(g/n),(int)(b/n),(int)(a/n));}
 }
 private static int channel(Bin b,int c){return c==0?b.red():c==1?b.green():b.blue();}
 private static byte[] color(int r,int g,int b,int a){return new byte[]{(byte)(r-128),(byte)(g-128),(byte)(b-128),(byte)(a-128)};}
 public static String vectorize(BufferedImage image,Options opts)throws Exception{
  int w=image.getWidth(),h=image.getHeight(),colors=opts.preset==Preset.BW?3:opts.colors;
  if((long)w*h>1_000_000L||(w+2L)*(h+2L)*colors>8_000_000L)throw new IllegalArgumentException("too-large");
  var hist=new Bin[32768];boolean transparent=false;
  for(int y=0;y<h;y++)for(int x=0;x<w;x++){int argb=image.getRGB(x,y),a=argb>>>24;if(a<16){transparent=true;continue;}
   int r=(argb>>>16)&255,g=(argb>>>8)&255,b=argb&255,i=(r>>3)<<10|(g>>3)<<5|(b>>3);
   Bin bin=hist[i];if(bin==null)hist[i]=bin=new Bin();bin.count++;bin.r+=r;bin.g+=g;bin.b+=b;bin.a+=a;}
  var palette=new ArrayList<byte[]>();
  if(opts.preset==Preset.BW){palette.add(color(0,0,0,255));palette.add(color(255,255,255,255));}
  else{
   List<Bin> bins=new ArrayList<>();for(Bin b:hist)if(b!=null)bins.add(b);var boxes=new ArrayList<Box>();if(!bins.isEmpty())boxes.add(new Box(bins));
   int max=Math.max(1,opts.colors-(transparent?1:0));
   while(boxes.size()<max){var best=boxes.stream().filter(b->b.bins.size()>1).max(Comparator.comparingLong(Box::score)).orElse(null);if(best==null)break;boxes.remove(best);boxes.addAll(best.split());}
   for(var b:boxes)palette.add(b.average());
  }
  if(transparent)palette.add(color(0,0,0,0));
  if(palette.size()<2)palette.add(color(255,255,255,0));
  var options=new HashMap<String,Float>();
  float threshold=opts.detail==Detail.LOW?2:opts.detail==Detail.HIGH?.5f:1;
  options.put("ltres",threshold);options.put("qtres",threshold);options.put("pathomit",(float)opts.speckle);
  options.put("colorsampling",0f);options.put("numberofcolors",(float)palette.size());options.put("mincolorratio",0f);
  options.put("colorquantcycles",opts.preset==Preset.PHOTO?4f:3f);options.put("scale",1f);
  options.put("simplifytolerance",opts.detail==Detail.LOW?1f:opts.detail==Detail.HIGH?0f:.25f);
  options.put("roundcoords",opts.detail==Detail.LOW?1f:opts.detail==Detail.HIGH?3f:2f);
  options.put("lcpr",0f);options.put("qcpr",0f);options.put("desc",0f);options.put("viewbox",1f);
  options.put("blurradius",opts.preset==Preset.PHOTO?1f:0f);options.put("blurdelta",20f);
  String svg=ImageTracer.imageToSVG(image,options,palette.toArray(byte[][]::new));
  if(svg.length()>8*1024*1024||!valid(svg))throw new IllegalArgumentException("vector");return svg;
 }
 public static boolean valid(String svg){String s=svg.toLowerCase(Locale.ROOT);return s.contains("<svg")&&s.contains("<path")&&!s.contains("<image")&&!s.contains("data:image/")&&!s.contains("<script")&&!s.contains("href=");}
}

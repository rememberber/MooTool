package com.rememberber.mootool.nextfx.domain.pdf;
import java.util.*;
/** Page numbers follow user token order; duplicate pages are included only once. */
public final class PdfPages {
 private PdfPages(){}
 public enum Mode{ALL,ODD,EVEN,CUSTOM}
 public static List<Integer> parse(String input,int pageCount){
  if(pageCount<1||pageCount>500||input==null||input.length()>4096)throw new IllegalArgumentException("range");
  var pages=new LinkedHashSet<Integer>();
  if(input.isBlank()){for(int i=1;i<=pageCount;i++)pages.add(i);return List.copyOf(pages);}
  String[] tokens=input.trim().split("[,，;；\\s]+");
  for(String tok:tokens){if(!tok.matches("[0-9]{1,3}(-[0-9]{1,3})?"))throw new IllegalArgumentException("range");
   String[] ends=tok.split("-");int a=Integer.parseInt(ends[0]),b=ends.length==1?a:Integer.parseInt(ends[1]);
   if(a<1||a>pageCount||b<1||b>pageCount||b<a)throw new IllegalArgumentException("range");
   for(int n=a;n<=b;n++)pages.add(n);
  }
  if(pages.isEmpty())throw new IllegalArgumentException("range");return List.copyOf(pages);
 }
 public static List<Integer> select(String candidates,Mode mode,String custom,int total){
  var pages=parse(candidates,total);Set<Integer> wanted=mode==Mode.CUSTOM?new HashSet<>(parse(custom,total)):Set.of();
  if(mode==Mode.CUSTOM&&custom.isBlank())throw new IllegalArgumentException("range");
  var result=pages.stream().filter(p->switch(mode){case ALL->true;case ODD->p%2==1;case EVEN->p%2==0;case CUSTOM->wanted.contains(p);}).toList();
  if(result.isEmpty())throw new IllegalArgumentException("range");return result;
 }
}

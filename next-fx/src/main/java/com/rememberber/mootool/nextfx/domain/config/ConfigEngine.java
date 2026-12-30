package com.rememberber.mootool.nextfx.domain.config;
import java.io.*;
import java.util.*;
import java.util.regex.*;
import org.snakeyaml.engine.v2.api.*;
import org.snakeyaml.engine.v2.api.lowlevel.*;
import org.snakeyaml.engine.v2.events.Event;
import org.snakeyaml.engine.v2.nodes.*;
import org.snakeyaml.engine.v2.common.FlowStyle;

/** String properties and inert YAML 1.2 nodes; no application constructors or environment substitution. */
public final class ConfigEngine {
 private ConfigEngine(){}
 public static final int LIMIT=524288;
 private static final int NODE_LIMIT=20000, DEPTH=40;
 private static final LoadSettings LOAD=LoadSettings.builder().setSchema(new org.snakeyaml.engine.v2.schema.CoreSchema()).setCodePointLimit(LIMIT).setAllowDuplicateKeys(false).setAllowRecursiveKeys(false).setAllowNonScalarKeys(false).setMaxAliasesForCollections(0).build();
 private static final DumpSettings DUMP=DumpSettings.builder().setSchema(new org.snakeyaml.engine.v2.schema.CoreSchema()).setDefaultFlowStyle(FlowStyle.BLOCK).setIndent(2).setSplitLines(false).setBestLineBreak("\n").build();
 private static final Set<Tag> SCALARS=Set.of(Tag.STR,Tag.INT,Tag.FLOAT,Tag.BOOL,Tag.NULL);
 private static void limit(String s){if(s==null||s.length()>LIMIT)throw new IllegalArgumentException("limit");}
 private static void checkInterrupt(){if(Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");}
 private static Node node(String source){
   limit(source); int depth=0,events=0,docs=0;
   try{
    for(Event e:new Parse(LOAD).parseString(source)){
      checkInterrupt();if(++events>NODE_LIMIT)throw new IllegalArgumentException("limit");
      switch(e.getEventId()){
       case Alias -> throw new IllegalArgumentException("aliases");
       case MappingStart,SequenceStart -> {if(++depth>DEPTH)throw new IllegalArgumentException("depth");}
       case MappingEnd,SequenceEnd -> depth--;
       case DocumentStart -> {if(++docs>1)throw new IllegalArgumentException("documents");}
       default -> {}
      }
    }
    Node root=new Compose(LOAD).composeString(source).orElseThrow(()->new IllegalArgumentException("empty"));
    verify(root);return root;
   }catch(org.snakeyaml.engine.v2.exceptions.YamlEngineException e){throw new IllegalArgumentException("syntax");}
 }
 private static void verify(Node n){
   checkInterrupt();
   if(n instanceof MappingNode m&&Tag.MAP.equals(n.getTag())){
    Set<String> keys=new HashSet<>();
    for(NodeTuple pair:m.getValue()){
     if(!(pair.getKeyNode() instanceof ScalarNode k)||!Tag.STR.equals(k.getTag())||k.getValue().equals("<<"))throw new IllegalArgumentException("key");
     if(!keys.add(k.getValue()))throw new IllegalArgumentException("duplicate");verify(pair.getValueNode());
    }
   }else if(n instanceof SequenceNode a&&Tag.SEQ.equals(n.getTag())){for(Node v:a.getValue())verify(v);}
   else if(!(n instanceof ScalarNode)||!SCALARS.contains(n.getTag()))throw new IllegalArgumentException("tag");
 }
 public static void validate(String source){node(source);}
 public static String format(String source){
   Node n=node(source);StringBuilder out=new StringBuilder();
   new Dump(DUMP).dumpNode(n,new StreamDataWriter(){public void write(String s){append(out,s);}public void write(String s,int offset,int length){append(out,s.substring(offset,offset+length));}});
   return out.toString();
 }
 private static void append(StringBuilder b,String s){if(b.length()+s.length()>LIMIT)throw new IllegalArgumentException("limit");b.append(s);}
 private static boolean key(String s){return !s.isEmpty()&&s.length()<=256&&s.chars().noneMatch(c->c=='.'||c=='['||c==']'||c=='\r'||c=='\n'||c==0);}
 public static String yamlToProperties(String source){
   Node n=node(source);if(!(n instanceof MappingNode))throw new IllegalArgumentException("root");
   StringBuilder out=new StringBuilder();flatten(n,"",out);return out.toString();
 }
 private static void flatten(Node n,String path,StringBuilder out){
   checkInterrupt();if(path.length()>4096)throw new IllegalArgumentException("limit");
   if(n instanceof MappingNode m){
    if(m.getValue().isEmpty())throw new IllegalArgumentException("emptyContainer");
    for(var e:m.getValue()){String k=((ScalarNode)e.getKeyNode()).getValue();if(!key(k))throw new IllegalArgumentException("key");flatten(e.getValueNode(),path.isEmpty()?k:path+"."+k,out);}
   }else if(n instanceof SequenceNode s){
    if(s.getValue().isEmpty())throw new IllegalArgumentException("emptyContainer");
    for(int i=0;i<s.getValue().size();i++){if(i>=256)throw new IllegalArgumentException("limit");flatten(s.getValue().get(i),path+"["+i+"]",out);}
   }else if(n instanceof ScalarNode s){append(out,escape(path,true)+"="+escape(Tag.NULL.equals(s.getTag())?"null":s.getValue(),false)+"\n");}
 }
 private static String escape(String s,boolean key){
   StringBuilder b=new StringBuilder();
   for(int i=0;i<s.length();i++){char c=s.charAt(i);switch(c){
    case '\\'->b.append("\\\\");case '\n'->b.append("\\n");case '\r'->b.append("\\r");case '\t'->b.append("\\t");case '\f'->b.append("\\f");
    default->{if(c<32||c==127)b.append(String.format(Locale.ROOT,"\\u%04X",(int)c));else{if((key&&" :=#!".indexOf(c)>=0)||(!key&&i==0&&c==' '))b.append('\\');b.append(c);}}
   }}return b.toString();
 }
 public static String propertiesToYaml(String source){
   limit(source);Map<String,String> entries=new LinkedHashMap<>();
   Properties props=new Properties(){@Override public synchronized Object put(Object k,Object v){if(entries.size()>=4000||entries.putIfAbsent((String)k,(String)v)!=null)throw new IllegalArgumentException("duplicate");return null;}};
   try{props.load(new StringReader(source));}catch(IOException e){throw new IllegalArgumentException("syntax");}
   Map<String,Object> result=new LinkedHashMap<>();
   for(var e:entries.entrySet()){checkInterrupt();insert(result,tokens(e.getKey()),e.getValue());}
   validateLists(result,new int[]{0});
   String out=new Dump(DUMP).dumpToString(result);limit(out);return out;
 }
 private static List<Object> tokens(String key){
   if(key.isEmpty()||key.length()>4096)throw new IllegalArgumentException("key");
   var tokens=new ArrayList<Object>();int i=0;
   while(i<key.length()){
    int start=i;while(i<key.length()&&".[]".indexOf(key.charAt(i))<0)i++;
    String field=key.substring(start,i);if(!key(field))throw new IllegalArgumentException("key");tokens.add(field);
    while(i<key.length()&&key.charAt(i)=='['){int end=key.indexOf(']',i+1);if(end<0)throw new IllegalArgumentException("key");String num=key.substring(i+1,end);if(!num.matches("0|[1-9][0-9]{0,2}"))throw new IllegalArgumentException("key");int index=Integer.parseInt(num);if(index>=256)throw new IllegalArgumentException("limit");tokens.add(index);i=end+1;}
    if(i==key.length())break;if(key.charAt(i++)!='.'||i==key.length())throw new IllegalArgumentException("key");
   }
   if(tokens.size()>DEPTH)throw new IllegalArgumentException("depth");return tokens;
 }
 @SuppressWarnings("unchecked") private static void insert(Map<String,Object> root,List<Object> path,String value){
   Object cur=root;
   for(int i=0;i<path.size();i++){
    Object part=path.get(i);boolean last=i==path.size()-1;Object next=last?value:path.get(i+1) instanceof Integer?new ArrayList<>():new LinkedHashMap<>();Object old;
    if(cur instanceof Map<?,?> m&&part instanceof String field){Map<String,Object> map=(Map<String,Object>)m;old=map.get(field);if(old==null)map.put(field,next);}
    else if(cur instanceof List<?> list&&part instanceof Integer idx){List<Object> a=(List<Object>)list;while(a.size()<=idx)a.add(null);old=a.get(idx);if(old==null)a.set(idx,next);}
    else throw new IllegalArgumentException("conflict");
    if(old!=null&&(last||!old.getClass().equals(next.getClass())))throw new IllegalArgumentException("conflict");cur=old==null?next:old;
   }
 }
 private static void validateLists(Object o,int[] count){checkInterrupt();if(++count[0]>NODE_LIMIT)throw new IllegalArgumentException("limit");if(o instanceof Map<?,?> m){for(Object v:m.values())validateLists(v,count);}else if(o instanceof List<?> a){for(Object v:a){if(v==null)throw new IllegalArgumentException("sparse");validateLists(v,count);}}}
}

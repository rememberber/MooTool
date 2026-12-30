package com.rememberber.mootool.nextfx.domain.text;

import com.sun.source.util.JavacTask;
import javax.tools.*;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.*;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import org.xml.sax.InputSource;
import org.w3c.dom.*;
import org.jsoup.Jsoup;
import org.jsoup.parser.Parser;
import org.jsoup.nodes.Element;
import java.io.*;
import java.net.URI;
import java.util.*;
import java.util.concurrent.CancellationException;

/** Language-specific, local formatters. Parse and validate; never mutate input files. */
public final class SourceFormatter {
 public enum Language { NGINX, JAVA, XML, HTML }
 public record Outcome(String text,boolean conservative){}
 public static final int LIMIT=3_000_000;
 private SourceFormatter(){}
 public static Outcome format(Language language,String input,int indent){
  Objects.requireNonNull(language);Objects.requireNonNull(input);if(input.length()>LIMIT||indent<2||indent>8)throw new IllegalArgumentException("format.limit");
  if(input.isBlank())return new Outcome(input,false);
  return switch(language){case NGINX->new Outcome(nginx(input,indent),false);case JAVA->java(input,indent);case XML->xml(input,indent);case HTML->html(input,indent);};
 }
 private static void interrupted(){if(Thread.currentThread().isInterrupted())throw new CancellationException();}
 private static String nginx(String source,int indent){
  StringBuilder out=new StringBuilder(),line=new StringBuilder();int depth=0;char quote=0;boolean escape=false,variable=false,space=false;
  for(int i=0;i<source.length();i++){
   if((i&8191)==0)interrupted();char c=source.charAt(i);
   if(escape){line.append(c);escape=false;continue;}
   if(c=='\\'){if(space&&line.length()>0)line.append(' ');space=false;line.append(c);escape=true;continue;}
   if(quote!=0){line.append(c);if(c==quote)quote=0;continue;}
   if(variable){line.append(c);if(c=='}')variable=false;continue;}
   if(Character.isWhitespace(c)){space=line.length()>0;continue;}
   if(c=='#'){if(space&&line.length()>0)line.append(' ');space=false;int end=source.indexOf('\n',i);if(end<0)end=source.length();line.append(source,i,end);emit(out,line,depth,indent);i=end;continue;}
   if(c=='\''||c=='"'){if(space&&line.length()>0)line.append(' ');space=false;line.append(c);quote=c;continue;}
   if(c=='$'&&i+1<source.length()&&source.charAt(i+1)=='{'){if(space&&line.length()>0)line.append(' ');space=false;line.append("${");i++;variable=true;continue;}
   if(c=='{'){if(line.isEmpty())throw problem("nginx block");line.append(" {");emit(out,line,depth++,indent);space=false;}
   else if(c==';'){if(line.isEmpty())throw problem("nginx directive");line.append(';');emit(out,line,depth,indent);space=false;}
   else if(c=='}'){if(!line.isEmpty()||depth==0)throw problem("nginx block");line.append('}');emit(out,line,--depth,indent);space=false;}
   else{if(space&&line.length()>0)line.append(' ');space=false;line.append(c);}
   if(depth>256||out.length()>LIMIT*3L)throw problem("format.limit");
  }
  if(quote!=0||escape||variable||depth!=0||!line.isEmpty())throw problem("unfinished nginx directive or block");return out.toString();
 }
 private static void emit(StringBuilder out,StringBuilder line,int depth,int indent){if(!line.isEmpty()){out.append(" ".repeat(depth*indent)).append(line.toString().stripTrailing()).append('\n');line.setLength(0);}}
 private static IllegalArgumentException problem(String s){return new IllegalArgumentException(s);}
 private static String tree(String source){
  JavaCompiler compiler=ToolProvider.getSystemJavaCompiler();if(compiler==null)throw problem("Java parser unavailable");
  DiagnosticCollector<JavaFileObject> diagnostics=new DiagnosticCollector<>();
  JavaFileObject file=new SimpleJavaFileObject(URI.create("string:///FormatterInput.java"),JavaFileObject.Kind.SOURCE){@Override public CharSequence getCharContent(boolean ignore){return source;}};
  try(var manager=compiler.getStandardFileManager(diagnostics,Locale.ROOT,null)){
   JavacTask task=(JavacTask)compiler.getTask(null,manager,diagnostics,List.of("-proc:none","--release","25"),null,List.of(file));
   StringBuilder ast=new StringBuilder();for(var unit:task.parse())ast.append(unit.toString());
   for(var d:diagnostics.getDiagnostics())if(d.getKind()==Diagnostic.Kind.ERROR)throw problem("Java "+d.getLineNumber()+":"+d.getColumnNumber()+" "+d.getMessage(Locale.ROOT));
   return ast.toString();
  }catch(IOException e){throw problem("Java parser failed");}
 }
 private static Outcome java(String source,int indent){
  String original=tree(source);interrupted();
  // Keep text block raw whitespace unchanged; the JDK determines its indentation semantics.
  if(source.contains("\"\"\"")||source.contains("\\u"))return new Outcome(source,true);
  StringBuilder out=new StringBuilder(),line=new StringBuilder();int depth=0,paren=0;boolean space=false;
  for(int i=0;i<source.length();i++){
   if((i&8191)==0)interrupted();char c=source.charAt(i);
   if(c=='/'&&i+1<source.length()&&(source.charAt(i+1)=='/'||source.charAt(i+1)=='*')){
    if(space&&line.length()>0)line.append(' ');space=false;
    if(source.charAt(i+1)=='/'){int end=source.indexOf('\n',i);if(end<0)end=source.length();line.append(source,i,end);emit(out,line,depth,indent);i=end;}
    else{int end=source.indexOf("*/",i+2);if(end<0)throw problem("Java comment");line.append(source,i,end+2);i=end+1;space=true;}
    continue;
   }
   if(c=='\''||c=='"'){if(space&&line.length()>0)line.append(' ');space=false;char q=c;line.append(c);while(++i<source.length()){c=source.charAt(i);line.append(c);if(c=='\\'&&i+1<source.length()){line.append(source.charAt(++i));continue;}if(c==q)break;}continue;}
   if(Character.isWhitespace(c)){space=line.length()>0;continue;}
   if(c=='}'){emit(out,line,depth,indent);depth=Math.max(0,depth-1);line.append('}');emit(out,line,depth,indent);space=false;continue;}
   if(c=='{'){if(line.length()>0&&!Character.isWhitespace(line.charAt(line.length()-1)))line.append(' ');line.append('{');emit(out,line,depth++,indent);space=false;continue;}
   if(space&&line.length()>0)line.append(' ');space=false;line.append(c);
   if(c=='(')paren++;if(c==')')paren--;if(c==';'&&paren==0)emit(out,line,depth,indent);
   if(depth>256||out.length()>LIMIT*3L)throw problem("format.limit");
  }
  emit(out,line,depth,indent);String formatted=out.toString();if(!original.equals(tree(formatted)))return new Outcome(source,true);return new Outcome(formatted,false);
 }
 private static Outcome xml(String source,int indent){
  try{
   DocumentBuilderFactory f=DocumentBuilderFactory.newInstance();f.setNamespaceAware(true);f.setXIncludeAware(false);f.setExpandEntityReferences(false);
   f.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);f.setFeature("http://xml.org/sax/features/external-general-entities",false);f.setFeature("http://xml.org/sax/features/external-parameter-entities",false);f.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD,"");f.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA,"");
   var builder=f.newDocumentBuilder();builder.setErrorHandler(new org.xml.sax.helpers.DefaultHandler(){@Override public void error(org.xml.sax.SAXParseException e)throws org.xml.sax.SAXException{throw e;}@Override public void fatalError(org.xml.sax.SAXParseException e)throws org.xml.sax.SAXException{throw e;}});
   Document d=builder.parse(new InputSource(new StringReader(source)));boolean conservative=mixed(d.getDocumentElement(),0);if(!conservative)stripFormattingSpace(d.getDocumentElement());
   TransformerFactory tf=TransformerFactory.newInstance();tf.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING,true);tf.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD,"");tf.setAttribute(XMLConstants.ACCESS_EXTERNAL_STYLESHEET,"");
   Transformer tr=tf.newTransformer();tr.setOutputProperty(OutputKeys.OMIT_XML_DECLARATION,source.stripLeading().startsWith("<?xml")?"no":"yes");tr.setOutputProperty(OutputKeys.INDENT,conservative?"no":"yes");if(!conservative)tr.setOutputProperty("{http://xml.apache.org/xslt}indent-amount",Integer.toString(indent));
   StringWriter out=new StringWriter();tr.transform(new DOMSource(d),new StreamResult(out));
   // The JDK serializer inserts platform-native line endings. XML parsing has
   // already normalized literal CR/CRLF; explicit CR references remain entities.
   // Produce a deterministic preview/export on Windows, Linux and macOS.
   return new Outcome(out.toString().replace("\r\n","\n").replace('\r','\n'),conservative);
  }catch(Exception e){throw problem("XML: "+e.getMessage());}
 }
 private static boolean mixed(org.w3c.dom.Element e,int depth){if(depth>256)throw problem("format.limit");if("preserve".equals(e.getAttributeNS(XMLConstants.XML_NS_URI,"space")))return true;boolean hasElements=false,hasText=false;
  for(Node n=e.getFirstChild();n!=null;n=n.getNextSibling()){if(n instanceof org.w3c.dom.Element child){hasElements=true;if(mixed(child,depth+1))return true;}else if((n.getNodeType()==Node.TEXT_NODE||n.getNodeType()==Node.CDATA_SECTION_NODE)&&!n.getNodeValue().isBlank())hasText=true;}
  return hasElements&&hasText;
 }
 private static void stripFormattingSpace(org.w3c.dom.Element e){boolean element=false;for(Node n=e.getFirstChild();n!=null;n=n.getNextSibling())if(n instanceof org.w3c.dom.Element child){element=true;stripFormattingSpace(child);}if(element){for(Node n=e.getFirstChild();n!=null;){Node next=n.getNextSibling();if(n.getNodeType()==Node.TEXT_NODE&&n.getNodeValue().isBlank())e.removeChild(n);n=next;}}}
 private static Outcome html(String source,int indent){
  boolean full=source.stripLeading().toLowerCase(Locale.ROOT).matches("(?s)^(<!doctype|<html(?:\\s|>)).*");
  Parser parser=Parser.htmlParser().setTrackErrors(12).setMaxDepth(256);
  org.jsoup.nodes.Document d;if(full)d=Jsoup.parse(source,"",parser);else{d=org.jsoup.nodes.Document.createShell("");d.body().appendChildren(parser.parseFragmentInput(source,d.body(),""));}
  if(!parser.getErrors().isEmpty())throw problem("HTML: "+parser.getErrors().getFirst());
  String before=htmlFingerprint(d);d.outputSettings().prettyPrint(true).indentAmount(indent);
  String result=full?d.outerHtml():d.body().html();org.jsoup.nodes.Document after=full?Jsoup.parse(result):Jsoup.parseBodyFragment(result);
  if(!before.equals(htmlFingerprint(after))){d.outputSettings().prettyPrint(false);result=full?d.outerHtml():d.body().html();after=full?Jsoup.parse(result):Jsoup.parseBodyFragment(result);if(!before.equals(htmlFingerprint(after)))return new Outcome(source,true);return new Outcome(result,true);}
  return new Outcome(result,false);
 }
 private static String htmlFingerprint(org.jsoup.nodes.Document d){
  StringBuilder b=new StringBuilder(d.body().text()).append('\n');
  for(Element e:d.getAllElements()){if(b.length()>LIMIT*4L)throw problem("format.limit");b.append(e.tagName()).append(':').append(e.attributes().html()).append('|');if(Set.of("pre","textarea","script","style").contains(e.tagName()))b.append(e.wholeText()).append(e.data());}
  return b.toString();
 }
}

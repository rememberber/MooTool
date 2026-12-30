package com.rememberber.mootool.nextfx.domain.text;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import static com.rememberber.mootool.nextfx.domain.text.SourceFormatter.Language.*;
class SourceFormatterTest{
 @Test void nginxPreservesStringsCommentsAndVariables(){
  var a=SourceFormatter.format(NGINX,"http {# note\n server { listen 80; set $x \"a;{#}\"; proxy_pass http://${backend}; }}",2).text();
  assertThat(a).contains("# note","\"a;{#}\"","http://${backend};","    listen 80;");
  assertThat(SourceFormatter.format(NGINX,a,2).text()).isEqualTo(a);
  assertThatThrownBy(()->SourceFormatter.format(NGINX,"server { listen 80",2)).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void javaUsesCompilerSyntaxAndPreservesComments(){
  String input="class Demo{void f(){// note\nString x=\"{;}\";for(int i=0;i<2;i++){System.out.println(x);}}}";
  String a=SourceFormatter.format(JAVA,input,2).text();assertThat(a).contains("// note","\"{;}\"","    String x");
  assertThat(SourceFormatter.format(JAVA,a,2).text()).isEqualTo(a);
  assertThatThrownBy(()->SourceFormatter.format(JAVA,"class Broken{ void x( }",2)).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void xmlRejectsExternalEntitiesAndRetainsMixedText() throws Exception{
  String input="<root><a/><b>中文🙂</b></root>";String a=SourceFormatter.format(XML,input,2).text();assertThat(a).contains("\n  <a/>\n");var parsed=javax.xml.parsers.DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(new org.xml.sax.InputSource(new java.io.StringReader(a)));assertThat(parsed.getElementsByTagName("b").item(0).getTextContent()).isEqualTo("中文🙂");
  assertThat(SourceFormatter.format(XML,a,2).text()).isEqualTo(a);
  var mixed=SourceFormatter.format(XML,"<p>Hello <b>世界</b> !</p>",2);assertThat(mixed.conservative()).isTrue();assertThat(mixed.text()).contains("Hello <b>世界</b> !");
  assertThatThrownBy(()->SourceFormatter.format(XML,"<!DOCTYPE x [<!ENTITY y SYSTEM 'file:///no'>]><x>&y;</x>",2)).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void xmlUsesLfAndPreservesExplicitCarriageReturnEntities() throws Exception{
  String input="<root>\r\n<a/>\r\n<b>A&#13;B</b>\r\n</root>";
  String result=SourceFormatter.format(XML,input,2).text();
  assertThat(result).contains("\n  <a/>\n").doesNotContain("\r");
  var parsed=javax.xml.parsers.DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(new org.xml.sax.InputSource(new java.io.StringReader(result)));
  assertThat(parsed.getElementsByTagName("b").item(0).getTextContent()).isEqualTo("A\rB");
  assertThat(SourceFormatter.format(XML,result,2).text()).isEqualTo(result);
 }
 @Test void htmlUsesParserAndPreservesRawText(){
  String input="<div><p>中文 <b>世界</b></p><pre>  x\n y</pre></div>";String a=SourceFormatter.format(HTML,input,2).text();assertThat(a).contains("中文","世界","<pre>  x\n y</pre>");
  assertThat(SourceFormatter.format(HTML,a,2).text()).isEqualTo(a);
 }
}

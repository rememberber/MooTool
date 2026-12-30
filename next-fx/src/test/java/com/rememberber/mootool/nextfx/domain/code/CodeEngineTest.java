package com.rememberber.mootool.nextfx.domain.code;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.Map;
import java.util.List;
import java.nio.charset.StandardCharsets;
import static org.assertj.core.api.Assertions.*;
class CodeEngineTest {
 @TempDir Path root;
 private static Path java(){return Path.of(System.getProperty("java.home"),"bin",System.getProperty("os.name").toLowerCase().contains("win")?"java.exe":"java");}
 @Test void actualJavaProgramWithStdinAndLocalProfile()throws Exception{
  var req=new CodeEngine.Request(CodeEngine.Language.JAVA,java(),"class Main { public static void main(String[] a) throws Exception { System.out.print(System.getenv(\"MT_SYNTHETIC\")+\"|\"+new String(System.in.readAllBytes(),java.nio.charset.StandardCharsets.UTF_8)); }}","stdin 中文",15,Map.of("MT_SYNTHETIC","fixture"));
  var r=CodeEngine.run(req,root,()->false);assertThat(r.exitCode()).isZero();assertThat(r.output()).isEqualTo("fixture|stdin 中文");try(var list=Files.list(root)){assertThat(list.count()).isZero();}
 }
 @Test void bundledGroovyJavaRuntimeArgsDirectoryAndStreaming()throws Exception{
  Path cwd=Files.createDirectory(root.resolve("synthetic working directory 中文"));
  var req=new CodeEngine.Request(CodeEngine.Language.GROOVY,java(),"print args[0]+'|'+new File('.').canonicalFile.name+'|'+args[0].codePoints().toArray().collect{Integer.toHexString(it)}.join(','); System.out.flush(); Thread.sleep(250); print '|42|'+args[1]+'|'+args[2]+'|'+args[3]","",15,Map.of(),List.of("literal $() 中文","", "@literal", "quote \" 😀"),cwd,true);
  var streamed=new java.io.ByteArrayOutputStream();var r=CodeEngine.run(req,root,()->false,streamed::writeBytes);
  assertThat(r.exitCode()).isZero();assertThat(r.output()).isEqualTo("literal $() 中文|synthetic working directory 中文|6c,69,74,65,72,61,6c,20,24,28,29,20,4e2d,6587|42||@literal|quote \" 😀");assertThat(streamed.toString(StandardCharsets.UTF_8)).isEqualTo(r.output());
  assertThat(CodeEngine.version(CodeEngine.Language.GROOVY,java(),true,()->false)).contains("6.0.2");
 }
 @Test void privateEnvelopePreservesUnicodeAndRejectsTrailingData()throws Exception{
  var source=root.resolve("路径.groovy");var input=List.of("中文😀","", "literal $()","@argument");
  byte[] envelope=BundledGroovyMain.encode(source,input);
  assertThat(BundledGroovyMain.decode(envelope)).containsExactly(source.toString(),"中文😀","","literal $()","@argument");
  assertThatThrownBy(()->BundledGroovyMain.decode(java.util.Arrays.copyOf(envelope,envelope.length+1))).hasMessage("arguments");
 }
 @Test void invalidSourceAndTimeoutReportRealResults()throws Exception{
  var bad=new CodeEngine.Request(CodeEngine.Language.JAVA,java(),"bad Java","",10,Map.of());
  var r=CodeEngine.run(bad,root,()->false);assertThat(r.exitCode()).isNotZero();assertThat(r.output()).isNotBlank();
  var slow=new CodeEngine.Request(CodeEngine.Language.JAVA,java(),"class Main { public static void main(String[] a) throws Exception { Thread.sleep(60000); }}","",2,Map.of());
  assertThatThrownBy(()->CodeEngine.run(slow,root,()->false)).hasMessage("timeout");try(var list=Files.list(root)){assertThat(list.count()).isZero();}
 }
}

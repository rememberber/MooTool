package com.rememberber.mootool.nextfx.domain.pdf;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.List;
import static org.assertj.core.api.Assertions.*;
class PdfWorkerClientTest {
 @TempDir Path root;
 @Test void realPrivateWorkerSplitAtomicAndCancellation()throws Exception{
  Path file=root.resolve("原始文档.pdf"),scratch=root.resolve("私有工作"),out=root.resolve("输出.pdf");
  try(var doc=new PDDocument()){doc.addPage(new PDPage());doc.addPage(new PDPage());doc.save(file.toFile());}
  byte[] original=Files.readAllBytes(file);
  var req=new PdfWorker.Request(PdfWorker.Operation.SPLIT,List.of("2,1"),PdfPages.Mode.ALL,"",null);
  var result=PdfWorkerClient.execute(List.of(file),req,out,scratch,()->false);
  assertThat(result.pages()).isEqualTo(2);assertThat(result.output()).isTrue();
  try(var verify=Loader.loadPDF(out.toFile())){assertThat(verify.getNumberOfPages()).isEqualTo(2);}
  byte[] output=Files.readAllBytes(out);
  assertThatThrownBy(()->PdfWorkerClient.execute(List.of(file),req,out,scratch,()->false)).hasMessage("input");
  assertThat(Files.readAllBytes(out)).isEqualTo(output);assertThat(Files.readAllBytes(file)).isEqualTo(original);
  Path canceled=root.resolve("canceled.pdf");assertThatThrownBy(()->PdfWorkerClient.execute(List.of(file),req,canceled,scratch,()->true)).hasMessage("cancelled");
  assertThatThrownBy(()->PdfWorkerClient.execute(List.of(file),req,canceled,scratch,()->false,Duration.ofMillis(1))).hasMessage("timeout");
  assertThat(canceled).doesNotExist();try(var list=Files.list(scratch)){assertThat(list.count()).isZero();}
 }
}

package com.rememberber.mootool.nextfx.domain.pdf;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.font.*;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.List;
import static org.assertj.core.api.Assertions.*;
class PdfPageEngineTest {
 @TempDir Path root;
 Path fixture(String name,String label,int n)throws Exception{
  Path p=root.resolve(name);
  try(var doc=new PDDocument()){
   for(int i=1;i<=n;i++){var page=new PDPage();doc.addPage(page);
    try(var content=new PDPageContentStream(doc,page)){content.beginText();content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA),18);content.newLineAtOffset(35,700);content.showText(label+i);content.endText();content.moveTo(35,500);content.lineTo(120,500);content.stroke();}
   }doc.save(p.toFile());
  }return p;
 }
 @Test void trueSplitMergeWithExactNonAscendingPagesAndText()throws Exception{
  Path a=fixture("a.pdf","A",4),b=fixture("b.pdf","B",3);
  assertThat(PdfPages.parse("3,1,3,2-4",4)).containsExactly(3,1,2,4);
  var split=PdfPageEngine.split(a,"3,1,2,4",PdfPages.Mode.CUSTOM,"1,3",()->false);
  try(var doc=Loader.loadPDF(split.bytes())){assertThat(doc.getNumberOfPages()).isEqualTo(2);assertThat(new PDFTextStripper().getText(doc)).containsSubsequence("A3","A1");}
  var merge=PdfPageEngine.merge(List.of(new PdfPageEngine.Input(a,"4,2"),new PdfPageEngine.Input(b,"3,1")),()->false);
  try(var doc=Loader.loadPDF(merge.bytes())){assertThat(doc.getNumberOfPages()).isEqualTo(4);assertThat(new PDFTextStripper().getText(doc)).containsSubsequence("A4","A2","B3","B1");}
  assertThatThrownBy(()->PdfPageEngine.split(a,"9",PdfPages.Mode.ALL,"",()->false)).hasMessage("range");
  assertThatThrownBy(()->PdfPageEngine.merge(List.of(new PdfPageEngine.Input(a,"")),()->true)).hasMessage("cancelled");
 }
}

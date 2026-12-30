package com.rememberber.mootool.nextfx.ui.editor;
import com.rememberber.mootool.nextfx.application.DocumentSession;
import com.rememberber.mootool.nextfx.support.FxSupport;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.scene.Scene;
import javafx.scene.input.*;
import javafx.scene.layout.StackPane;
import org.fxmisc.flowless.VirtualizedScrollPane;
import org.fxmisc.richtext.CodeArea;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import java.nio.charset.StandardCharsets;
import java.util.stream.*;
import static org.assertj.core.api.Assertions.assertThat;

@Tag("ui") class P7LongEditorTest {
 @Test void realLargeDocumentRetainsWholeSelectionAndUndo() {
   FxSupport.run(()->{
     String text=IntStream.range(0,20_000).mapToObj(i->i+" synthetic 中文 😀 "+"test ".repeat(32)).collect(Collectors.joining("\n"));
     assertThat(text.getBytes(StandardCharsets.UTF_8).length).isGreaterThan(3*1024*1024);
     long began=System.nanoTime();
     try(var host=new RichTextEditorHost(new Translator("zh_CN"))){
       host.openDocument(new DocumentSession("synthetic",text,false));
       var shell=new StackPane(host.view());new Scene(shell,960,720);shell.applyCss();shell.layout();
       long loaded=System.nanoTime();
       var area=(CodeArea)((VirtualizedScrollPane<?>)((StackPane)host.view()).getChildren().getFirst()).getContent();
       area.showParagraphAtTop(10_000);shell.layout();area.moveTo(text.length()/2);
       boolean mac=System.getProperty("os.name").toLowerCase().contains("mac");long selected=System.nanoTime();
       area.fireEvent(new KeyEvent(KeyEvent.KEY_PRESSED,"a","a",KeyCode.A,false,!mac,false,mac));
       assertThat(area.getSelectedText()).isEqualTo(text);
       long selectedDone=System.nanoTime();
       area.deselect();int index=text.indexOf("test",text.length()/2);area.replaceText(index,index+4,"edit");
       assertThat(host.text()).contains("edit").hasSize(text.length());
       host.execute(EditorCommand.UNDO);assertThat(host.text()).isEqualTo(text);
       System.out.printf(java.util.Locale.ROOT,"P7 real RichTextFX 20,000 lines / %d UTF-8 bytes; load+layout %.1f ms, logical whole-select %.1f ms, edit/undo retained%n",text.getBytes(StandardCharsets.UTF_8).length,(loaded-began)/1e6,(selectedDone-selected)/1e6);
     }
   });
 }
}

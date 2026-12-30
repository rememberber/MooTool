package com.rememberber.mootool.nextfx.features.notes;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.domain.text.QuickReplace;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import com.rememberber.mootool.nextfx.ui.editor.EditorCommand;
import javafx.scene.Scene;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class QuickNoteViewTest {
 @TempDir Path profile;
 @Test void realNoteSaveRestoreAndTransformUndo() throws Exception {
  var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,profile);var vault=JsonVaultStore.markdown(paths.quickNoteVaultRoot());String name=vault.createFile("","test");
  var service=new AtomicReference<AppServices>();var view=new AtomicReference<QuickNoteView>();
  try{
   FxSupport.run(()->{var s=new AppServices(identity,paths);service.set(s);var v=(QuickNoteView)s.session(ToolId.QUICK_NOTE).view();view.set(v);new Scene(v,1100,650);v.applyCss();v.layout();v.openDocument(name);});
   waitFx(()->view.get().activePath().equals(name));String body="a\nb\n".repeat(5000);
   FxSupport.run(()->{var v=view.get();v.editor().setText(body,"synthetic");v.saveActive();v.setPresentation("split");v.editor().execute(EditorCommand.SELECT_ALL);assertThat(Math.abs(v.editor().snapshot().caret()-v.editor().snapshot().anchor())).isEqualTo(body.length());v.setPresentation("edit");});
   for(int i=0;i<100&&!vault.read(name).equals(body);i++)Thread.sleep(30);assertThat(vault.read(name)).isEqualTo(body);
   FxSupport.run(()->{service.get().close();service.set(null);var s=new AppServices(identity,paths);service.set(s);var v=(QuickNoteView)s.session(ToolId.QUICK_NOTE).view();view.set(v);new Scene(v,1100,650);});
   waitFx(()->view.get().activePath().equals(name));
   FxSupport.run(()->{var v=view.get();assertThat(v.editor().text()).isEqualTo(body);v.editor().execute(EditorCommand.SELECT_ALL);v.transform(QuickReplace.Action.UPPERCASE);});
   waitFx(()->view.get().editor().text().startsWith("A\nB"));FxSupport.run(()->{view.get().editor().execute(EditorCommand.UNDO);assertThat(view.get().editor().text()).isEqualTo(body);});
   Path red=profile.resolve("red.png"),blue=profile.resolve("blue.png");
   var ri=new java.awt.image.BufferedImage(2,2,java.awt.image.BufferedImage.TYPE_INT_RGB);ri.setRGB(0,0,0xFFFF0000);javax.imageio.ImageIO.write(ri,"png",red.toFile());
   var bi=new java.awt.image.BufferedImage(2,2,java.awt.image.BufferedImage.TYPE_INT_RGB);bi.setRGB(0,0,0xFF0000FF);javax.imageio.ImageIO.write(bi,"png",blue.toFile());
   FxSupport.run(()->{var v=view.get();v.editor().setText("","fixture");assertThat(v.attachFiles(java.util.List.of(red,blue))).isTrue();});
   waitFx(()->view.get().editor().text().lines().count()==2);
   AtomicReference<String> references=new AtomicReference<>();FxSupport.run(()->{references.set(view.get().editor().text());view.get().setPresentation("split");});
   var lines=references.get().split("\n");var local=new NoteAttachments(paths.quickNoteVaultRoot());
   assertThat(javax.imageio.ImageIO.read(local.resolveImage(name,lines[0].substring(4,lines[0].length()-1)).toFile()).getRGB(0,0)).isEqualTo(0xFFFF0000);
   assertThat(javax.imageio.ImageIO.read(local.resolveImage(name,lines[1].substring(4,lines[1].length()-1)).toFile()).getRGB(0,0)).isEqualTo(0xFF0000FF);
   FxSupport.run(()->{
      var v=view.get();v.setPresentation("edit");v.editor().setText("","clipboard fixture");
      var image=new javafx.scene.image.WritableImage(2,2);image.getPixelWriter().setArgb(0,0,0xff00ff00);
      assertThat(v.attachImage(image)).isTrue();
   });
   waitFx(()->view.get().editor().text().startsWith("![](.assets/"));
   AtomicReference<String> clipboardRef=new AtomicReference<>();
   FxSupport.run(()->{clipboardRef.set(view.get().editor().text());view.get().editor().execute(EditorCommand.UNDO);assertThat(view.get().editor().text()).isEmpty();});
   String ref=clipboardRef.get();assertThat(javax.imageio.ImageIO.read(local.resolveImage(name,ref.substring(4,ref.length()-1)).toFile()).getRGB(0,0)).isEqualTo(0xff00ff00);

  }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
 }
 private void waitFx(BooleanSupplier condition)throws Exception{AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(condition.getAsBoolean()));if(!ready.get())Thread.sleep(30);}assertThat(ready.get()).isTrue();}
}

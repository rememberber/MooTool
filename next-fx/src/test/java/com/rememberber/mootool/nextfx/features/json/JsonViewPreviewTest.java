package com.rememberber.mootool.nextfx.features.json;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import com.rememberber.mootool.nextfx.ui.editor.EditorCommand;
import javafx.scene.Scene;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class JsonViewPreviewTest {
 @TempDir Path profile;
 @Test void productionPreviewApplyAndUndoNeverOverwriteLaterSource() throws Exception {
  AtomicReference<AppServices> service=new AtomicReference<>();AtomicReference<JsonView> view=new AtomicReference<>();String source="{\"value\":9007199254740993}";
  try {
   FxSupport.run(()->{var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var services=new AppServices(identity,AppPaths.isolated(identity,profile));service.set(services);var json=(JsonView)services.session(ToolId.JSON).view();view.set(json);new Scene(json,1100,650);json.applyCss();json.layout();json.editor().setText(source,"synthetic");json.format();});
   AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(view.get().hasApplicablePreview()));if(!ready.get())Thread.sleep(30);}assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var json=view.get();assertThat(json.editor().text()).isEqualTo(source);String formatted=json.previewText();assertThat(formatted).contains("9007199254740993","\n");json.applyPreview();assertThat(json.editor().text()).isEqualTo(formatted);json.editor().execute(EditorCommand.UNDO);assertThat(json.editor().text()).isEqualTo(source);json.format();json.editor().setText("{\"newer\":true}","newer");});
   Thread.sleep(150);FxSupport.run(()->{var json=view.get();assertThat(json.hasApplicablePreview()).isFalse();json.applyPreview();assertThat(json.editor().text()).isEqualTo("{\"newer\":true}");json.convert(JsonPreview.Conversion.JSON_TO_XML,"Root");});
   ready.set(false);for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(view.get().hasApplicablePreview()));if(!ready.get())Thread.sleep(30);}assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var json=view.get();assertThat(json.editor().text()).isEqualTo("{\"newer\":true}");assertThat(json.previewText()).contains("<newer>true</newer>");json.applyPreview();assertThat(json.editor().text()).contains("<newer>true</newer>");json.editor().execute(EditorCommand.UNDO);assertThat(json.editor().text()).isEqualTo("{\"newer\":true}");});
   FxSupport.run(()->{var json=view.get();json.editor().setText("{\"a.b\":[1,2,3]}","path-fixture");json.setJsonPath("$[\"a.b\"][1]");json.queryPath();});
   ready.set(false);for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(view.get().pathResult().equals("2")));if(!ready.get())Thread.sleep(30);}assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var json=view.get();json.queryPath();json.editor().setText("{\"changed\":true}","newer");});Thread.sleep(120);FxSupport.run(()->assertThat(view.get().pathResult()).isEmpty());
  } finally {if(service.get()!=null)FxSupport.run(()->service.get().close());}
 }
}

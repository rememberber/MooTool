package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.application.Platform;
import javafx.stage.Window;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class LocalRecordsPanelTest{
 @TempDir Path root;
 @Test void nativeMetadataThenExplicitRevealAndExactReviewedRemoval()throws Exception{
  var app=new AtomicReference<AppServices>();var panel=new AtomicReference<LocalRecordsPanel>();
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,root));app.set(svc);
    svc.database().history().save("regex","synthetic-title","synthetic-private-input","synthetic-output");
    svc.database().favorites().save("regex","separate-favorite","synthetic-favorite");
    var p=new LocalRecordsPanel(svc.translator(),svc.executors(),svc.database());panel.set(p);new Scene(p,650,650);p.applyCss();p.layout();
    var combo=(ComboBox<?>)p.lookup("#records-scope");for(int i=0;i<combo.getItems().size();i++){String name=combo.getItems().get(i).toString();if(name.contains("历史")&&name.contains("正则")){combo.getSelectionModel().select(i);break;}}
   });
   await(panel,1);
   FxSupport.run(()->{var p=panel.get();var field=(TextField)p.lookup("#records-filter");field.setText("synthetic-private-input");assertThat(((ListView<?>)p.lookup("#records-list")).getItems()).isEmpty();field.setText("#"+app.get().database().records().list(SqliteDatabase.RecordKind.HISTORY,"regex").getFirst().id());assertThat(((ListView<?>)p.lookup("#records-list")).getItems()).hasSize(1);field.clear();});
   FxSupport.run(()->{var p=panel.get();assertThat(((TextArea)p.lookup("#records-detail")).getText()).isEmpty();var list=(ListView<?>)p.lookup("#records-list");list.getSelectionModel().select(0);((Button)p.lookup("#records-reveal")).fire();});
   var shown=new AtomicBoolean();for(int i=0;i<200&&!shown.get();i++){FxSupport.run(()->shown.set(((TextArea)panel.get().lookup("#records-detail")).getText().contains("synthetic-private-input")));if(!shown.get())Thread.sleep(20);}assertThat(shown.get()).isTrue();
   // New data after review must not be deleted by the confirmed displayed-row action.
   app.get().database().history().save("regex","newly-added","new","new");
   FxSupport.run(()->{
    Platform.runLater(()->Window.getWindows().stream().filter(Window::isShowing).map(w->w.getScene().getRoot()).filter(DialogPane.class::isInstance).map(DialogPane.class::cast).findFirst().ifPresent(d->((Button)d.lookupButton(ButtonType.CANCEL)).fire()));
    ((Button)panel.get().lookup("#records-clear")).fire();assertThat(app.get().database().history().latest("regex",20)).hasSize(2);
    Platform.runLater(()->Window.getWindows().stream().filter(Window::isShowing).map(w->w.getScene().getRoot()).filter(DialogPane.class::isInstance).map(DialogPane.class::cast).findFirst().ifPresent(d->((Button)d.lookupButton(ButtonType.OK)).fire()));
    ((Button)panel.get().lookup("#records-clear")).fire();
   });
   await(panel,1);
   assertThat(app.get().database().history().latest("regex",20)).extracting(SqliteDatabase.HistoryRow::summary).containsExactly("newly-added");
   assertThat(app.get().database().favorites().list("regex")).hasSize(1);
  }finally{if(app.get()!=null)FxSupport.run(()->{if(panel.get()!=null)panel.get().close();app.get().close();});}
 }
 private static void await(AtomicReference<LocalRecordsPanel> panel,int n)throws Exception{
  var done=new AtomicBoolean();for(int i=0;i<200&&!done.get();i++){FxSupport.run(()->done.set(((ListView<?>)panel.get().lookup("#records-list")).getItems().size()==n));if(!done.get())Thread.sleep(20);}assertThat(done.get()).isTrue();
 }
}

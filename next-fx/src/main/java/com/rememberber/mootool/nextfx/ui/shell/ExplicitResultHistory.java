package com.rememberber.mootool.nextfx.ui.shell;

import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.scene.Node;
import javafx.scene.control.*;
import java.util.function.*;

/** User-requested local text history; never autosave source or results.
 * Only metadata is read for choosing a row. Read selected text after explicit confirmation. */
public final class ExplicitResultHistory {
    public static final int MAX_TEXT=240000;
    public record Entry(String title,String source,String output,String option){}
    private record Choice(SqliteDatabase.RecordRef ref){
        @Override public String toString(){return "#"+ref.id()+" · "+ref.createdAt()+" · "+ref.characters();}
    }
    private final Translator t;private final AppExecutors ex;private final SqliteDatabase db;
    private final String scope;private final Node owner;private final Label status;private final Supplier<Entry> source;
    private final Consumer<Entry> restore;private final LongSupplier generation;private final BooleanSupplier closed;
    public final Button save,history;
    public ExplicitResultHistory(Translator t,AppExecutors ex,SqliteDatabase db,String scope,Node owner,Label status,
                          Supplier<Entry> source,Consumer<Entry> restore,LongSupplier generation,BooleanSupplier closed){
        this.t=t;this.ex=ex;this.db=db;this.scope=scope;this.owner=owner;this.status=status;this.source=source;this.restore=restore;this.generation=generation;this.closed=closed;
        save=new Button(t.t("diff.saveHistory"));save.setId(scope+"-explicit-history-save");save.setDisable(true);save.setOnAction(e->save());
        history=new Button(t.t("json.action.history"));history.setId(scope+"-explicit-history-open");history.setOnAction(e->history());
    }
    public void validResult(boolean value){save.setDisable(!value||db==null);}
    private boolean confirm(String key){
        var dialog=new Alert(Alert.AlertType.CONFIRMATION,t.t(key),ButtonType.OK,ButtonType.CANCEL);
        if(owner.getScene()!=null&&owner.getScene().getWindow()!=null)dialog.initOwner(owner.getScene().getWindow());
        return dialog.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;
    }
    private boolean live(long id){return !closed.getAsBoolean()&&generation.getAsLong()==id;}
    private void save(){
        if(db==null)return;var entry=source.get();long id=generation.getAsLong();
        if(entry==null)return;
        if(entry.source().length()>MAX_TEXT||entry.output().length()>MAX_TEXT){status.setText(t.t("records.tooLarge"));return;}
        if(!confirm("records.explicitConsent")||!live(id))return;
        ex.io().submit(()->{try{
            db.history().save(scope,entry.title(),entry.source(),entry.output(),entry.option());
            Platform.runLater(()->{if(live(id))status.setText(t.t("diff.historySaved"));});
        }catch(RuntimeException e){Platform.runLater(()->{if(live(id))status.setText(t.t("records.failed"));});}});
    }
    private void history(){
        if(db==null)return;long id=generation.getAsLong();
        ex.io().submit(()->{try{
            var rows=db.records().list(SqliteDatabase.RecordKind.HISTORY,scope).stream().map(Choice::new).toList();
            Platform.runLater(()->{
                if(!live(id))return;
                if(rows.isEmpty()){status.setText(t.t("records.empty"));return;}
                var choice=new ChoiceDialog<>(rows.getFirst(),rows);choice.setTitle(t.t("json.action.history"));choice.setHeaderText(t.t("records.restoreSelected"));
                if(owner.getScene()!=null&&owner.getScene().getWindow()!=null)choice.initOwner(owner.getScene().getWindow());
                choice.showAndWait().ifPresent(selected->{
                    if(!live(id)||!confirm("records.restoreConfirm")||!live(id))return;
                    ex.io().submit(()->{try{
                        var row=db.records().detail(selected.ref());
                        Platform.runLater(()->{if(!live(id))return;
                            if(row==null||row.input().length()>MAX_TEXT||row.output().length()>MAX_TEXT){status.setText(t.t("records.failed"));return;}
                            try{restore.accept(new Entry(row.title(),row.input(),row.output(),row.extra()));status.setText(t.t("records.restored"));}
                            catch(RuntimeException e){status.setText(t.t("records.failed"));}
                        });
                    }catch(RuntimeException e){Platform.runLater(()->{if(live(id))status.setText(t.t("records.failed"));});}});
                });
            });
        }catch(RuntimeException e){Platform.runLater(()->{if(live(id))status.setText(t.t("records.failed"));});}});
    }
}

package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.app.ToolRegistry;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase.*;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;

/** Metadata-first local history/favorite manager, with explicit record reveal/removal. */
final class LocalRecordsPanel extends VBox{
    private record Scope(RecordKind kind,String id,String title){@Override public String toString(){return title;}}
    private final Translator t;private final AppExecutors ex;private final RecordManagement db;
    private final ComboBox<Scope> scopes=new ComboBox<>();
    private final ListView<RecordRef> rows=new ListView<>();private final TextArea detail=new TextArea();
    private final TextField filter=new TextField();private List<RecordRef> loaded=List.of();
    private final Label status=new Label();private final Button reveal,delete,clear;
    private final AtomicLong generation=new AtomicLong();private volatile boolean closed;
    LocalRecordsPanel(Translator t,AppExecutors ex,SqliteDatabase database){
        super(8);this.t=t;this.ex=ex;db=database.records();setId("local-records-panel");
        scopes.setId("records-scope");rows.setId("records-list");detail.setId("records-detail");status.setId("records-status");
        for(ToolId tool:ToolId.values()){
            if(!EnumSet.of(ToolId.TEXT_DIFF,ToolId.REFORMAT,ToolId.JSON,ToolId.YML_PROPERTIES,ToolId.UA_PARSE,ToolId.JAVA,ToolId.VARIABLES,ToolId.HTTP,ToolId.HOST,ToolId.NET,ToolId.ENCODE,ToolId.REGEX,ToolId.CRON,ToolId.QR_CODE,ToolId.TIME_CONVERT,ToolId.CALCULATOR,ToolId.IMAGE,ToolId.PDF).contains(tool))continue;
            String id=tool==ToolId.HTTP?"http-metadata":tool.id();
            scopes.getItems().add(new Scope(RecordKind.HISTORY,id,t.t("records.history")+" · "+t.t(ToolRegistry.require(tool).titleKey())));
        }
        for(var group:Map.of("regex","app.nav.regex","cron","app.nav.cron","color","app.nav.colorBoard","http-template","httpfx.collection","translation-word","translatefx.wordbook","translation-history","translatefx.history","proto-private-history","app.nav.protobuf","hosts-profile","app.nav.host").entrySet())
            scopes.getItems().add(new Scope(RecordKind.FAVORITE,group.getKey(),t.t("records.favorite")+" · "+t.t(group.getValue())));
        filter.setId("records-filter");filter.setPromptText(t.t("records.filter"));filter.setAccessibleText(t.t("records.filter"));filter.textProperty().addListener((o,a,b)->applyFilter());
        scopes.setMaxWidth(Double.MAX_VALUE);rows.setPrefHeight(180);detail.setEditable(false);detail.setWrapText(true);detail.setPrefRowCount(8);
        rows.setCellFactory(f->new ListCell<>(){@Override protected void updateItem(RecordRef item,boolean empty){super.updateItem(item,empty);setText(empty||item==null?null:"#"+item.id()+" · "+item.createdAt()+" · "+item.characters()+" "+t.t("records.characters"));}});
        reveal=new Button(t.t("records.reveal"));reveal.setId("records-reveal");reveal.setOnAction(e->reveal());
        delete=new Button(t.t("records.delete"));delete.setId("records-delete");delete.setOnAction(e->{var row=rows.getSelectionModel().getSelectedItem();if(row!=null&&confirm(t.t("records.confirmOne")+"\n"+row.createdAt()))remove(List.of(row));});
        clear=new Button(t.t("records.clearVisible"));clear.setId("records-clear");clear.setOnAction(e->{var current=List.copyOf(rows.getItems());if(!current.isEmpty()&&confirm(t.t("records.confirmVisible")+" "+current.size()))remove(current);});
        var reload=new Button(t.t("records.refresh"));reload.setOnAction(e->refresh());var hide=new Button(t.t("records.hide"));hide.setOnAction(e->{generation.incrementAndGet();detail.clear();});
        rows.getSelectionModel().selectedItemProperty().addListener((o,a,b)->{detail.clear();generation.incrementAndGet();buttons();});
        scopes.valueProperty().addListener((o,a,b)->refresh());
        var hint=new Label(t.t("records.hint"));hint.setWrapText(true);
        getChildren().addAll(hint,scopes,filter,rows,new FlowPane(8,8,reveal,hide,delete,clear,reload),detail,status);
        if(!scopes.getItems().isEmpty())scopes.getSelectionModel().selectFirst();buttons();
    }
    private boolean confirm(String message){
        var a=new Alert(Alert.AlertType.CONFIRMATION,message,ButtonType.OK,ButtonType.CANCEL);if(getScene()!=null&&getScene().getWindow()!=null)a.initOwner(getScene().getWindow());return a.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK;
    }
    private void buttons(){boolean selected=rows.getSelectionModel().getSelectedItem()!=null;reveal.setDisable(!selected);delete.setDisable(!selected);clear.setDisable(rows.getItems().isEmpty());}
    private void refresh(){
        generation.incrementAndGet();loaded=List.of();rows.getItems().clear();detail.clear();buttons();var scope=scopes.getValue();if(scope==null)return;
        status.setText(t.t("backup.processing"));
        // Clearing selection can increment generation; use the final current generation.
        long token=generation.incrementAndGet();
        ex.io().submit(()->{try{var found=db.list(scope.kind(),scope.id());Platform.runLater(()->{if(closed||generation.get()!=token)return;loaded=found;status.setText(t.t("records.loaded"));applyFilter();});}
            catch(Exception e){Platform.runLater(()->{if(!closed&&generation.get()==token)status.setText(t.t("records.failed"));});}});
    }
    private void applyFilter(){
        if(closed)return;
        String query=filter.getText().strip().toLowerCase(Locale.ROOT);
        if(loaded.isEmpty()&&rows.getItems().isEmpty()&&status.getText().equals(t.t("backup.processing")))return;
        detail.clear();generation.incrementAndGet();
        rows.getItems().setAll(loaded.stream().filter(row->query.isEmpty()||(row.createdAt()+" "+row.characters()+" #"+row.id()).toLowerCase(Locale.ROOT).contains(query)).toList());buttons();
        status.setText(t.t(loaded.isEmpty()?"records.empty":"records.loaded")+" · "+rows.getItems().size()+"/"+loaded.size());
    }
    private void reveal(){
        var ref=rows.getSelectionModel().getSelectedItem();if(ref==null)return;long token=generation.incrementAndGet();detail.clear();
        ex.io().submit(()->{try{var r=db.detail(ref);Platform.runLater(()->{if(closed||generation.get()!=token)return;if(r==null){refresh();return;}detail.setText(r.title()+"\n\n"+r.input()+"\n\n"+r.output()+"\n\n"+r.extra());});}
            catch(Exception e){Platform.runLater(()->{if(!closed&&generation.get()==token)status.setText(t.t("records.failed"));});}});
    }
    void remove(List<RecordRef> reviewed){long token=generation.incrementAndGet();detail.clear();loaded=List.of();rows.getItems().clear();buttons();status.setText(t.t("backup.processing"));long captured=generation.get();
        ex.io().submit(()->{try{db.deleteReviewed(reviewed);Platform.runLater(()->{if(!closed&&generation.get()==captured)refresh();});}catch(Exception e){Platform.runLater(()->{if(!closed&&generation.get()==captured)status.setText(t.t("records.failed"));});}});
    }
    void close(){closed=true;generation.incrementAndGet();detail.clear();rows.getItems().clear();}
}

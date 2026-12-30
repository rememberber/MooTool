package com.rememberber.mootool.nextfx.ui.shell;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.beans.property.SimpleBooleanProperty;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.stage.DirectoryChooser;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicBoolean;

final class VaultImportPanel extends VBox {
    private final Translator t;private final AppExecutors ex;private final LocalVaultImporter importer;
    private final SimpleBooleanProperty busy=new SimpleBooleanProperty();
    private final AtomicBoolean closed=new AtomicBoolean(),cancelled=new AtomicBoolean();
    private final ComboBox<LocalVaultImporter.Kind> kind=new ComboBox<>();
    private final ListView<String> files=new ListView<>();
    private final Label status=new Label(),summary=new Label(),result=new Label();
    private final Button confirm;
    private LocalVaultImporter.Preview preview;
    VaultImportPanel(Translator t,AppPaths paths,AppExecutors ex){
        super(10);this.t=t;this.ex=ex;this.importer=new LocalVaultImporter(paths);setId("vault-import-panel");getStyleClass().add("precision-settings-card");
        var heading=new Label(t.t("vaultimport.heading"));heading.getStyleClass().add("mt-section-title");
        var json=label("jsonRoot");var jp=new Label(paths.jsonVaultRoot().toString());jp.setWrapText(true);jp.setId("settings-json-vault-root");
        var notes=label("noteRoot");var np=new Label(paths.quickNoteVaultRoot().toString());np.setWrapText(true);np.setId("settings-note-vault-root");
        kind.getItems().setAll(LocalVaultImporter.Kind.values());kind.setValue(LocalVaultImporter.Kind.NOTES);kind.setId("vault-import-kind");
        kind.setConverter(new javafx.util.StringConverter<>(){public String toString(LocalVaultImporter.Kind value){return value==null?"":t.t("vaultimport.kind."+value.name());}public LocalVaultImporter.Kind fromString(String value){return null;}});
        kind.disableProperty().bind(busy);
        var choose=new Button(t.t("vaultimport.preview"));choose.setId("vault-import-preview");choose.disableProperty().bind(busy);
        choose.setOnAction(e->{var chooser=new DirectoryChooser();chooser.setTitle(t.t("vaultimport.choose"));var f=chooser.showDialog(getScene()==null?null:getScene().getWindow());if(f!=null)previewAt(f.toPath());});
        confirm=new Button(t.t("vaultimport.confirm"));confirm.setId("vault-import-confirm");confirm.getStyleClass().add("primary");confirm.setDisable(true);
        confirm.setOnAction(e->{
            if(preview==null||busy.get())return;
            var dialog=new Alert(Alert.AlertType.CONFIRMATION,t.t("vaultimport.confirmHint"),ButtonType.OK,ButtonType.CANCEL);
            if(dialog.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK)importConfirmed();
        });
        var cancel=new Button(t.t("backup.cancel"));cancel.disableProperty().bind(busy.not());cancel.setOnAction(e->{cancelled.set(true);status.setText(t.t("backup.cancelling"));});
        kind.valueProperty().addListener((o,a,b)->{preview=null;files.getItems().clear();summary.setText("");confirm.setDisable(true);});
        busy.addListener((o,a,b)->confirm.setDisable(b||preview==null));
        files.setId("vault-import-files");files.setPrefHeight(160);status.setId("vault-import-status");result.setId("vault-import-result");summary.setId("vault-import-summary");
        for(var l:java.util.List.of(status,summary,result))l.setWrapText(true);
        getChildren().addAll(heading,json,jp,notes,np,new Separator(),label("hint"),new FlowPane(8,8,kind,choose,confirm,cancel),summary,files,status,result);
    }
    private Label label(String key){var l=new Label(t.t("vaultimport."+key));l.setWrapText(true);return l;}
    private boolean stop(){return cancelled.get()||closed.get()||Thread.currentThread().isInterrupted();}
    private boolean begin(){if(busy.get()||closed.get())return false;cancelled.set(false);busy.set(true);status.setText(t.t("backup.processing"));result.setText("");return true;}
    private void fail(){Platform.runLater(()->{if(closed.get())return;busy.set(false);status.setText(t.t(cancelled.get()?"backup.cancelled":"vaultimport.failed"));});}
    void previewAt(Path source){
        if(!begin())return;preview=null;summary.setText("");files.getItems().clear();var current=kind.getValue();
        ex.io().submit(()->{try{var p=importer.preview(source,current,this::stop);Platform.runLater(()->{
            if(closed.get())return;preview=p;int attachments=(int)p.items().stream().filter(LocalVaultImporter.Item::attachment).count();
            summary.setText((p.items().size()-attachments)+" "+t.t("vaultimport.documents")+" · "+attachments+" "+t.t("vaultimport.attachments")+" · "+p.skipped()+" "+t.t("vaultimport.skipped"));
            files.getItems().setAll(p.items().stream().map(i->i.sourceRelative()+" → "+i.targetRelative()+" · "+i.bytes()+" B").toList());busy.set(false);status.setText(t.t("vaultimport.ready"));
        });}catch(Exception e){fail();}});
    }
    void importConfirmed(){
        if(preview==null||!begin())return;var p=preview;
        ex.io().submit(()->{try{var r=importer.importConfirmed(p,this::stop);Platform.runLater(()->{
            if(closed.get())return;preview=null;busy.set(false);status.setText(t.t("vaultimport.complete"));result.setText(r.directory()+"\n"+r.documents()+" "+t.t("vaultimport.documents")+" · "+r.attachments()+" "+t.t("vaultimport.attachments")+" · "+r.skipped()+" "+t.t("vaultimport.skipped"));
        });}catch(Exception e){fail();}});
    }
    void close(){closed.set(true);cancelled.set(true);preview=null;}
}

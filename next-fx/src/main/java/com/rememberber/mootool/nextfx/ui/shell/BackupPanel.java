package com.rememberber.mootool.nextfx.ui.shell;

import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.beans.property.SimpleBooleanProperty;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.stage.*;
import java.nio.file.Path;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/** All I/O is off the FX thread, with an explicit validate-preview-recover flow. */
final class BackupPanel extends VBox {
    private final Translator t;private final AppPaths paths;private final AppExecutors ex;private final BackupService service;
    private final AtomicBoolean closed=new AtomicBoolean(),cancelled=new AtomicBoolean();
    private final SimpleBooleanProperty busy=new SimpleBooleanProperty(false);
    private final CheckBox settings,db,vaults,images;
    private final Label status=new Label(),summary=new Label(),recovered=new Label();
    private final Button restore,openRecovery;
    private Path recoveredPath;private com.rememberber.mootool.nextfx.domain.image.DirectoryIdentity recoveredIdentity;
    private BackupService.Preview preview;private Path source;
    BackupPanel(Translator t,AppPaths paths,SqliteDatabase database,AppExecutors ex){
        super(10);this.t=t;this.paths=paths;this.ex=ex;service=new BackupService(paths,database);
        getStyleClass().add("precision-settings-card");setId("backup-panel");
        settings=option("settings",true);db=option("database",false);vaults=option("vaults",true);images=option("images",true);
        db.setId("backup-include-database");
        var heading=new Label(t.t("backup.heading"));heading.getStyleClass().add("mt-section-title");
        var info=label("hint");var privateNote=label("privacy");privateNote.getStyleClass().add("mt-muted");
        var create=new Button(t.t("backup.create"));create.setId("backup-create");create.getStyleClass().add("primary");create.disableProperty().bind(busy);
        create.setOnAction(e->{var chooser=new FileChooser();chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter("MooTool FX ZIP","*.zip"));chooser.setInitialFileName("MooTool-Next-FX-backup.zip");var f=chooser.showSaveDialog(window());if(f!=null)createAt(f.toPath());});
        var inspect=new Button(t.t("backup.inspect"));inspect.setId("backup-inspect");inspect.disableProperty().bind(busy);
        inspect.setOnAction(e->{var chooser=new FileChooser();chooser.getExtensionFilters().add(new FileChooser.ExtensionFilter("MooTool FX ZIP","*.zip"));var f=chooser.showOpenDialog(window());if(f!=null)inspectAt(f.toPath());});
        restore=new Button(t.t("backup.recover"));restore.setId("backup-recover");restore.getStyleClass().add("primary");restore.setDisable(true);
        restore.setOnAction(e->{
            if(busy.get()||preview==null)return;
            var chooser=new DirectoryChooser();chooser.setTitle(t.t("backup.destination"));var dir=chooser.showDialog(window());if(dir==null)return;
            var confirm=new Alert(Alert.AlertType.CONFIRMATION,t.t("backup.confirm"),ButtonType.OK,ButtonType.CANCEL);
            if(confirm.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK)recoverAt(dir.toPath());
        });
        openRecovery=new Button(t.t("backup.openRecovery"));openRecovery.setId("backup-open-recovery");openRecovery.setDisable(true);openRecovery.setOnAction(e->openRecovered());
        var cancel=new Button(t.t("backup.cancel"));cancel.setId("backup-cancel");cancel.disableProperty().bind(busy.not());cancel.setOnAction(e->{cancelled.set(true);status.setText(t.t("backup.cancelling"));});
        busy.addListener((o,a,b)->restore.setDisable(b||preview==null));
        status.setId("backup-status");summary.setId("backup-preview");recovered.setId("backup-recovered");for(var label:java.util.List.of(status,summary,recovered)){label.setWrapText(true);label.visibleProperty().bind(label.textProperty().isNotEmpty());label.managedProperty().bind(label.visibleProperty());}
        var choose=new VBox(7,settings,db,vaults,images);
        getChildren().addAll(heading,info,choose,privateNote,new FlowPane(8,8,create,cancel),new Separator(),label("recoverHint"),new FlowPane(8,8,inspect,restore),summary,status,recovered,openRecovery);
    }
    private Window window(){return getScene()==null?null:getScene().getWindow();}
    private CheckBox option(String key,boolean selected){var b=new CheckBox(t.t("backup.scope."+key));b.setSelected(selected);b.disableProperty().bind(busy);return b;}
    private Label label(String key){var l=new Label(t.t("backup."+key));l.setWrapText(true);return l;}
    private boolean live(){return !closed.get();}
    private boolean stop(){return cancelled.get()||closed.get()||Thread.currentThread().isInterrupted();}
    private boolean begin(){if(busy.get()||closed.get())return false;cancelled.set(false);busy.set(true);status.setText(t.t("backup.processing"));recovered.setText("");recoveredPath=null;recoveredIdentity=null;openRecovery.setDisable(true);return true;}
    private void fail(Exception failure){Platform.runLater(()->{if(!live())return;busy.set(false);status.setText(t.t(cancelled.get()?"backup.cancelled":"backup.failed"));});}
    void createAt(Path dest){
        if(!begin())return;
        var selection=new BackupService.Selection(settings.isSelected(),db.isSelected(),vaults.isSelected(),images.isSelected());
        ex.io().submit(()->{try{
            var result=service.create(dest,selection,this::stop);
            Platform.runLater(()->{if(!live())return;busy.set(false);status.setText(t.t("backup.created")+" · "+size(result.totalBytes())+" · "+result.manifest().files().size());});
        }catch(Exception e){fail(e);}});
    }
    void inspectAt(Path archive){
        if(!begin())return;preview=null;source=null;summary.setText("");restore.setDisable(true);
        ex.io().submit(()->{try{
            var result=BackupService.inspect(archive,paths.identity(),this::stop);
            Platform.runLater(()->{
                if(!live())return;preview=result;source=archive;busy.set(false);summary.setText(format(result));restore.setDisable(false);status.setText(t.t("backup.verified"));
            });
        }catch(Exception e){fail(e);}});
    }
    void recoverAt(Path parent){
        if(preview==null||source==null||!begin())return;var expected=preview;var archive=source;
        ex.io().submit(()->{try{
            var destination=service.recover(archive,expected,parent,this::stop);var identity=com.rememberber.mootool.nextfx.domain.image.DirectoryIdentity.read(destination);boolean launcher=RecoveredProfileLauncher.currentLauncher().isPresent();
            Platform.runLater(()->{if(!live())return;busy.set(false);status.setText(t.t("backup.recovered"));recoveredPath=destination;recoveredIdentity=identity;openRecovery.setDisable(!launcher);recovered.setText(destination.toString()+"\n"+t.t("backup.launchHint")+"\n--data-root=\""+destination+"\"");});
        }catch(Exception e){fail(e);}});
    }
    private void openRecovered(){
        if(recoveredPath==null||recoveredIdentity==null||busy.get())return;
        var confirmation=new Alert(Alert.AlertType.CONFIRMATION,t.t("backup.openConfirm"),ButtonType.OK,ButtonType.CANCEL);
        if(confirmation.showAndWait().orElse(ButtonType.CANCEL)!=ButtonType.OK)return;
        var destination=recoveredPath;var identity=recoveredIdentity;openRecovery.setDisable(true);
        ex.io().submit(()->{try{RecoveredProfileLauncher.open(destination,identity);Platform.runLater(()->{if(live())status.setText(t.t("backup.opened"));});}
            catch(Exception e){Platform.runLater(()->{if(live()){status.setText(t.t("backup.openFailed"));openRecovery.setDisable(false);}});}});
    }
    private String format(BackupService.Preview p){
        var m=p.manifest();var s=m.selection();var scopes=new java.util.ArrayList<String>();
        if(s.settings())scopes.add(t.t("backup.scope.settings"));if(s.database())scopes.add(t.t("backup.scope.database"));if(s.vaults())scopes.add(t.t("backup.scope.vaults"));if(s.images())scopes.add(t.t("backup.scope.images"));
        return m.productId()+" · "+m.appVersion()+" · "+m.profile()+"\n"+m.createdAt()+" · schema "+m.dbSchema()+"\n"+m.files().size()+" "+t.t("backup.files")+" · "+size(p.totalBytes())+"\n"+String.join(" · ",scopes);
    }
    private String size(long bytes){return String.format(Locale.ROOT,"%.2f MiB",bytes/1048576.0);}
    void close(){closed.set(true);cancelled.set(true);preview=null;source=null;}
}

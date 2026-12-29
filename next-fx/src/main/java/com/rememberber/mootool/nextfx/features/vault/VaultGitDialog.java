package com.rememberber.mootool.nextfx.features.vault;

import com.rememberber.mootool.nextfx.infrastructure.VaultGit;
import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.stage.Window;
import java.nio.file.Path;
import java.util.function.BooleanSupplier;

/** Git never runs from editor auto-save. Every write/network request is an explicit dialog action. */
public final class VaultGitDialog {
    private VaultGitDialog(){}
    public static void show(Translator t,AppExecutors workers,Path root,Window owner,BooleanSupplier writable,Runnable refresh){
        var git=new VaultGit(root);Dialog<Void> dialog=new Dialog<>();dialog.setTitle(t.t("vault.git.title"));
        if(owner!=null)dialog.initOwner(owner);dialog.getDialogPane().getButtonTypes().add(ButtonType.CLOSE);
        TextArea output=new TextArea();output.setEditable(false);output.setWrapText(false);output.setPrefSize(700,360);output.getStyleClass().add("mt-code-area");
        Label location=new Label(root.toString());location.setWrapText(true);Label hint=new Label(t.t("vault.git.hint"));hint.setWrapText(true);
        ComboBox<VaultGit.Action> action=new ComboBox<>();action.getItems().setAll(VaultGit.Action.values());action.setValue(VaultGit.Action.STATUS);
        action.setCellFactory(list->cell(t));action.setButtonCell(cell(t));
        TextField message=new TextField();message.setPromptText(t.t("vault.git.message"));HBox.setHgrow(message,Priority.ALWAYS);
        Button run=new Button(t.t("vault.git.run"));run.getStyleClass().add("primary");
        VBox body=new VBox(8,location,hint,new HBox(6,action,message,run),output);body.setPadding(new Insets(12));VBox.setVgrow(output,Priority.ALWAYS);dialog.getDialogPane().setContent(body);
        java.util.function.Consumer<Boolean> busy=value->{
            run.setDisable(value);action.setDisable(value);message.setDisable(value);
            dialog.getDialogPane().lookupButton(ButtonType.CLOSE).setDisable(value);
        };
        run.setOnAction(e->{
            var chosen=action.getValue();boolean readOnly=chosen==VaultGit.Action.STATUS||chosen==VaultGit.Action.DIFF||chosen==VaultGit.Action.HISTORY;
            if(!readOnly&&!writable.getAsBoolean()){output.setText(t.t("note.saveFirst"));return;}
            boolean network=chosen==VaultGit.Action.PULL||chosen==VaultGit.Action.PUSH;
            String argument=message.getText();
            java.util.function.Consumer<String> execute=destination->{
                if(!readOnly){
                    String warning=t.t("vault.git.confirm."+chosen.name());
                    if(destination!=null)warning+="\n\n"+t.t("vault.git.destination")+": "+destination;
                    Alert confirm=new Alert(Alert.AlertType.CONFIRMATION,warning,ButtonType.OK,ButtonType.CANCEL);
                    if(dialog.getDialogPane().getScene()!=null)confirm.initOwner(dialog.getDialogPane().getScene().getWindow());
                    if(confirm.showAndWait().orElse(ButtonType.CANCEL)!=ButtonType.OK||!writable.getAsBoolean()){busy.accept(false);return;}
                }
                busy.accept(true);output.setText(t.t("json.busy"));
                workers.io().submit(()->{
                    try{
                        if(destination!=null&&!destination.equals(git.destination()))throw new java.io.IOException("Configured upstream changed; review and confirm again");
                        var result=git.perform(chosen,argument);
                        Platform.runLater(()->{if(!dialog.isShowing())return;output.setText((result.ok()?"":t.t("vault.git.failed")+" ("+result.code()+")\n")+result.output()+(result.truncated()?"\n…":""));if(!readOnly)refresh.run();});
                    }catch(Exception ex){Platform.runLater(()->{if(dialog.isShowing())output.setText(t.t("vault.git.failed")+" · "+ex.getMessage());});}
                    finally{Platform.runLater(()->busy.accept(false));}
                });
            };
            if(network){
                busy.accept(true);output.setText(t.t("json.busy"));
                workers.io().submit(()->{
                    try{String destination=git.destination();Platform.runLater(()->{if(dialog.isShowing())execute.accept(destination);});}
                    catch(Exception ex){Platform.runLater(()->{output.setText(t.t("vault.git.failed")+" · "+ex.getMessage());busy.accept(false);});}
                });
            }else execute.accept(null);
        });
        dialog.setOnCloseRequest(e->{if(run.isDisabled())e.consume();});dialog.showAndWait();
    }
    private static ListCell<VaultGit.Action> cell(Translator t){return new ListCell<>(){@Override protected void updateItem(VaultGit.Action item,boolean empty){super.updateItem(item,empty);setText(empty||item==null?null:t.t("vault.git."+item.name()));}};}
}

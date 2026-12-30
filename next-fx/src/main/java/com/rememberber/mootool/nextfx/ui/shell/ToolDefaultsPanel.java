package com.rememberber.mootool.nextfx.ui.shell;

import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.SettingsCategory;
import com.rememberber.mootool.nextfx.infrastructure.SettingsStore;
import com.rememberber.mootool.nextfx.infrastructure.ToolDefaults;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.Node;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import java.util.List;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;

/** Explicit saved defaults for future workspaces; changing them never runs tools or edits a document. */
final class ToolDefaultsPanel extends VBox {
    private final Translator t;private final SettingsStore store;private final AppExecutors ex;private final Runnable changed;private final SettingsCategory category;
    private final GridPane form=new GridPane();private final Label status=new Label();
    private final Button save=new Button(),reset=new Button();
    private Supplier<UnaryOperator<ToolDefaults>> proposed;private UnaryOperator<ToolDefaults> resetter;
    private int row;
    ToolDefaultsPanel(Translator t,SettingsStore store,AppExecutors ex,SettingsCategory category,Runnable changed){
        super(12);this.t=t;this.store=store;this.ex=ex;this.changed=changed;this.category=category;setId("defaults-"+category.id());getStyleClass().add("precision-settings-card");
        form.setHgap(12);form.setVgap(10);form.setMaxWidth(Double.MAX_VALUE);
        var labels=new ColumnConstraints();labels.setMinWidth(105);labels.setPrefWidth(155);var controls=new ColumnConstraints();controls.setHgrow(Priority.ALWAYS);controls.setFillWidth(true);form.getColumnConstraints().addAll(labels,controls);
        status.setId("defaults-status");status.setWrapText(true);status.visibleProperty().bind(status.textProperty().isNotEmpty());status.managedProperty().bind(status.visibleProperty());
        save.setText(t.t("defaults.save"));save.setId("defaults-save");save.getStyleClass().add("primary");
        reset.setText(t.t("defaults.reset"));reset.setId("defaults-reset");
        build();
        save.setOnAction(e->{try{persist(proposed.get(),false);}catch(RuntimeException invalid){status.setText(t.t("defaults.invalid"));}});
        reset.setOnAction(e->{
            var d=new Alert(Alert.AlertType.CONFIRMATION,t.t("defaults.resetConfirm"),ButtonType.OK,ButtonType.CANCEL);
            if(d.showAndWait().orElse(ButtonType.CANCEL)==ButtonType.OK)persist(resetter,true);
        });
        var hint=new Label(t.t("defaults.hint."+category.id()));hint.setWrapText(true);hint.getStyleClass().add("mt-muted");
        var note=new Label(t.t("defaults.help"));note.setWrapText(true);
        getChildren().addAll(hint,form,new FlowPane(8,8,save,reset),status,note);
    }
    private void build(){form.getChildren().clear();row=0;
        switch(category){
            case NETWORK -> network();
            case RUNTIME -> runtime();
            case TOOLS -> tools();
            case SHORTCUTS -> shortcuts();
            default -> throw new IllegalArgumentException("settings");
        }
    }
    private void put(String key,Node input){
        var label=new Label(t.t("defaults."+key));label.setWrapText(true);label.setLabelFor(input);form.add(label,0,row);form.add(input,1,row++);
    }
    private ComboBox<String> choice(String key,String current,String... values){
        var box=new ComboBox<String>();box.getItems().setAll(values);box.setValue(current);box.setId("default-"+key);box.setMaxWidth(Double.MAX_VALUE);
        box.setConverter(new javafx.util.StringConverter<>(){public String toString(String value){if(value==null)return "";return switch(key){
            case "proxy"->t.t("defaults.proxy."+value);
            case "translationFrom","translationTo"->t.t("translatefx.lang."+value.toLowerCase(java.util.Locale.ROOT));
            case "translationProvider"->value.equals("GOOGLE_CLOUD")?"Google Cloud Translation":"Microsoft Azure Translator";
            case "searchKey","settingsKey","findKey"->switch(value){case "SLASH"->"/";case "COMMA"->",";case "SEMICOLON"->";";default->value;};
            default->value;
        };}public String fromString(String value){return value;}});
        put(key,box);return box;
    }
    private TextField field(String key,String current,int max){
        var value=edit(key,current,max);put(key,value);return value;
    }
    private TextField edit(String key,String current,int max){
        var value=new TextField(current);value.setId("default-"+key);value.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=max?c:null));value.setMaxWidth(Double.MAX_VALUE);return value;
    }
    private TextField number(String key,int current){var value=field(key,Integer.toString(current),6);return value;}
    private CheckBox bool(String key,boolean current){var value=new CheckBox();value.setSelected(current);value.setId("default-"+key);put(key,value);return value;}
    private TextField executable(String key,String current){
        var value=edit(key,current,4096);value.setPromptText(t.t("defaults.pathHint"));
        var choose=new Button(t.t("defaults.choose"));choose.setOnAction(e->{var f=new FileChooser().showOpenDialog(getScene()==null?null:getScene().getWindow());if(f!=null)value.setText(f.getAbsolutePath());});
        var pair=new HBox(6,value,choose);HBox.setHgrow(value,Priority.ALWAYS);put(key,pair);return value;
    }
    private int integer(TextField f){return Integer.parseInt(f.getText().strip());}
    private void network(){
        var n=store.toolDefaults().network();var timeout=number("httpTimeout",n.httpTimeout());
        var proxy=choice("proxy",n.proxyMode(),"DIRECT","SYSTEM","HTTP");var host=field("proxyHost",n.proxyHost(),253);var port=number("proxyPort",n.proxyPort());
        host.disableProperty().bind(proxy.valueProperty().isNotEqualTo("HTTP"));port.disableProperty().bind(proxy.valueProperty().isNotEqualTo("HTTP"));
        var redirect=bool("redirects",n.followSameOrigin());var translate=bool("translationProxy",n.translationSystemProxy());
        proposed=()->{var next=new ToolDefaults.Network(integer(timeout),proxy.getValue(),host.getText().strip(),integer(port),redirect.isSelected(),translate.isSelected());return d->d.withNetwork(next);};
        resetter=d->d.withNetwork(ToolDefaults.defaults().network());
    }
    private void runtime(){
        var r=store.toolDefaults().runtime();var java=executable("java",r.javaPath());var groovy=executable("groovy",r.groovyPath());var python=executable("python",r.pythonPath());var node=executable("node",r.nodePath());var timeout=number("runtimeTimeout",r.timeout());
        proposed=()->{var next=new ToolDefaults.Runtime(java.getText(),groovy.getText(),python.getText(),node.getText(),integer(timeout));return d->d.withRuntime(next);};
        resetter=d->d.withRuntime(ToolDefaults.defaults().runtime());
    }
    private void tools(){
        var r=store.toolDefaults().tools();var size=number("qrSize",r.qrSize());var correction=choice("qrLevel",r.qrLevel(),"L","M","Q","H");var transparent=bool("qrTransparent",r.qrTransparent());
        var provider=choice("translationProvider",r.translationProvider(),"GOOGLE_CLOUD","MICROSOFT_AZURE");
        var extended=store.toolDefaults().extended();
        var from=choice("translationFrom",extended.translationFrom(),java.util.Arrays.stream(com.rememberber.mootool.nextfx.domain.translation.TranslationEngine.Language.values()).map(Enum::name).toArray(String[]::new));
        var to=choice("translationTo",extended.translationTo(),java.util.Arrays.stream(com.rememberber.mootool.nextfx.domain.translation.TranslationEngine.Language.values()).filter(v->!v.name().equals("AUTO")).map(Enum::name).toArray(String[]::new));
        var timeout=number("translationTimeout",extended.translationTimeout());var random=number("randomLength",extended.randomLength());
        var dpi=number("pdfDpi",r.pdfDpi());var pdfQuality=number("pdfQuality",r.pdfQuality());var scale=number("imageScale",r.imageScale());var imageQuality=number("imageQuality",r.imageQuality());
        proposed=()->{var next=new ToolDefaults.Tools(integer(size),correction.getValue(),transparent.isSelected(),provider.getValue(),integer(dpi),integer(pdfQuality),integer(scale),integer(imageQuality));var extra=new ToolDefaults.Extended(from.getValue(),to.getValue(),integer(timeout),integer(random));return d->d.withTools(next).withExtended(extra);};
        resetter=d->d.withTools(ToolDefaults.defaults().tools()).withExtended(ToolDefaults.Extended.defaults());
    }
    private void shortcuts(){
        var s=store.toolDefaults().shortcuts();
        var search=choice("searchKey",s.search(),"K","P","SLASH");var settings=choice("settingsKey",s.settings(),"COMMA","SEMICOLON");var find=choice("findKey",s.find(),"F","G");
        proposed=()->{var next=new ToolDefaults.Shortcuts(search.getValue(),settings.getValue(),find.getValue());return d->d.withShortcuts(next);};
        resetter=d->d.withShortcuts(ToolDefaults.defaults().shortcuts());
    }
    private void persist(UnaryOperator<ToolDefaults> change,boolean rebuilding){
        save.setDisable(true);reset.setDisable(true);form.setDisable(true);status.setText(t.t("backup.processing"));
        ex.io().submit(()->{
            try{store.updateToolDefaults(change);Platform.runLater(()->{changed.run();if(rebuilding)build();status.setText(t.t("defaults.saved"));form.setDisable(false);save.setDisable(false);reset.setDisable(false);});}
            catch(Exception e){Platform.runLater(()->{status.setText(t.t("defaults.failed"));form.setDisable(false);save.setDisable(false);reset.setDisable(false);});}
        });
    }
}

package com.rememberber.mootool.nextfx.features.ua;
import com.rememberber.mootool.nextfx.domain.ua.UaEngine;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.layout.*;
import java.util.List;

public final class UaView extends BorderPane {
    private final TextArea input=new TextArea(),output=new TextArea();
    private final Label status=new Label();
    private final Translator t;
    private static final List<String> PRESETS=List.of(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      "Mozilla/5.0 (Windows NT 10.0; rv:133.0) Gecko/20100101 Firefox/133.0","curl/8.7.1");
    public UaView(Translator t){
      this.t=t;Label title=new Label(t.t("app.nav.uaParse"));title.getStyleClass().add("mt-section-title");
      Label hint=new Label(t.t("ua.hint"));hint.setWrapText(true);
      input.setId("ua-input");input.setWrapText(true);input.setPrefRowCount(4);input.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=UaEngine.LIMIT?c:null));input.getStyleClass().add("mt-code-area");
      output.setId("ua-output");output.setWrapText(true);output.setEditable(false);output.getStyleClass().add("mt-code-area");
      ComboBox<String> presets=new ComboBox<>();presets.getItems().setAll("Chrome · Windows","Safari · iPhone","Chrome · Android","Firefox · Windows","curl");presets.setPromptText(t.t("ua.examples"));
      presets.setOnAction(e->{int i=presets.getSelectionModel().getSelectedIndex();if(i>=0){input.setText(PRESETS.get(i));parse();}});
      Button run=new Button(t.t("ua.parse"));run.setId("ua-parse");run.getStyleClass().add("primary");run.setOnAction(e->parse());
      Button copy=new Button(t.t("editor.menu.copy"));copy.setOnAction(e->{output.selectAll();output.copy();output.deselect();});
      Button clear=new Button(t.t("ua.clear"));clear.setOnAction(e->{input.clear();presets.getSelectionModel().clearSelection();});
      Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
      VBox box=new VBox(12,title,hint,new FlowPane(8,8,presets,run,copy,clear,detach),input,output,status);box.setPadding(new Insets(14));VBox.setVgrow(output,Priority.ALWAYS);setCenter(box);
      input.textProperty().addListener((o,a,b)->{output.clear();status.setText("");});
    }
    private String row(String key,String value){return t.t("ua."+key)+": "+(value.isBlank()?t.t("ua.unknown"):value);}
    private void parse(){try{var r=UaEngine.parse(input.getText());
      output.setText(String.join("\n",row("browser",r.browser()),row("version",r.browserVersion()),row("engine",r.engine()),row("engineVersion",r.engineVersion()),row("os",r.os()),row("osVersion",r.osVersion()),row("device",r.device()),row("brand",r.brand()),row("model",r.model()),row("mobile",r.mobileMarker()?t.t("ua.present"):t.t("ua.absent")),row("bot",r.botMarker()?t.t("ua.present"):t.t("ua.absent"))));
      status.setText(t.t("ua.local"));
    }catch(IllegalArgumentException e){output.clear();status.setText(t.t("ua.invalid"));}}
}

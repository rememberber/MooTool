package com.rememberber.mootool.nextfx.ui.shell;

import com.rememberber.mootool.nextfx.app.ToolRegistry;
import com.rememberber.mootool.nextfx.domain.ToolDefinition;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.input.KeyCode;
import javafx.scene.input.KeyEvent;
import javafx.scene.layout.VBox;
import javafx.stage.Window;
import java.util.Locale;
import java.util.List;
import java.util.Optional;

public final class CommandPalette {
    private CommandPalette() {}
    public static List<ToolDefinition> search(String text, Translator t) {
        String q = text == null ? "" : text.trim().toLowerCase(Locale.ROOT);
        var aliases = ToolRegistry.search(q);
        return ToolRegistry.all().stream().filter(d -> q.isEmpty() || aliases.contains(d) || t.t(d.titleKey()).toLowerCase(Locale.ROOT).contains(q)).toList();
    }
    static Optional<ToolId> show(Window owner, Translator t, List<String> stylesheets, List<String> classes) {
        Dialog<ToolId> dialog = new Dialog<>(); dialog.initOwner(owner); dialog.setTitle(t.t("app.search.title"));
        DialogPane pane = dialog.getDialogPane(); pane.getStylesheets().addAll(stylesheets); pane.getStyleClass().addAll(classes);
        TextField query = new TextField(); query.setPromptText(t.t("app.search.placeholder")); query.setAccessibleText(t.t("app.search.title"));
        ListView<ToolDefinition> results = new ListView<>(); results.setPrefHeight(330); results.setPrefWidth(460);
        results.setPlaceholder(new Label(t.t("app.search.empty")));
        results.setCellFactory(l -> new ListCell<>() { @Override protected void updateItem(ToolDefinition d, boolean empty) {super.updateItem(d,empty);setText(empty?null:t.t(d.titleKey()));setGraphic(empty?null:new ToolGlyph(d.id()));} });
        Runnable refresh = () -> { results.getItems().setAll(search(query.getText(),t)); if (!results.getItems().isEmpty()) results.getSelectionModel().selectFirst(); };
        query.textProperty().addListener((o,a,b)->refresh.run()); refresh.run();
        ButtonType open = new ButtonType(t.t("precision.open"), ButtonBar.ButtonData.OK_DONE);
        ButtonType cancel = new ButtonType(t.t("precision.cancel"), ButtonBar.ButtonData.CANCEL_CLOSE);
        pane.getButtonTypes().addAll(open,cancel);
        pane.lookupButton(open).disableProperty().bind(results.getSelectionModel().selectedItemProperty().isNull());
        dialog.setResultConverter(button -> button == open && results.getSelectionModel().getSelectedItem()!=null ? results.getSelectionModel().getSelectedItem().id() : null);
        query.addEventFilter(KeyEvent.KEY_PRESSED,e->{ if(e.getCode()==KeyCode.DOWN){results.requestFocus();e.consume();} else if(e.getCode()==KeyCode.ENTER && results.getSelectionModel().getSelectedItem()!=null){((Button)pane.lookupButton(open)).fire();e.consume();}});
        results.setOnMouseClicked(e->{if(e.getClickCount()==2 && results.getSelectionModel().getSelectedItem()!=null)((Button)pane.lookupButton(open)).fire();});
        VBox box = new VBox(10, query,results);box.setPadding(new Insets(8));pane.setContent(box);
        dialog.setOnShown(e->Platform.runLater(query::requestFocus)); return dialog.showAndWait();
    }
}

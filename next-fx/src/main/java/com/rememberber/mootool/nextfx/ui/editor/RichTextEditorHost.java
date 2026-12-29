package com.rememberber.mootool.nextfx.ui.editor;

import com.rememberber.mootool.nextfx.application.DocumentSession;
import com.rememberber.mootool.nextfx.domain.editor.ColumnEdits;
import com.rememberber.mootool.nextfx.domain.editor.FindMatch;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.Node;
import javafx.scene.control.ContextMenu;
import javafx.scene.control.MenuItem;
import javafx.scene.control.SeparatorMenuItem;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.scene.input.InputMethodEvent;
import javafx.scene.input.KeyCode;
import javafx.scene.input.KeyEvent;
import javafx.scene.input.MouseEvent;
import javafx.scene.layout.StackPane;
import org.fxmisc.flowless.VirtualizedScrollPane;
import org.fxmisc.richtext.CodeArea;
import org.fxmisc.richtext.LineNumberFactory;
import org.fxmisc.richtext.model.StyleSpansBuilder;
import com.rememberber.mootool.nextfx.domain.json.JsonHighlight;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

public final class RichTextEditorHost implements EditorHost {

    private final CodeArea area = new CodeArea();
    private final VirtualizedScrollPane<CodeArea> scroll = new VirtualizedScrollPane<>(area);
    private final StackPane root = new StackPane(scroll);
    private final List<Consumer<EditorSnapshot>> listeners = new ArrayList<>();
    private DocumentSession document;
    private String origin;
    private boolean applying;
    private Integer columnAnchorLine;
    private Integer columnAnchorColumn;
    private boolean composing;

    public RichTextEditorHost() {
        this(new Translator("en_US"));
    }

    public RichTextEditorHost(Translator translator) {
        area.setParagraphGraphicFactory(LineNumberFactory.get(area));
        area.setWrapText(true);
        area.getStyleClass().add("mt-code-area");
        root.getStyleClass().add("mt-editor-host");
        StackPane.setMargin(scroll, Insets.EMPTY);
        area.plainTextChanges().subscribe(change -> {
            if (applying || composing || document == null) {
                return;
            }
            document.replaceText(area.getText(), area.getCaretPosition(), area.getAnchor());
            publish();
        });
        area.addEventFilter(InputMethodEvent.INPUT_METHOD_TEXT_CHANGED, event -> {
            composing = event.getComposed() != null && !event.getComposed().isEmpty();
        });
        area.addEventFilter(KeyEvent.KEY_PRESSED, this::onKeyPressed);
        area.selectionProperty().addListener((obs, oldSelection, newSelection) -> {
            if (!applying && document != null) {
                document.restoreView(area.getCaretPosition(), area.getAnchor(),
                        area.firstVisibleParToAllParIndex(), area.getEstimatedScrollX());
            }
        });
        ContextMenu menu = new ContextMenu();
        MenuItem undo = menuItem(translator, "editor.menu.undo", area::undo);
        MenuItem redo = menuItem(translator, "editor.menu.redo", area::redo);
        MenuItem cut = menuItem(translator, "editor.menu.cut", area::cut);
        MenuItem copy = menuItem(translator, "editor.menu.copy", area::copy);
        MenuItem paste = menuItem(translator, "editor.menu.paste", area::paste);
        MenuItem selectAll = menuItem(translator, "editor.menu.selectAll", area::selectAll);
        menu.getItems().setAll(undo, redo, new SeparatorMenuItem(), cut, copy, paste, new SeparatorMenuItem(), selectAll);
        menu.setOnShowing(event -> {
            undo.setText(translator.t("editor.menu.undo"));
            redo.setText(translator.t("editor.menu.redo"));
            cut.setText(translator.t("editor.menu.cut"));
            copy.setText(translator.t("editor.menu.copy"));
            paste.setText(translator.t("editor.menu.paste"));
            selectAll.setText(translator.t("editor.menu.selectAll"));
            undo.setDisable(!area.isEditable() || !area.isUndoAvailable());
            redo.setDisable(!area.isEditable() || !area.isRedoAvailable());
            cut.setDisable(!area.isEditable() || area.getSelection().getLength() == 0);
            copy.setDisable(area.getSelection().getLength() == 0);
            paste.setDisable(!area.isEditable());
        });
        area.setContextMenu(menu);
        area.addEventFilter(MouseEvent.MOUSE_PRESSED, event -> {
            if (event.isAltDown()) {
                columnAnchorLine = area.getCurrentParagraph();
                columnAnchorColumn = ColumnEdits.visualColumn(
                        area.getParagraph(area.getCurrentParagraph()).getText(),
                        area.getCaretColumn(),
                        4
                );
            } else {
                columnAnchorLine = null;
                columnAnchorColumn = null;
            }
        });
    }

    @Override
    public Node view() {
        return root;
    }

    @Override
    public EditorSnapshot snapshot() {
        String documentId = document == null ? "" : document.documentId();
        long revision = document == null ? 0 : document.revision();
        return new EditorSnapshot(
                documentId,
                revision,
                area.getText(),
                area.getCaretPosition(),
                area.getAnchor(),
                area.firstVisibleParToAllParIndex(),
                area.getEstimatedScrollX(),
                area.isWrapText()
        );
    }

    @Override
    public void openDocument(DocumentSession document) {
        boolean changedDocument = this.document != document;
        this.document = document;
        applying = true;
        try {
            if (changedDocument || !area.getText().equals(document.text())) {
                area.replaceText(document.text());
                // Loading a document is not a user edit and must not merge with the first undo.
                area.getUndoManager().forgetHistory();
            }
            int caret = Math.min(document.caret(), area.getLength());
            int anchor = Math.min(document.anchor(), area.getLength());
            area.selectRange(anchor, caret);
            area.setWrapText(document.wrap());
            area.showParagraphAtTop(document.firstVisibleParagraph());
        } finally {
            applying = false;
        }
        area.requestFollowCaret();
    }

    @Override
    public void setText(String text, String origin) {
        this.origin = origin;
        area.getUndoManager().preventMerge();
        applying = true;
        try {
            int caret = area.getCaretPosition();
            area.replaceText(text == null ? "" : text);
            int next = Math.min(caret, area.getLength());
            area.moveTo(next);
            if (document != null) {
                document.replaceText(area.getText(), next, next);
            }
        } finally {
            applying = false;
            this.origin = null;
            area.getUndoManager().preventMerge();
        }
        publish();
    }

    @Override
    public String text() {
        return area.getText();
    }

    @Override
    public void applyColumnInsert(int startLine, int endLine, int column, String insertion) {
        String next = ColumnEdits.insert(area.getText(), startLine, endLine, column, insertion, 4);
        setText(next, "column-insert");
    }

    @Override
    public void applyColumnDelete(int startLine, int endLine, int startColumn, int endColumn) {
        String next = ColumnEdits.delete(area.getText(), startLine, endLine, startColumn, endColumn, 4);
        setText(next, "column-delete");
    }

    @Override
    public void execute(EditorCommand command) {
        switch (command) {
            case UNDO -> area.undo();
            case REDO -> area.redo();
            case SELECT_ALL -> area.selectAll();
            case FOCUS -> focusEditor();
        }
    }

    @Override
    public void setWrap(boolean wrap) {
        area.setWrapText(wrap);
        if (document != null) {
            document.setWrap(wrap);
        }
    }

    @Override
    public void setFont(String family, double size) {
        String safeFamily = family == null || family.isBlank() ? "Menlo" : family;
        area.setStyle("-fx-font-family: '" + safeFamily.replace("'", "") + "'; -fx-font-size: " + size + "px;");
    }

    @Override
    public void setTheme(boolean dark) {
        area.pseudoClassStateChanged(javafx.css.PseudoClass.getPseudoClass("dark"), dark);
    }

    @Override
    public void focusEditor() {
        if (!Platform.isFxApplicationThread()) {
            Platform.runLater(area::requestFocus);
            return;
        }
        area.requestFocus();
    }

    @Override
    public void onChange(Consumer<EditorSnapshot> listener) {
        listeners.add(listener);
    }

    @Override
    public void close() {
        listeners.clear();
        document = null;
    }

    public void reveal(FindMatch match) {
        if (match == null) {
            return;
        }
        area.selectRange(match.start(), match.end());
        area.requestFollowCaret();
    }

    /** Only paint a result computed for this exact text; never touches document contents/undo. */
    public void setJsonHighlight(String expected,List<JsonHighlight.Token> tokens){
        if(!area.getText().equals(expected)||composing||area.getLength()==0)return;
        StyleSpansBuilder<java.util.Collection<String>> builder=new StyleSpansBuilder<>();int last=0;
        for(var token:tokens){if(token.start()<last||token.end()>expected.length())return;if(token.start()>last)builder.add(List.of(),token.start()-last);builder.add(List.of(token.style()),token.end()-token.start());last=token.end();}
        if(last<expected.length())builder.add(List.of(),expected.length()-last);area.setStyleSpans(0,builder.create());
    }

    public void setEditable(boolean editable) {
        area.setEditable(editable);
        if (!editable) { columnAnchorLine = null; columnAnchorColumn = null; area.getUndoManager().forgetHistory(); }
    }

    public boolean canUndo() {
        return area.isUndoAvailable();
    }

    public boolean canRedo() {
        return area.isRedoAvailable();
    }

    private static MenuItem menuItem(Translator translator, String key, Runnable action) {
        MenuItem item = new MenuItem(translator.t(key));
        item.setId(key);
        item.setOnAction(event -> action.run());
        return item;
    }

    private void onKeyPressed(KeyEvent event) {
        if (event.isShortcutDown() && event.getCode() == KeyCode.A && !event.isAltDown() && !event.isShiftDown()) {
            // Explicit select-all on the real document, never the visible virtualized paragraphs.
            area.selectAll();
            event.consume();
            return;
        }
        if (!area.isEditable() || columnAnchorLine == null || columnAnchorColumn == null || !event.isAltDown()) {
            return;
        }
        if (event.getCode() == KeyCode.BACK_SPACE) {
            applyColumnDelete(
                    columnAnchorLine,
                    area.getCurrentParagraph(),
                    Math.max(0, columnAnchorColumn - 1),
                    columnAnchorColumn
            );
            columnAnchorColumn = Math.max(0, columnAnchorColumn - 1);
            event.consume();
        } else if (event.getText() != null && !event.getText().isEmpty() && !event.isMetaDown() && !event.isControlDown()) {
            applyColumnInsert(columnAnchorLine, area.getCurrentParagraph(), columnAnchorColumn, event.getText());
            columnAnchorColumn += event.getText().length();
            event.consume();
        }
    }

    private void publish() {
        EditorSnapshot snapshot = snapshot();
        for (Consumer<EditorSnapshot> listener : listeners) {
            listener.accept(snapshot);
        }
    }
}

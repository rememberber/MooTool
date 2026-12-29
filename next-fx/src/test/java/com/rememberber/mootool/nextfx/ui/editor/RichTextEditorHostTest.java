package com.rememberber.mootool.nextfx.ui.editor;

import com.rememberber.mootool.nextfx.application.DocumentSession;
import com.rememberber.mootool.nextfx.support.FxSupport;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import javafx.scene.Scene;
import javafx.scene.input.KeyCode;
import javafx.scene.input.KeyEvent;
import javafx.scene.layout.StackPane;
import org.fxmisc.flowless.VirtualizedScrollPane;
import org.fxmisc.richtext.CodeArea;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import static org.assertj.core.api.Assertions.assertThat;

@Tag("ui")
class RichTextEditorHostTest {
    @Test void fullDocumentShortcutAndContextMenuSurviveVirtualization() {
        FxSupport.run(() -> {
            String text = IntStream.range(0,10_000).mapToObj(i -> i + " test 中文 😀").collect(Collectors.joining("\n"));
            DocumentSession document = new DocumentSession("synthetic", text, false);
            try (RichTextEditorHost host = new RichTextEditorHost(new Translator("zh_CN"))) {
                host.openDocument(document);
                StackPane shell = new StackPane(host.view());
                new Scene(shell, 860, 620);
                shell.applyCss();
                shell.layout();
                CodeArea area = (CodeArea) ((VirtualizedScrollPane<?>) ((StackPane) host.view()).getChildren().getFirst()).getContent();
                area.showParagraphAtTop(5000);
                area.moveTo(0);
                boolean mac = System.getProperty("os.name").toLowerCase().contains("mac");
                area.fireEvent(new KeyEvent(KeyEvent.KEY_PRESSED, "a", "a", KeyCode.A, false, !mac, false, mac));
                assertThat(area.getSelectedText()).isEqualTo(text);
                assertThat(host.snapshot().anchor()).isEqualTo(0);
                assertThat(host.snapshot().caret()).isEqualTo(text.length());
                area.deselect();
                var menu = area.getContextMenu();
                assertThat(menu).isNotNull();
                var all = menu.getItems().stream().filter(item -> "editor.menu.selectAll".equals(item.getId())).findFirst().orElseThrow();
                assertThat(all.getText()).isEqualTo("全选");
                all.fire();
                assertThat(area.getSelectedText()).isEqualTo(text);
                area.replaceSelection("synthetic replacement");
                assertThat(host.text()).isEqualTo("synthetic replacement");
                host.execute(EditorCommand.UNDO);
                assertThat(host.text()).isEqualTo(text);
                host.execute(EditorCommand.REDO);
                assertThat(host.text()).isEqualTo("synthetic replacement");
                host.setText("abc\ndef\nghi", "fixture");
                host.applyColumnInsert(0,2,1,"X");
                assertThat(host.text()).isEqualTo("aXbc\ndXef\ngXhi");
                host.execute(EditorCommand.UNDO);
                assertThat(host.text()).isEqualTo("abc\ndef\nghi");
            }
        });
    }
}

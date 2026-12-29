package com.luoboduner.moo.tool.ui.component.textviewer;

import com.formdev.flatlaf.FlatLaf;
import com.formdev.flatlaf.FlatLightLaf;
import org.junit.jupiter.api.Test;
import org.fife.ui.rsyntaxtextarea.SyntaxConstants;
import org.fife.ui.rtextarea.RTextArea;

import javax.swing.*;
import java.awt.*;
import java.awt.event.ActionEvent;
import java.awt.event.InputEvent;
import java.awt.event.KeyEvent;
import java.util.Arrays;

import static org.junit.jupiter.api.Assertions.*;

class QuickNoteRSyntaxTextViewerTest {

    @Test
    void appliesAndClampsLineSpacingFactor() {
        FlatLaf.registerCustomDefaultsSource("themes");
        FlatLightLaf.setup();
        QuickNoteRSyntaxTextViewer viewer = new QuickNoteRSyntaxTextViewer();
        int defaultLineHeight = viewer.getLineHeight();

        viewer.setLineSpacingFactor(1.6f);
        assertEquals(1.6f, viewer.getLineSpacingFactor());
        assertEquals((int) (defaultLineHeight * 1.6f), viewer.getLineHeight());
        assertEquals(defaultLineHeight, viewer.getActualLineHeight());
        assertEquals(1.6f, viewer.getLineHeightMultiplier());

        viewer.setLineSpacingFactor(3.0f);
        assertEquals(2.0f, viewer.getLineSpacingFactor());

        viewer.setLineSpacingFactor(0.5f);
        assertEquals(1.0f, viewer.getLineSpacingFactor());

        viewer.setLineSpacingFactor(Float.NaN);
        assertEquals(1.0f, viewer.getLineSpacingFactor());
    }
    @Test
    void largeDocumentSelectAllUsesActualKeyboardAndPopupActions() throws Exception {
        SwingUtilities.invokeAndWait(() -> {
            FlatLaf.registerCustomDefaultsSource("themes");
            FlatLightLaf.setup();
            QuickNoteRSyntaxTextViewer viewer = new QuickNoteRSyntaxTextViewer();
            boolean previousIgnore = QuickNoteRSyntaxTextViewer.ignoreQuickSave;
            QuickNoteRSyntaxTextViewer.ignoreQuickSave = true;
            try {
                String content = ("Unicode \u4e2d\u6587\u65e5\u672c\u8a9e " + "x".repeat(160) + "\n").repeat(20_000);
                viewer.setText(content);
                viewer.setLineWrap(true);
                viewer.setWrapStyleWord(true);
                viewer.setSize(740, 360);
                viewer.setCaretPosition(content.length() / 2);
                int mask = System.getProperty("os.name").startsWith("Mac")
                        ? InputEvent.META_DOWN_MASK : InputEvent.CTRL_DOWN_MASK;
                KeyStroke selectAll = KeyStroke.getKeyStroke(KeyEvent.VK_A, mask);
                Object actionKey = viewer.getInputMap(JComponent.WHEN_FOCUSED).get(selectAll);
                assertNotNull(actionKey, "Platform select-all binding");
                Action keyboardAction = viewer.getActionMap().get(actionKey);
                assertNotNull(keyboardAction);
                keyboardAction.actionPerformed(new ActionEvent(viewer, ActionEvent.ACTION_PERFORMED, "select-all"));
                assertEquals(0, viewer.getSelectionStart());
                assertEquals(content.length(), viewer.getSelectionEnd());
                assertEquals(content, viewer.getSelectedText());

                viewer.setCaretPosition(content.length() / 2);
                JPopupMenu popup = viewer.getPopupMenu();
                JMenuItem selectAllItem = Arrays.stream(popup.getComponents())
                        .filter(JMenuItem.class::isInstance).map(JMenuItem.class::cast)
                        .filter(item -> item.getAction() == RTextArea.getAction(RTextArea.SELECT_ALL_ACTION))
                        .findFirst().orElseThrow();
                selectAllItem.getAction().actionPerformed(new ActionEvent(viewer,
                        ActionEvent.ACTION_PERFORMED, selectAllItem.getActionCommand()));
                assertEquals(content, viewer.getSelectedText());
                viewer.setCaretPosition(0);
            } finally {
                QuickNoteRSyntaxTextViewer.ignoreQuickSave = previousIgnore;
            }
        });
    }

    @Test
    void nativeLineSpacingPreservesWrappedCjkGeometry() throws Exception {
        SwingUtilities.invokeAndWait(() -> {
            FlatLaf.registerCustomDefaultsSource("themes");
            FlatLightLaf.setup();
            QuickNoteRSyntaxTextViewer viewer = new QuickNoteRSyntaxTextViewer();
            boolean previousIgnore = QuickNoteRSyntaxTextViewer.ignoreQuickSave;
            QuickNoteRSyntaxTextViewer.ignoreQuickSave = true;
            try {
                viewer.setSyntaxEditingStyle(SyntaxConstants.SYNTAX_STYLE_JAVA);
                viewer.setText("// \u4e2d\u6587 \u65e5\u672c\u8a9e " + "long word ".repeat(28) + "\nint n = 42;");
                viewer.setSize(310, 480);
                viewer.setLineWrap(true);
                viewer.setWrapStyleWord(true);
                int actualHeight = viewer.getActualLineHeight();
                viewer.setLineSpacingFactor(1.6f);
                assertEquals(actualHeight, viewer.getActualLineHeight());
                assertEquals((int) (actualHeight * 1.6f), viewer.getLineHeight());
                Rectangle first = viewer.modelToView2D(0).getBounds();
                Rectangle last = viewer.modelToView2D(viewer.getDocument().getLength()).getBounds();
                assertTrue(last.y - first.y >= viewer.getLineHeight() * 2, "Long first line wraps");
                assertTrue(viewer.modelToView2D(3).getBounds().width >= 0);
            } catch (javax.swing.text.BadLocationException ex) {
                throw new AssertionError(ex);
            } finally {
                QuickNoteRSyntaxTextViewer.ignoreQuickSave = previousIgnore;
            }
        });
    }
}

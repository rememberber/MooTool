package com.luoboduner.moo.tool.ui.listener.func;

import com.luoboduner.moo.tool.App;
import com.luoboduner.moo.tool.ui.FuncConsts;
import com.luoboduner.moo.tool.ui.dialog.FavoriteRegexDialog;
import com.luoboduner.moo.tool.ui.form.func.RegexForm;
import com.luoboduner.moo.tool.ui.frame.FavoriteRegexFrame;
import com.luoboduner.moo.tool.util.BoundedRegexUtil;
import com.luoboduner.moo.tool.util.FuncHistoryUtil;
import com.luoboduner.moo.tool.util.I18n;
import com.luoboduner.moo.tool.util.I18nUiUtil;
import com.luoboduner.moo.tool.util.ToolWorkflowText;
import org.apache.commons.lang3.StringUtils;
import org.fife.ui.rsyntaxtextarea.RSyntaxUtilities;

import javax.swing.*;
import javax.swing.event.DocumentEvent;
import javax.swing.event.DocumentListener;
import javax.swing.text.DefaultHighlighter;
import java.awt.*;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutionException;

/** Preview matches and replacements in a bounded background worker; don't run arbitrary regex on EDT. */
public class RegexListener {
    private static Preview preview;
    public static void addListeners() {
        RegexForm form = RegexForm.getInstance();
        preview = new Preview(form);
        form.getRegexTextField().getDocument().addDocumentListener(preview.listener);
        form.getTextArea().getDocument().addDocumentListener(preview.listener);
        form.getMatchTestButton().addActionListener(e -> markAll(true));
        form.getFavoriteBookButton().addActionListener(e -> FavoriteRegexFrame.showWindow());
        form.getAddToFavoriteButton().addActionListener(e -> {
            FavoriteRegexDialog dialog = new FavoriteRegexDialog();
            dialog.pack(); dialog.init(form.getRegexTextField().getText()); dialog.setVisible(true);
        });
        preview.request(false);
    }
    public static void markAll(boolean saveHistory) {
        if (!SwingUtilities.isEventDispatchThread()) { SwingUtilities.invokeLater(() -> markAll(saveHistory)); return; }
        if (preview != null) preview.request(saveHistory);
    }
    private static final class Preview {
        private final RegexForm form;
        private final Timer debounce;
        private final List<Object> highlights = new ArrayList<>();
        private long generation;
        private boolean busy, saveNext;
        private boolean requested;
        final DocumentListener listener = new DocumentListener() {
            public void insertUpdate(DocumentEvent e) { request(false); }
            public void removeUpdate(DocumentEvent e) { request(false); }
            public void changedUpdate(DocumentEvent e) { request(false); }
        };
        Preview(RegexForm form) {
            this.form = form;
            debounce = new Timer(240, e -> launch()); debounce.setRepeats(false);
        }
        void request(boolean save) {
            generation++; requested = true; saveNext = save;
            form.getMatchesLabel().setText("…");
            debounce.restart();
        }
        void launch() {
            if (busy || !requested) return;
            requested = false; busy = true;
            long ticket = generation;
            boolean save = saveNext;
            String pattern = form.getRegexTextField().getText(), input = form.getTextArea().getText();
            String replace = null;
            new SwingWorker<BoundedRegexUtil.Result, Void>() {
                @Override protected BoundedRegexUtil.Result doInBackground() { return BoundedRegexUtil.evaluate(pattern, input, replace); }
                @Override protected void done() {
                    busy = false;
                    if (ticket != generation) { debounce.restart(); return; }
                    clear();
                    try {
                        BoundedRegexUtil.Result result = get();
                        render(result, replace != null);
                        App.config.setRegexText(pattern);
                        App.config.save();
                        RegexForm.saveContent();
                        if (save && StringUtils.isNotBlank(pattern)) {
                            FuncHistoryUtil.save(FuncConsts.REGEX, I18n.get("history.summary.regex"), pattern, input,
                                    I18n.format("regex.matchCountSummary", result.matches().size()));
                            if (RegexForm.getHistoryPanel() != null) RegexForm.getHistoryPanel().refreshListIfVisible();
                        }
                    } catch (Exception e) {
                        Throwable cause = e instanceof ExecutionException && e.getCause() != null ? e.getCause() : e;
                        form.getMatchesLabel().setText("—");
                        form.getMatchesLabel().setToolTipText(cause.getMessage() == null ? cause.getClass().getSimpleName() : cause.getMessage());
                    }
                }
            }.execute();
        }
        void clear() {
            for (Object tag : highlights) form.getTextArea().getHighlighter().removeHighlight(tag);
            highlights.clear();
        }
        void render(BoundedRegexUtil.Result result, boolean replacementEnabled) {
            form.getMatchesLabel().setText(result.matches().size() + (result.truncated() ? "+" : ""));
            StringBuilder details = new StringBuilder();
            var painter = new DefaultHighlighter.DefaultHighlightPainter(new Color(172, 139, 42, 100));
            BoundedRegexUtil.Match near = null;
            int caret = form.getTextArea().getCaretPosition();
            for (int i=0; i<result.matches().size(); i++) {
                var match = result.matches().get(i);
                if (match.end() > match.start()) try { highlights.add(form.getTextArea().getHighlighter().addHighlight(match.start(), match.end(), painter)); } catch (Exception ignored) {}
                if (near == null && match.end() >= caret) near = match;
                if (i < 30) details.append("#").append(i+1).append(" [").append(match.start()).append(", ").append(match.end()).append("]\n").append(match.groups());
            }
            if (near != null && !result.matches().isEmpty() && !form.getTextArea().isFocusOwner()) {
                RSyntaxUtilities.selectAndPossiblyCenter(form.getTextArea(), new org.fife.ui.rtextarea.DocumentRange(near.start(), near.end()), false);
            }
        }
    }
}

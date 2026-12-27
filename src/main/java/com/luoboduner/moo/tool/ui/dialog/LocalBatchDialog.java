package com.luoboduner.moo.tool.ui.dialog;

import com.luoboduner.moo.tool.util.ToolWorkflowText;
import javax.swing.*;
import java.awt.*;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CancellationException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.IntConsumer;

/** Ordered local file queue. Cancel stops safely at page/file boundaries; the dialog stays until work has actually stopped. */
public final class LocalBatchDialog {
    private LocalBatchDialog() {}
    public record Outcome(boolean success, long savedBytes, String error) {
        public static Outcome ok(long saved) { return new Outcome(true, saved, ""); }
        public static Outcome failed(String error) { return new Outcome(false, 0, error); }
    }
    public record Result(int succeeded, int attempted, long savedBytes, boolean cancelled, List<String> errors) {}
    public record Progress(int index, int percent, Outcome outcome) {}
    @FunctionalInterface public interface Operation { Outcome run(int index, BooleanSupplier cancelled, IntConsumer progress) throws Exception; }
    public static void run(Component owner, String title, List<String> labels, Operation operation,
                           Consumer<Progress> rowUpdate, Consumer<Result> done) {
        if (labels.isEmpty()) return;
        List<String> items = List.copyOf(labels);
        JDialog dialog = new JDialog(SwingUtilities.getWindowAncestor(owner), title, Dialog.ModalityType.APPLICATION_MODAL);
        dialog.setDefaultCloseOperation(WindowConstants.DO_NOTHING_ON_CLOSE);
        JPanel panel = new JPanel(new BorderLayout(8,8)); panel.setBorder(BorderFactory.createEmptyBorder(14,18,14,18));
        JLabel label = new JLabel(" "); label.putClientProperty("html.disable", true);
        JProgressBar bar = new JProgressBar(0, items.size() * 100); bar.setStringPainted(true);
        JButton cancel = new JButton(ToolWorkflowText.text("Cancel", "取消", "キャンセル"));
        AtomicBoolean stopped = new AtomicBoolean(false);
        cancel.addActionListener(e -> {
            stopped.set(true); cancel.setEnabled(false);
            label.setText(ToolWorkflowText.text("Stopping safely after the current step…", "正在安全停止当前步骤…", "現在の処理を安全に終了中…"));
        });
        panel.add(label, BorderLayout.NORTH); panel.add(bar, BorderLayout.CENTER); panel.add(cancel, BorderLayout.SOUTH);
        dialog.setContentPane(panel); dialog.pack(); dialog.setMinimumSize(new Dimension(410, dialog.getPreferredSize().height)); dialog.setLocationRelativeTo(owner);
        new SwingWorker<Result, Progress>() {
            @Override protected Result doInBackground() {
                int succeeded = 0, attempted = 0; long saved = 0; List<String> errors = new ArrayList<>();
                for (int i=0; i<items.size() && !stopped.get(); i++) {
                    final int index=i; Outcome outcome;
                    publish(new Progress(index, 0, null));
                    try { outcome = operation.run(index, stopped::get, percent -> publish(new Progress(index, Math.max(0, Math.min(99, percent)), null))); }
                    catch (CancellationException e) { stopped.set(true); break; }
                    catch (Exception e) { outcome = Outcome.failed(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()); }
                    attempted++;
                    if (outcome.success()) { succeeded++; saved += outcome.savedBytes(); }
                    else errors.add(items.get(index) + ": " + outcome.error());
                    publish(new Progress(index, 100, outcome));
                }
                return new Result(succeeded, attempted, saved, stopped.get(), List.copyOf(errors));
            }
            @Override protected void process(List<Progress> updates) {
                Progress last = updates.get(updates.size()-1);
                bar.setValue(last.index()*100 + last.percent());
                if (!stopped.get()) label.setText((last.index()+1) + " / " + items.size() + "  " + items.get(last.index()));
                if (rowUpdate != null) updates.forEach(rowUpdate);
            }
            @Override protected void done() {
                dialog.dispose();
                try { done.accept(get()); }
                catch (Exception e) { JOptionPane.showMessageDialog(owner, ToolWorkflowText.text("Local batch failed", "本地批处理失败", "ローカル処理に失敗しました"), title, JOptionPane.ERROR_MESSAGE); }
            }
        }.execute();
        dialog.setVisible(true);
    }
    public static void showSummary(Component owner, String title, Result result, int total) {
        String summary = result.succeeded() + " / " + total + " " + ToolWorkflowText.text("completed", "个已完成", "完了");
        if (result.savedBytes() > 0) summary += "\n" + ToolWorkflowText.text("Size reduction: ", "体积缩减：", "削減サイズ：") + cn.hutool.core.io.FileUtil.readableFileSize(result.savedBytes());
        if (result.cancelled()) summary += "\n" + ToolWorkflowText.text("Cancelled. Completed outputs are retained; incomplete outputs are not published.", "已取消。已完成文件保留，未完成文件不会发布。", "キャンセルしました。完了した出力は保持され、未完了ファイルは保存されません。");
        if (!result.errors().isEmpty()) summary += "\n" + String.join("\n", result.errors().stream().limit(10).toList());
        JTextArea text = new JTextArea(summary, 6, 45); text.setEditable(false); text.setLineWrap(true); text.setWrapStyleWord(true);
        JOptionPane.showMessageDialog(owner, new JScrollPane(text), title, result.errors().isEmpty() ? JOptionPane.INFORMATION_MESSAGE : JOptionPane.WARNING_MESSAGE);
    }
}

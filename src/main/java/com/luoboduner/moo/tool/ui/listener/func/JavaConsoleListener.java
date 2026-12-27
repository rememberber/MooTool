package com.luoboduner.moo.tool.ui.listener.func;

import com.luoboduner.moo.tool.ui.form.func.JavaConsoleForm;
import com.luoboduner.moo.tool.ui.form.func.TimeConvertForm;
import com.luoboduner.moo.tool.util.GroovyConsoleProcess;
import com.luoboduner.moo.tool.util.I18n;
import com.luoboduner.moo.tool.util.PrivacyText;
import lombok.Getter;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.lang3.time.DateFormatUtils;

import javax.swing.*;
import java.util.Date;

@Getter
public class JavaConsoleListener {
    private final JButton run;
    private final JButton clean;
    private final JTextArea codeArea;
    private final JTextArea resultArea;
    private volatile GroovyConsoleProcess active;
    private boolean acceptedTrustWarning;

    public JavaConsoleListener(JButton run, JButton clean, JTextArea codeArea, JTextArea resultArea) {
        this.run = run;
        this.clean = clean;
        this.codeArea = codeArea;
        this.resultArea = resultArea;
    }

    public void addListener() {
        clean.addActionListener(e -> { if (active == null) resultArea.setText(""); });
        run.addActionListener(e -> execute());
        resultArea.setEditable(false);
    }

    public boolean isRunning() { return active != null; }

    public void refreshRunLabel() {
        run.setText(active == null ? I18n.get("java.run") : PrivacyText.text("Cancel", "取消", "キャンセル"));
    }

    public void cancelOnShutdown() {
        GroovyConsoleProcess runner = active;
        if (runner != null) runner.cancelOnShutdown();
    }

    public void cancel() {
        if (active != null) {
            active.cancel();
            run.setEnabled(false);
            run.setText(PrivacyText.text("Cancelling…", "正在取消…", "キャンセル中…"));
        }
    }

    private void execute() {
        if (active != null) { cancel(); return; }
        String code = codeArea.getText();
        if (StringUtils.isBlank(code)) return;
        if (!acceptedTrustWarning) {
            String warning = PrivacyText.text(
                    "Only run code you trust. It runs in a separate JVM, NOT a security sandbox, with your OS permissions. It can access files and the network and launch other processes. Time/output/memory limits do not undo side effects. Continue?",
                    "仅运行你信任的代码。代码在独立 JVM 中运行，但这不是安全沙箱，仍有当前用户的系统权限，可访问文件、网络及启动其他进程。时间、输出与内存限制无法撤销副作用。继续？",
                    "信頼できるコードのみ実行してください。別 JVM で実行しますがセキュリティサンドボックスではなく、現在のユーザー権限でファイル・ネットワークなどにアクセスできます。制限は副作用を元に戻せません。続行しますか？");
            if (JOptionPane.showConfirmDialog(run, warning, I18n.get("common.confirm"), JOptionPane.YES_NO_OPTION,
                    JOptionPane.WARNING_MESSAGE) != JOptionPane.YES_OPTION) return;
            acceptedTrustWarning = true;
        }
        GroovyConsoleProcess runner = new GroovyConsoleProcess();
        active = runner;
        codeArea.setEditable(false);
        clean.setEnabled(false);
        refreshRunLabel();
        resultArea.setText(PrivacyText.text("Running in a separate JVM…", "正在独立 JVM 中执行…", "別 JVM で実行中…"));
        new SwingWorker<GroovyConsoleProcess.Result, Void>() {
            @Override protected GroovyConsoleProcess.Result doInBackground() { return runner.execute(code); }
            @Override protected void done() {
                try {
                    GroovyConsoleProcess.Result result = get();
                    String text = "----- " + DateFormatUtils.format(new Date(), TimeConvertForm.TIME_FORMAT) + " -----\n"
                            + result.output() + "\n" + outcomeText(result);
                    resultArea.setText(text);
                    resultArea.setCaretPosition(0);
                    if (result.outcome() == GroovyConsoleProcess.Outcome.SUCCESS)
                        JavaConsoleForm.saveRunHistory(code, text);
                } catch (Exception failure) {
                    resultArea.setText(PrivacyText.text("Execution failed.", "执行失败。", "実行に失敗しました。"));
                } finally {
                    active = null;
                    codeArea.setEditable(true);
                    clean.setEnabled(true);
                    run.setEnabled(true);
                    refreshRunLabel();
                }
            }
        }.execute();
    }

    private static String outcomeText(GroovyConsoleProcess.Result result) {
        return switch (result.outcome()) {
            case SUCCESS -> PrivacyText.text("Completed", "已完成", "完了");
            case FAILED -> PrivacyText.text("Process exited with error", "子进程异常退出", "プロセスが異常終了しました") + " (" + result.exitCode() + ")";
            case CANCELLED -> PrivacyText.text("Cancelled", "已取消", "キャンセルしました");
            case TIMEOUT -> PrivacyText.text("Time limit reached (30 s)", "超过时间上限（30 秒）", "時間制限（30 秒）に達しました");
            case OUTPUT_LIMIT -> PrivacyText.text("Output limit reached (512 KiB); stopped", "输出达到 512 KiB 上限，已停止", "出力制限（512 KiB）に達したため停止しました");
            case INPUT_LIMIT -> PrivacyText.text("Code exceeds 512 KiB", "代码超出 512 KiB 限制", "コードが 512 KiB を超えています");
            case START_FAILED -> PrivacyText.text("Could not start JVM", "无法启动独立 JVM", "JVM を起動できませんでした");
        };
    }
}

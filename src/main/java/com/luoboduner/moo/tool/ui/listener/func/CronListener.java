package com.luoboduner.moo.tool.ui.listener.func;

import com.luoboduner.moo.tool.util.ToolWorkflowText;
import com.luoboduner.moo.tool.util.I18nUiUtil;
import com.cronutils.model.CronType;
import cn.hutool.log.Log;
import cn.hutool.log.LogFactory;
import com.luoboduner.moo.tool.App;
import com.luoboduner.moo.tool.ui.FuncConsts;
import com.luoboduner.moo.tool.ui.dialog.CommonCronDialog;
import com.luoboduner.moo.tool.ui.dialog.FavoriteCronDialog;
import com.luoboduner.moo.tool.ui.form.func.CronForm;
import com.luoboduner.moo.tool.ui.frame.FavoriteCronFrame;
import com.luoboduner.moo.tool.util.CronExpressionUtil;
import com.luoboduner.moo.tool.util.FuncHistoryUtil;
import com.luoboduner.moo.tool.util.I18n;
import com.luoboduner.moo.tool.util.MsgUtil;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.lang3.exception.ExceptionUtils;

import javax.swing.*;
import javax.swing.event.DocumentEvent;
import java.awt.event.ActionListener;
import java.time.ZonedDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.awt.*;
import java.util.Objects;
import java.util.List;
import java.util.Locale;

/**
 * <pre>
 * CronListener
 * </pre>
 *
 * @author <a href="https://github.com/rememberber">RememBerBer</a>
 * @since 2023/09/03.
 */
public class CronListener {
    private static final Log logger = LogFactory.get();

    public static void addListeners() {
        CronForm cronForm = CronForm.getInstance();
        CronPreview preview = new CronPreview(cronForm);
        // cron转自然语言按钮
        cronForm.getCronToHumanReadableButton().addActionListener(e -> {
            try {
                String cronExpression = cronForm.getCronExpressionTextField().getText();

                String selectedLocaleStr = cronForm.getLocalComboBox().getSelectedItem().toString();

                Locale selectedLocale = switch (cronForm.getLocalComboBox().getSelectedIndex()) {
                    case 0 -> Locale.CHINESE;
                    case 1 -> Locale.ENGLISH;
                    case 2 -> Locale.JAPANESE;
                    default -> Locale.getDefault();
                };
                String description = CronExpressionUtil.describe(cronExpression, selectedLocale, preview.dialect());

                cronForm.getHumanReadableTextField().setText(description);
                if (StringUtils.isNotBlank(cronExpression)) {
                    FuncHistoryUtil.save(FuncConsts.CRON, "Cron转自然语言", cronExpression, description,
                            selectedLocaleStr);
                    if (CronForm.getHistoryPanel() != null) {
                        CronForm.getHistoryPanel().refreshListIfVisible();
                    }
                }
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.convertFailed", ex.getMessage());
                logger.error(ExceptionUtils.getStackTrace(ex));
            }
        });

        cronForm.getCommonCronButton().addActionListener(e -> {
            CommonCronDialog commonCronDialog = new CommonCronDialog();
            commonCronDialog.pack();
            commonCronDialog.setVisible(true);
        });

        cronForm.getFavoriteBookButton().addActionListener(e -> FavoriteCronFrame.showWindow());
        cronForm.getAddToFavoriteButton().addActionListener(e -> {
            FavoriteCronDialog favoriteCronDialog = new FavoriteCronDialog();
            favoriteCronDialog.pack();
            favoriteCronDialog.init(cronForm.getCronExpressionTextField().getText());
            favoriteCronDialog.setVisible(true);
        });

        cronForm.getCronExpressionTextField().getDocument().addDocumentListener(new javax.swing.event.DocumentListener() {
            public void insertUpdate(DocumentEvent e) { preview.request(); }
            public void removeUpdate(DocumentEvent e) { preview.request(); }
            public void changedUpdate(DocumentEvent e) { preview.request(); }
        });
        preview.request();

        // 秒
        cronForm.getSecPerRadioButton().addActionListener(e -> {
            CronForm.clearSecRadioButtons();
            cronForm.getSecPerRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getSecCycle1RadioButton().addActionListener(e -> {
            CronForm.clearSecRadioButtons();
            cronForm.getSecCycle1RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getSecCycle2RadioButton().addActionListener(e -> {
            CronForm.clearSecRadioButtons();
            cronForm.getSecCycle2RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getSecAssignRadioButton().addActionListener(e -> {
            CronForm.clearSecRadioButtons();
            cronForm.getSecAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getSecCycle1Spinner1().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getSecCycle1Spinner2().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getSecCycle2Spinner1().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getSecCycle2Spinner2().addChangeListener(e -> CronForm.generateCronExpression());
        ActionListener secCheckBoxActionListener = e -> CronForm.generateCronExpression();
        CronForm.SEC_CHECK_BOX_MAP.forEach((key, value) -> value.addActionListener(secCheckBoxActionListener));

        // 分
        cronForm.getMinuPerRadioButton().addActionListener(e -> {
            CronForm.clearMinuRadioButtons();
            cronForm.getMinuPerRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getMinuCycle1RadioButton().addActionListener(e -> {
            CronForm.clearMinuRadioButtons();
            cronForm.getMinuCycle1RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getMinuCycle2RadioButton().addActionListener(e -> {
            CronForm.clearMinuRadioButtons();
            cronForm.getMinuCycle2RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getMinuAssignRadioButton().addActionListener(e -> {
            CronForm.clearMinuRadioButtons();
            cronForm.getMinuAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getMinuCycle1Spinner1().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getMinuCycle1Spinner2().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getMinuCycle2Spinner1().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getMinuCycle2Spinner2().addChangeListener(e -> CronForm.generateCronExpression());
        ActionListener minuCheckBoxActionListener = e -> CronForm.generateCronExpression();
        CronForm.MINU_CHECK_BOX_MAP.forEach((key, value) -> value.addActionListener(minuCheckBoxActionListener));

        // 时
        cronForm.getHourPerRadioButton().addActionListener(e -> {
            CronForm.clearHourRadioButtons();
            cronForm.getHourPerRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getHourCycle1RadioButton().addActionListener(e -> {
            CronForm.clearHourRadioButtons();
            cronForm.getHourCycle1RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getHourCycle2RadioButton().addActionListener(e -> {
            CronForm.clearHourRadioButtons();
            cronForm.getHourCycle2RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getHourAssignRadioButton().addActionListener(e -> {
            CronForm.clearHourRadioButtons();
            cronForm.getHourAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getHourCycle1Spinner1().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getHourCycle1Spinner2().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getHourCycle2Spinner1().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getHourCycle2Spinner2().addChangeListener(e -> CronForm.generateCronExpression());
        ActionListener hourCheckBoxActionListener = e -> CronForm.generateCronExpression();
        CronForm.HOUR_CHECK_BOX_MAP.forEach((key, value) -> value.addActionListener(hourCheckBoxActionListener));

        // 日
        cronForm.getDayPerRadioButton().addActionListener(e -> {
            CronForm.clearDayRadioButtons();
            cronForm.getDayPerRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getDayNotAssignRadioButton().addActionListener(e -> {
            CronForm.clearDayRadioButtons();
            cronForm.getDayNotAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getDayCycle1RadioButton().addActionListener(e -> {
            CronForm.clearDayRadioButtons();
            cronForm.getDayCycle1RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getDayCycle2RadioButton().addActionListener(e -> {
            CronForm.clearDayRadioButtons();
            cronForm.getDayCycle2RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getDayPerMonthRadioButton().addActionListener(e -> {
            CronForm.clearDayRadioButtons();
            cronForm.getDayPerMonthRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getDayMonthLastRadioButton().addActionListener(e -> {
            CronForm.clearDayRadioButtons();
            cronForm.getDayMonthLastRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getDayAssignRadioButton().addActionListener(e -> {
            CronForm.clearDayRadioButtons();
            cronForm.getDayAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getDayCycle1Spinner1().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getDayCycle1Spinner2().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getDayCycle2Spinner1().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getDayCycle2Spinner2().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getDayPerMonthSpinner().addChangeListener(e -> CronForm.generateCronExpression());
        ActionListener dayCheckBoxActionListener = e -> CronForm.generateCronExpression();
        CronForm.DAY_CHECK_BOX_MAP.forEach((key, value) -> value.addActionListener(dayCheckBoxActionListener));

        // 月
        cronForm.getMonthPerRadioButton().addActionListener(e -> {
            CronForm.clearMonthRadioButtons();
            cronForm.getMonthPerRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getMonthNotAssignRadioButton().addActionListener(e -> {
            CronForm.clearMonthRadioButtons();
            cronForm.getMonthNotAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getMonthCycle1RadioButton().addActionListener(e -> {
            CronForm.clearMonthRadioButtons();
            cronForm.getMonthCycle1RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getMonthCycle2RadioButton().addActionListener(e -> {
            CronForm.clearMonthRadioButtons();
            cronForm.getMonthCycle2RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getMonthAssignRadioButton().addActionListener(e -> {
            CronForm.clearMonthRadioButtons();
            cronForm.getMonthAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getMonthCycle1ComboBox1().addActionListener(e -> CronForm.generateCronExpression());
        cronForm.getMonthCycle1ComboBox2().addActionListener(e -> CronForm.generateCronExpression());
        cronForm.getMonthCycle2ComboBox1().addActionListener(e -> CronForm.generateCronExpression());
        cronForm.getMonthCycle2ComboBox2().addActionListener(e -> CronForm.generateCronExpression());
        ActionListener monthCheckBoxActionListener = e -> CronForm.generateCronExpression();
        CronForm.MONTH_CHECK_BOX_MAP.forEach((key, value) -> value.addActionListener(monthCheckBoxActionListener));

        // 周
        cronForm.getWeekPerRadioButton().addActionListener(e -> {
            CronForm.clearWeekRadioButtons();
            cronForm.getWeekPerRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getWeekNotAssignRadioButton().addActionListener(e -> {
            CronForm.clearWeekRadioButtons();
            cronForm.getWeekNotAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getWeekCycle1RadioButton().addActionListener(e -> {
            CronForm.clearWeekRadioButtons();
            cronForm.getWeekCycle1RadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getWeekInMonthRadioButton().addActionListener(e -> {
            CronForm.clearWeekRadioButtons();
            cronForm.getWeekInMonthRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getWeekLastMonthRadioButton().addActionListener(e -> {
            CronForm.clearWeekRadioButtons();
            cronForm.getWeekLastMonthRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getWeekAssignRadioButton().addActionListener(e -> {
            CronForm.clearWeekRadioButtons();
            cronForm.getWeekAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getWeekCycle1ComboBox1().addActionListener(e -> CronForm.generateCronExpression());
        cronForm.getWeekCycle1ComboBox2().addActionListener(e -> CronForm.generateCronExpression());
        cronForm.getWeekInMonthComboBox1().addActionListener(e -> CronForm.generateCronExpression());
        cronForm.getWeekInMonthComboBox2().addActionListener(e -> CronForm.generateCronExpression());
        cronForm.getWeekLastMonthComboBox1().addActionListener(e -> CronForm.generateCronExpression());
        ActionListener weekCheckBoxActionListener = e -> CronForm.generateCronExpression();
        CronForm.WEEK_CHECK_BOX_MAP.forEach((key, value) -> value.addActionListener(weekCheckBoxActionListener));

        // 年
        cronForm.getYearPerRadioButton().addActionListener(e -> {
            CronForm.clearYearRadioButtons();
            cronForm.getYearPerRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getYearNotAssignRadioButton().addActionListener(e -> {
            CronForm.clearYearRadioButtons();
            cronForm.getYearNotAssignRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getYearCycleRadioButton().addActionListener(e -> {
            CronForm.clearYearRadioButtons();
            cronForm.getYearCycleRadioButton().setSelected(true);

            CronForm.generateCronExpression();
        });
        cronForm.getYearCycleSpinner1().addChangeListener(e -> CronForm.generateCronExpression());
        cronForm.getYearCycleSpinner2().addChangeListener(e -> CronForm.generateCronExpression());

        // 将cron表达式解析到UI
        cronForm.getResolveToUIButton().addActionListener(e -> {
            try {
                if (CronExpressionUtil.detectType(cronForm.getCronExpressionTextField().getText()) != CronType.QUARTZ) {
                    cronForm.getNextExecutionTimeTextArea().setText(ToolWorkflowText.text("The visual builder is Quartz (6/7 fields); Unix expressions can still be previewed.", "可视化生成器使用 Quartz 6/7 段格式；Unix 表达式仍可预览。", "ビジュアル作成は Quartz（6/7 フィールド）用です。Unix 式もプレビューできます。"));
                    return;
                }
                CronForm.resolveToUI();
            } catch (Exception ex) {
                cronForm.getNextExecutionTimeTextArea().setText("解析失败：\n" + ex.getMessage());
                logger.error(ExceptionUtils.getStackTrace(ex));
            }
        });

    }

    private static final class CronPreview {
        private final CronForm form;
        private final Timer debounce;
        private boolean busy;
        private long generation;
        CronPreview(CronForm form) {
            this.form = form;
            debounce = new Timer(250, e -> launch()); debounce.setRepeats(false);
        }
        CronExpressionUtil.Dialect dialect() { return CronExpressionUtil.Dialect.AUTO; }
        void request() {
            generation++;
            debounce.restart();
        }
        private void launch() {
            if (busy) return;
            long ticket = generation;
            final String expression = form.getCronExpressionTextField().getText();
            final String selectedZone = ZoneId.systemDefault().getId();
            final CronExpressionUtil.Dialect selectedDialect = dialect();
            busy = true;
            new SwingWorker<String, Void>() {
                @Override protected String doInBackground() {
                    try {
                        ZoneId id = ZoneId.of(selectedZone.trim());
                        CronType type = CronExpressionUtil.detectType(expression);
                        DateTimeFormatter fmt = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss XXX '['VV']'");
                        List<ZonedDateTime> times = CronExpressionUtil.nextExecutions(expression, ZonedDateTime.now(id), 10, selectedDialect);
                        String head = I18n.get("cron.nextRuns") + type + " · " + id + "\n";
                        return head + (times.isEmpty() ? ToolWorkflowText.text("No next execution", "无后续执行时间", "次回実行なし") : String.join("\n", times.stream().map(fmt::format).toList()));
                    } catch (RuntimeException ex) { return I18n.format("cron.parseFailed", ex.getMessage()); }
                }
                @Override protected void done() {
                    busy = false;
                    if (ticket == generation) {
                        try { form.getNextExecutionTimeTextArea().setText(get()); }
                        catch (Exception ignored) { form.getNextExecutionTimeTextArea().setText(I18n.format("cron.parseFailed", "")); }
                    } else debounce.restart();
                }
            }.execute();
        }
    }
}

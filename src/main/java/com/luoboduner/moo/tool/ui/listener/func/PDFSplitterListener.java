package com.luoboduner.moo.tool.ui.listener.func;

import cn.hutool.core.thread.ThreadUtil;
import com.itextpdf.text.Document;
import com.itextpdf.text.pdf.PdfCopy;
import com.itextpdf.text.pdf.PdfImportedPage;
import com.itextpdf.text.pdf.PdfReader;
import com.luoboduner.moo.tool.ui.UiConsts;
import com.luoboduner.moo.tool.ui.dialog.CommonTipsDialog;
import com.luoboduner.moo.tool.ui.form.func.PdfForm;
import com.luoboduner.moo.tool.util.I18n;
import com.luoboduner.moo.tool.util.PdfBatchUtil;
import com.luoboduner.moo.tool.util.LocalFileCommit;
import com.luoboduner.moo.tool.util.ToolWorkflowText;
import com.luoboduner.moo.tool.ui.dialog.LocalBatchDialog;
import java.nio.file.Path;
import java.util.Map;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Set;
import com.luoboduner.moo.tool.util.MsgUtil;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.lang3.math.NumberUtils;

import javax.swing.*;
import javax.swing.table.AbstractTableModel;
import java.awt.*;
import java.awt.event.MouseAdapter;
import java.awt.event.MouseEvent;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.regex.Pattern;
import java.util.stream.Stream;

@Slf4j
public class PDFSplitterListener {

    private JPanel jPanel;
    private AbstractTableModel model;
    private List<Object[]> components;

    private JButton newTask;
    private JLabel helpBtn;
    private JButton startTask;
    private final Map<Integer,File> pending = new HashMap<>();

    private static Pattern compile = Pattern.compile("^[0-9]+-[0-9]+$");
    private static Pattern ruleCompile = Pattern.compile("^\\d+([-;]\\d+?)*?$");

    public PDFSplitterListener(JPanel jPanel, AbstractTableModel model) {
        this.jPanel = jPanel;
        this.model = model;
    }

    public void selectFile(File file,int row) {
        if (!file.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".pdf")) { showErrorMessage("msg.pdfTypeOnly"); return; }
        pending.put(row,file);
        PdfParam param=getPdfParam(row); param.setFile(null); param.setSplit(true);
        get(row,0,JCheckBox.class).setSelected(true);
        get(row,2,JLabel.class).setText(file.getName());
        get(row,7,JLabel.class).setText(ToolWorkflowText.text("Reading…","读取中…","読み込み中…"));
        model.fireTableRowsUpdated(row,row);
        new SwingWorker<Integer,Void>() {
            protected Integer doInBackground() throws Exception { return PdfBatchUtil.pageCount(file.toPath()); }
            protected void done() {
                if(!file.equals(pending.get(row))) return;
                pending.remove(row);
                try {
                    int pages=get(); param.setFile(file); param.setMaxPage(pages); param.setPageRange("1-"+pages);
                    PDFSplitterListener.this.get(row,3,JTextField.class).setText("1-"+pages);
                    PDFSplitterListener.this.get(row,6,JProgressBar.class).setValue(0);
                    PDFSplitterListener.this.get(row,7,JLabel.class).setText(I18n.get("pdf.status.notStarted"));
                } catch(Exception e) { PDFSplitterListener.this.get(row,7,JLabel.class).setText(ToolWorkflowText.text("Cannot read PDF","读取失败","読み込み失敗")); }
                model.fireTableRowsUpdated(row,row);
            }
        }.execute();
    }

    private PdfParam initParam() {
        PdfParam param = new PdfParam();
        param.setFile(null);
        param.setPageRange(null);
        param.setRule("");
        param.setMaxPage(0);
        param.setSplitType(SplitType.ODD);
        return param;
    }

    private PdfParam getPdfParam(int row) {
        PdfParam param = get(row, 8, PdfParam.class);
        if (null == param) {
            param = initParam();
            this.components.get(row)[8] = param;
        }
        return param;
    }

    public void changeSplitRange(String range,int row) { getPdfParam(row).setPageRange(range); }

    public void changeSplitRuleType(String type, int row) {
        SplitType splitType = SplitType.valueOfDesc(type);
        PdfParam param = this.getPdfParam(row);
        param.setSplitType(splitType);
        JTextField customRule = this.get(row, 5, JTextField.class);
        if (SplitType.CUSTOM == splitType) {
            customRule.setEnabled(true);
        } else {
            customRule.setEnabled(false);
            customRule.setText(null);
        }
    }

    public void changeSplitRule(String rule,int row) { getPdfParam(row).setRule(rule); }

    public void setSplit(int row, boolean split) {
        PdfParam param = this.getPdfParam(row);
        param.setSplit(split);
    }

    private <T> T get(int row, int column, Class<T> tClass) {
        Object o = this.components.get(row)[column];
        return tClass.cast(o);
    }

    public void startSplit() {
        try {
            if(!pending.isEmpty()) throw new IllegalArgumentException("Please wait for PDF metadata to load");
            List<PdfBatchUtil.Part> parts=new ArrayList<>();
            List<Integer> rows=new ArrayList<>();
            for(int i=0;i<components.size();i++) {
                PdfParam p=getPdfParam(i);
                if(!p.isSplit()) continue;
                if(p.getFile()==null) throw new IllegalArgumentException("Choose a PDF for every selected queue row");
                int kind=p.getSplitType()==SplitType.ODD?0:p.getSplitType()==SplitType.EVEN?1:2;
                parts.add(new PdfBatchUtil.Part(p.getFile().toPath(), PdfBatchUtil.splitPages(get(i,3,JTextField.class).getText(),get(i,5,JTextField.class).getText(),p.getMaxPage(),kind)));
                rows.add(i);
            }
            if(parts.isEmpty()) throw new IllegalArgumentException("Select at least one PDF");
            Path out=PdfQueueUi.chooseDirectory(jPanel,parts.get(0).input().toFile().getParentFile());
            if(out==null) return;
            List<LocalFileCommit.Target> targets=new ArrayList<>();
            Set<Path> destinations=new HashSet<>();
            for(var part:parts) {
                String name=part.input().getFileName().toString(); String base=name.substring(0,name.length()-4);
                Path file=out.resolve(base+"_split.pdf"); int suffix=2;
                while(!destinations.add(file.toAbsolutePath().normalize())) file=out.resolve(base+"_split-"+suffix++ +".pdf");
                LocalFileCommit.Target target=LocalFileCommit.plan(file);
                for(var source:parts) if(source.input().equals(target.path()) || target.exists() && java.nio.file.Files.isSameFile(source.input(),target.path()))
                    throw new java.io.IOException("Output must not replace any selected input PDF");
                targets.add(target);
            }
            if(!PdfQueueUi.confirmOverwrite(jPanel,targets)) return;
            for(int row:rows) {get(row,6,JProgressBar.class).setValue(0);get(row,7,JLabel.class).setText(I18n.get("pdf.status.notStarted"));}
            String title=ToolWorkflowText.text("Split PDFs","拆分 PDF","PDF を分割");
            LocalBatchDialog.run(jPanel,title,parts.stream().map(p->p.input().getFileName().toString()).toList(),(index,cancel,progress) -> {
                var target=targets.get(index);
                PdfBatchUtil.write(List.of(parts.get(index)),target,target.exists(),cancel,progress);
                return LocalBatchDialog.Outcome.ok(0);
            }, p -> {
                int row=rows.get(p.index());
                get(row,6,JProgressBar.class).setValue(p.percent());
                get(row,7,JLabel.class).setText(p.outcome()==null?I18n.get("pdf.status.splitting"):p.outcome().success()?I18n.get("pdf.status.completed"):ToolWorkflowText.text("Failed","失败","失敗"));
                model.fireTableRowsUpdated(row,row);
            }, result -> {
                for(int i=result.attempted();i<rows.size();i++) { int row=rows.get(i); get(row,7,JLabel.class).setText(ToolWorkflowText.text("Not completed","未完成","未完了")); model.fireTableRowsUpdated(row,row); }
                LocalBatchDialog.showSummary(jPanel,title,result,parts.size());
            });
        } catch(Exception e) { showErrorText(e.getMessage()); }
    }

    public void startListener() {
        startTask.addActionListener(e -> startSplit());

        newTask.addMouseListener(new MouseAdapter() {
            @Override
            public void mouseClicked(MouseEvent e) {
                super.mouseClicked(e);
                ((PdfForm.PDFTableModel) model).add();
            }
        });

        helpBtn.addMouseListener(new MouseAdapter() {
            @Override
            public void mousePressed(MouseEvent e) {
                CommonTipsDialog dialog = new CommonTipsDialog();

                StringBuilder tipsBuilder = new StringBuilder();
                tipsBuilder.append("<h1>关于PDF拆分</h1>");
                tipsBuilder.append("<p>1. 该拆分功能默认可并行同时拆分10个PDF，可增加最大任务上线为20个。</p>");
                tipsBuilder.append("<p>2. 当勾选了待拆分的任务后，该任务才会生效。</p>");
                tipsBuilder.append("<p>3. PDF拆分范围默认1-最大页(PDF最大页)，不可设置1-最大页以外的页数。</p>");
                tipsBuilder.append("<p>4. 拆分规则为“奇数”、“偶数”、“自定义”三种规则，都依托于前面的拆分范围，当设定拆分范围后，拆分器按照“奇数”、“偶数”、“自定义”进行拆分。</p>");
                tipsBuilder.append("<p>5. 拆分规则为“自定义”规则时，需要设定自定义规则，该规则可设置“范围”、“指定页”。<br/>");
                tipsBuilder.append("<ul>");
                tipsBuilder.append("<li>范围：1-5;6-7</li>");
                tipsBuilder.append("<li>指定页：1;5;9;10</li>");
                tipsBuilder.append("<li>范围与指定页(指定页与指定页，范围与范围)之间，需要用英文分号“;”隔开</li>");
                tipsBuilder.append("</ul></p>");
                tipsBuilder.append("<p>6. 选择拆分输出文件夹，文件后缀为“_split.pdf”，覆盖前需确认。<br/>");
                tipsBuilder.append("<p>7. 本功能仅支持未加密的PDF。<br/>");

                dialog.setHtmlText(tipsBuilder.toString());
                dialog.pack();
                dialog.setVisible(true);

                super.mousePressed(e);
            }

            @Override
            public void mouseEntered(MouseEvent e) {
                JLabel label = (JLabel) e.getComponent();
                label.setCursor(new Cursor(Cursor.HAND_CURSOR));
                label.setIcon(UiConsts.HELP_FOCUSED_ICON);
                super.mouseEntered(e);
            }

            @Override
            public void mouseExited(MouseEvent e) {
                JLabel label = (JLabel) e.getComponent();
                label.setIcon(UiConsts.HELP_ICON);
                super.mouseExited(e);
            }
        });
    }

    private void showErrorMessage(String messageKey, Object... args) {
        MsgUtil.error(jPanel, messageKey, args);
    }

    private void showErrorText(String message) {
        MsgUtil.show(jPanel, message, "common.exception", JOptionPane.ERROR_MESSAGE);
    }

    public static class PdfParam {
        /** 待拆分PDF页面范围 */
        private String pageRange;
        /** 拆分类型 */
        private SplitType splitType;
        /** 拆分规则 */
        private String rule;

        private int maxPage;

        private File file;

        private boolean isSplit;

        public String getPageRange() {
            return pageRange;
        }

        public void setPageRange(String pageRange) {
            this.pageRange = pageRange;
        }

        public SplitType getSplitType() {
            return splitType;
        }

        public void setSplitType(SplitType splitType) {
            this.splitType = splitType;
        }

        public String getRule() {
            return rule;
        }

        public void setRule(String rule) {
            this.rule = rule;
        }

        public File getFile() {
            return file;
        }

        public void setFile(File file) {
            this.file = file;
        }

        public int getMaxPage() {
            return maxPage;
        }

        public void setMaxPage(int maxPage) {
            this.maxPage = maxPage;
        }

        public boolean isSplit() {
            return isSplit;
        }

        public void setSplit(boolean split) {
            isSplit = split;
        }
    }

    public interface SplitRule {
        boolean canSplit(Integer num, String rule);
    }

    public enum SplitType implements SplitRule {
        EVEN("偶数") {
            @Override
            public boolean canSplit(Integer num, String rule) {
                return num % 2 == 0;
            }
        },
        ODD("奇数") {
            @Override
            public boolean canSplit(Integer num, String rule) {
                return num % 2 != 0;
            }
        },
        CUSTOM("自定义") {
            @Override
            public boolean canSplit(Integer num, String rule) {
                String[] args = rule.split(";");
                for (String elem : args) {
                    if (elem.contains("-")) {
                        String[] split = elem.split("-");
                        if (Integer.valueOf(split[0]) <= num && num <= Integer.valueOf(split[1])) {
                            return true;
                        }
                    } else {
                        if (Integer.valueOf(elem).compareTo(num) == 0) {
                            return true;
                        }
                    }
                }
                return false;
            }
        };

        private String desc;

        SplitType(String desc) {
            this.desc = desc;
        }

        public static SplitType valueOfDesc(String desc) {
            return Stream.of(SplitType.values())
                    .filter(item -> item.getDesc().equals(desc))
                    .findAny()
                    .orElse(null);
        }

        public String getDesc() {
            return desc;
        }

        public void setDesc(String desc) {
            this.desc = desc;
        }
    }

    public void setComponents(List<Object[]> components) {
        this.components = components;
    }

    public void setNewTask(JButton newTask) {
        this.newTask = newTask;
    }

    public void setHelpBtn(JLabel helpBtn) {
        this.helpBtn = helpBtn;
    }

    public void setStartTask(JButton startTask) {
        this.startTask = startTask;
    }
}

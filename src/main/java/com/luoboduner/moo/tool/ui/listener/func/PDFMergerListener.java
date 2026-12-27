package com.luoboduner.moo.tool.ui.listener.func;

import cn.hutool.core.thread.ThreadUtil;
import com.itextpdf.text.Document;
import com.itextpdf.text.pdf.BadPdfFormatException;
import com.itextpdf.text.pdf.PdfCopy;
import com.itextpdf.text.pdf.PdfReader;
import com.itextpdf.text.pdf.parser.PdfTextExtractor;
import com.luoboduner.moo.tool.ui.UiConsts;
import com.luoboduner.moo.tool.ui.dialog.CommonTipsDialog;
import com.luoboduner.moo.tool.ui.form.func.PdfForm;
import com.luoboduner.moo.tool.util.I18n;
import com.luoboduner.moo.tool.util.PdfBatchUtil;
import com.luoboduner.moo.tool.util.LocalFileCommit;
import com.luoboduner.moo.tool.util.ToolWorkflowText;
import com.luoboduner.moo.tool.ui.dialog.LocalBatchDialog;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Map;
import java.util.HashMap;
import com.luoboduner.moo.tool.util.MsgUtil;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;

import javax.swing.*;
import javax.swing.table.AbstractTableModel;
import java.awt.*;
import java.awt.event.MouseAdapter;
import java.awt.event.MouseEvent;
import java.io.File;
import java.io.FileOutputStream;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.regex.Pattern;

@Slf4j
public class PDFMergerListener {

    private static Pattern rangeCompile = Pattern.compile("^\\d+([-;]\\d+?)*?$");
    private JPanel jPanel;
    private AbstractTableModel model;
    private List<Object[]> components;
    private JButton startMerge;
    private JLabel helpMerge;
    private JButton addFile;

    private final Map<Integer, File> pending = new HashMap<>();

    public PDFMergerListener(JPanel jPanel, AbstractTableModel model) {
        this.jPanel = jPanel;
        this.model = model;
    }

    public void setComponents(List<Object[]> components) {
        this.components = components;
    }

    public void startListener() {
        startMerge.addActionListener(e -> startMerge());

        addFile.addMouseListener(new MouseAdapter() {
            @Override
            public void mouseClicked(MouseEvent e) {
                super.mouseClicked(e);
                ((PdfForm.PDFTableModel) model).add();
            }
        });

        helpMerge.addMouseListener(new MouseAdapter() {
            @Override
            public void mousePressed(MouseEvent e) {
                CommonTipsDialog dialog = new CommonTipsDialog();

                StringBuilder tipsBuilder = new StringBuilder();
                tipsBuilder.append("<h1>关于PDF合并</h1>");
                tipsBuilder.append("<p>1. 该合并功能默认可并行同时拆分10个PDF，可增加最大任务上线为20个。</p>");
                tipsBuilder.append("<p>2. 当勾选了待合并的任务后，该任务才会生效。</p>");
                tipsBuilder.append("<p>3. PDF合并范围默认1-最大页(PDF最大页)，不可设置1-最大页以外的页数。</p>");
                tipsBuilder.append("<p>4. 合并范围可设置“范围”、“指定页”。<br/>");
                tipsBuilder.append("<ul>");
                tipsBuilder.append("<li>范围：1-5;6-7</li>");
                tipsBuilder.append("<li>指定页：1;5;9;10</li>");
                tipsBuilder.append("<li>范围与指定页(指定页与指定页，范围与范围)之间，需要用英文分号“;”隔开</li>");
                tipsBuilder.append("</ul></p>");
                tipsBuilder.append("<p>5. 可选择合并输出位置；已存在文件需明确确认覆盖。<br/>");
                tipsBuilder.append("<p>6. 本功能仅支持未加密的PDF。<br/>");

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

    public void selectFile(File file, int row) {
        if (!file.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".pdf")) { showErrorMessage("msg.pdfTypeOnly"); return; }
        pending.put(row,file);
        PdfParam param = getPdfParam(row); param.setFile(null); param.setMerge(true);
        get(row,0,JCheckBox.class).setSelected(true);
        get(row,2,JLabel.class).setText(file.getName());
        get(row,5,JLabel.class).setText(ToolWorkflowText.text("Reading…","读取中…","読み込み中…"));
        model.fireTableRowsUpdated(row,row);
        new SwingWorker<Integer, Void>() {
            protected Integer doInBackground() throws Exception { return PdfBatchUtil.pageCount(file.toPath()); }
            protected void done() {
                if (!file.equals(pending.get(row))) return;
                pending.remove(row);
                try {
                    int pages = get();
                    param.setFile(file); param.setMaxPage(pages); param.setPageRange("1-"+pages);
                    PDFMergerListener.this.get(row,3,JTextField.class).setText("1-"+pages);
                    PDFMergerListener.this.get(row,4,JProgressBar.class).setValue(0);
                    PDFMergerListener.this.get(row,5,JLabel.class).setText(I18n.get("pdf.status.notStarted"));
                } catch(Exception e) { PDFMergerListener.this.get(row,5,JLabel.class).setText(ToolWorkflowText.text("Cannot read PDF","读取失败","読み込み失敗")); }
                model.fireTableRowsUpdated(row,row);
            }
        }.execute();
    }

    public void setStartMerge(JButton startMerge) {
        this.startMerge = startMerge;
    }

    public void setHelpMerge(JLabel helpMerge) {
        this.helpMerge = helpMerge;
    }

    public void setAddFile(JButton addFile) {
        this.addFile = addFile;
    }

    private void startMerge() {
        try {
            if (!pending.isEmpty()) throw new IllegalArgumentException("Please wait for PDF metadata to load");
            List<PdfBatchUtil.Part> parts = new ArrayList<>();
            List<Integer> rows = new ArrayList<>();
            for (int i=0;i<components.size();i++) {
                PdfParam param=getPdfParam(i);
                if(!param.isMerge()) continue;
                if(param.getFile()==null) throw new IllegalArgumentException("Choose a PDF for every selected queue row");
                parts.add(new PdfBatchUtil.Part(param.getFile().toPath(),PdfBatchUtil.pages(get(i,3,JTextField.class).getText(),param.getMaxPage())));
                rows.add(i);
            }
            if(parts.size()<2) throw new IllegalArgumentException("At least two PDFs are required");
            Path output=PdfQueueUi.chooseMerge(jPanel,parts.get(0).input().toFile().getParentFile());
            if(output==null) return;
            LocalFileCommit.Target target=LocalFileCommit.plan(output);
            if(!PdfQueueUi.confirmOverwrite(jPanel,List.of(target))) return;
            for(int row:rows) { get(row,4,JProgressBar.class).setValue(0); get(row,5,JLabel.class).setText(I18n.get("pdf.status.notStarted")); }
            String title=ToolWorkflowText.text("Merge PDFs","合并 PDF","PDF を結合");
            LocalBatchDialog.run(jPanel,title,List.of(output.getFileName().toString()),(index,cancel,progress) -> {
                PdfBatchUtil.write(parts,target,target.exists(),cancel,progress);
                return LocalBatchDialog.Outcome.ok(0);
            }, p -> {
                for(int row:rows) { get(row,4,JProgressBar.class).setValue(p.percent()); model.fireTableRowsUpdated(row,row); }
            }, result -> {
                for(int row:rows) {
                    get(row,5,JLabel.class).setText(result.succeeded()>0?I18n.get("pdf.status.completed"):ToolWorkflowText.text("Not completed","未完成","未完了"));
                    model.fireTableRowsUpdated(row,row);
                }
                LocalBatchDialog.showSummary(jPanel,title,result,1);
            });
        } catch(Exception e) { showErrorMessage("msg.exceptionWithDetail", e.getMessage()); }
    }

    private <T> T get(int row, int column, Class<T> tClass) {
        Object o = this.components.get(row)[column];
        return tClass.cast(o);
    }

    private PdfParam getPdfParam(int row) {
        PdfParam param = get(row, 6, PdfParam.class);
        if (null == param) {
            param = initParam();
            this.components.get(row)[6] = param;
        }
        return param;
    }

    private PdfParam initParam() {
        PdfParam param = new PdfParam();
        param.setFile(null);
        param.setPageRange(null);
        param.setMaxPage(0);
        return param;
    }

    private void showErrorMessage(String messageKey, Object... args) {
        MsgUtil.error(jPanel, messageKey, args);
    }

    public void changeMergeRange(String text, int row) {
        PdfParam pdfParam = getPdfParam(row);
        pdfParam.setPageRange(text);
    }

    public void setMerge(boolean isSelected, int row) {
        PdfParam pdfParam = getPdfParam(row);
        pdfParam.setMerge(isSelected);
    }

    public static class PdfParam {
        /**
         * 待合并PDF页面范围
         */
        private String pageRange;

        private int maxPage;

        private File file;

        private boolean isMerge;

        public String getPageRange() {
            return pageRange;
        }

        public void setPageRange(String pageRange) {
            this.pageRange = pageRange;
        }

        public int getMaxPage() {
            return maxPage;
        }

        public void setMaxPage(int maxPage) {
            this.maxPage = maxPage;
        }

        public File getFile() {
            return file;
        }

        public void setFile(File file) {
            this.file = file;
        }

        public boolean isMerge() {
            return isMerge;
        }

        public void setMerge(boolean merge) {
            isMerge = merge;
        }

        private boolean outOfRange() {
            String[] ranges = this.pageRange.split(";");
            for (String range : ranges) {
                if (range.contains("-")) {
                    String[] split = range.split("-");
                    for (int i = Integer.valueOf(split[0]); i <= Integer.valueOf(split[1]); i++) {
                        if (i < 1 || maxPage < i) {
                            return true;
                        }
                    }
                }
            }
            return false;
        }
    }
}

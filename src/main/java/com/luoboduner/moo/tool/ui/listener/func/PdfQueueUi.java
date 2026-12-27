package com.luoboduner.moo.tool.ui.listener.func;

import com.luoboduner.moo.tool.ui.form.func.PdfForm;
import com.luoboduner.moo.tool.util.LocalFileCommit;
import com.luoboduner.moo.tool.util.ToolWorkflowText;
import javax.swing.*;
import javax.swing.filechooser.FileNameExtensionFilter;
import javax.swing.table.AbstractTableModel;
import java.awt.*;
import java.io.File;
import java.nio.file.Path;
import java.util.List;
import java.util.function.IntPredicate;
import java.util.function.BiConsumer;

final class PdfQueueUi {
    private PdfQueueUi() {}
    static void addMultiInput(JPanel parent, AbstractTableModel model, IntPredicate empty, BiConsumer<File,Integer> select) {
        JButton add = new JButton(ToolWorkflowText.text("Select multiple PDFs…", "多选 PDF 文件…", "PDF を複数選択…"));
        add.addActionListener(e -> {
            JFileChooser chooser = new JFileChooser(); chooser.setMultiSelectionEnabled(true);
            chooser.setFileFilter(new FileNameExtensionFilter("PDF", "pdf"));
            if (chooser.showOpenDialog(parent) != JFileChooser.APPROVE_OPTION) return;
            File[] files = chooser.getSelectedFiles();
            if (files.length == 0 && chooser.getSelectedFile() != null) files = new File[]{chooser.getSelectedFile()};
            int row = 0, assigned = 0;
            for (File file : files) {
                while (row < model.getRowCount()) { model.getValueAt(row,0); if (empty.test(row)) break; row++; }
                if (row >= model.getRowCount()) {
                    if (row >= 20) break;
                    ((PdfForm.PDFTableModel) model).add();
                    if (row >= model.getRowCount()) break;
                    model.getValueAt(row,0);
                }
                select.accept(file,row++); assigned++;
            }
            if (assigned < files.length) JOptionPane.showMessageDialog(parent, ToolWorkflowText.text("Queue limit: 20 PDFs", "队列上限：20 个 PDF", "キュー上限：20 個の PDF"));
        });
        JPanel controls = new JPanel(new FlowLayout(FlowLayout.LEADING, 5, 4));
        controls.add(add);
        parent.add(controls, BorderLayout.SOUTH);
    }
    static Path chooseMerge(Component owner, File basedir) {
        JFileChooser chooser = new JFileChooser(basedir);
        chooser.setFileFilter(new FileNameExtensionFilter("PDF","pdf")); chooser.setSelectedFile(new File(basedir, "merge.pdf"));
        if (chooser.showSaveDialog(owner)!=JFileChooser.APPROVE_OPTION) return null;
        String path = chooser.getSelectedFile().getAbsolutePath();
        return Path.of(path.toLowerCase(java.util.Locale.ROOT).endsWith(".pdf") ? path : path + ".pdf");
    }
    static Path chooseDirectory(Component owner, File basedir) {
        JFileChooser chooser = new JFileChooser(basedir); chooser.setFileSelectionMode(JFileChooser.DIRECTORIES_ONLY);
        return chooser.showSaveDialog(owner)==JFileChooser.APPROVE_OPTION ? chooser.getSelectedFile().toPath() : null;
    }
    static boolean confirmOverwrite(Component owner,List<LocalFileCommit.Target> targets) {
        List<String> existing = targets.stream().filter(LocalFileCommit.Target::exists).map(t -> t.path().toString()).toList();
        if(existing.isEmpty()) return true;
        JTextArea text = new JTextArea(ToolWorkflowText.text("Replace these existing output files?", "确定覆盖以下已存在的输出文件？", "既存の出力ファイルを上書きしますか？") + "\n" + String.join("\n",existing),8,45);
        text.setEditable(false); text.setLineWrap(true);
        Object[] options = {ToolWorkflowText.text("Replace", "覆盖", "上書き"), ToolWorkflowText.text("Cancel","取消","キャンセル")};
        return JOptionPane.showOptionDialog(owner,new JScrollPane(text),ToolWorkflowText.text("Confirm overwrite","覆盖确认","上書き確認"),
                JOptionPane.DEFAULT_OPTION,JOptionPane.WARNING_MESSAGE,null,options,options[1])==0;
    }
}

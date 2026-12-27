package com.luoboduner.moo.tool.ui.listener.func;

import com.luoboduner.moo.tool.ui.form.func.TextDiffForm;
import lombok.extern.slf4j.Slf4j;

import javax.swing.Timer;
import javax.swing.event.DocumentEvent;
import javax.swing.event.DocumentListener;

/**
 * <pre>
 * TextDiffListener - 文本对比功能事件监听器
 * </pre>
 *
 * @author CassianFlorin
 * @email flowercard591@gmail.com
 * @date 2025/9/27 10:51
 */
@Slf4j
public class TextDiffListener {

    private static boolean listenersAdded;

    /**
     * 添加事件监听器
     */
    public static void addListeners() {
        if (listenersAdded) {
            return;
        }
        listenersAdded = true;

        TextDiffForm textDiffForm = TextDiffForm.getInstance();

        // 对比按钮事件
        textDiffForm.getCompareButton().addActionListener(e -> {
            textDiffForm.performDiff();
        });

        // 清空按钮事件
        textDiffForm.getClearButton().addActionListener(e -> {
            textDiffForm.clearAll();
        });

        // 交换按钮事件
        textDiffForm.getSwapButton().addActionListener(e -> {
            textDiffForm.swapTexts();
        });

        // 复制差异按钮事件
        textDiffForm.getCopyDiffButton().addActionListener(e -> {
            textDiffForm.copyDiffResult();
        });

        // 显示模式切换事件
        textDiffForm.getDisplayModeComboBox().addActionListener(e -> {
            textDiffForm.updateDisplayMode();
            // 如果当前有内容，重新执行对比
            if (!textDiffForm.getLeftTextArea().getText().isEmpty() || 
                !textDiffForm.getRightTextArea().getText().isEmpty()) {
                textDiffForm.performDiff();
            }
        });

        // 实时对比复选框事件
        textDiffForm.getRealTimeCheckBox().addActionListener(e -> {
            if (textDiffForm.getRealTimeCheckBox().isSelected()) {
                // 开启实时对比时立即执行一次对比
                textDiffForm.performDiff();
            }
        });

        // 忽略空白差异复选框事件：切换时立即重算
        textDiffForm.getIgnoreWhitespaceCheckBox().addActionListener(e -> {
            textDiffForm.performDiff();
        });

        // Debounce both operations: no queue of expensive diffs or repeated database writes.
        Timer diffTimer=new Timer(300,e->{if(textDiffForm.getRealTimeCheckBox().isSelected())textDiffForm.performDiff();});
        diffTimer.setRepeats(false);
        DocumentListener realTimeDocumentListener=new DocumentListener(){
            @Override public void insertUpdate(DocumentEvent e){changed();}
            @Override public void removeUpdate(DocumentEvent e){changed();}
            @Override public void changedUpdate(DocumentEvent e){changed();}
            private void changed(){if(textDiffForm.getRealTimeCheckBox().isSelected())diffTimer.restart();}
        };
        textDiffForm.getLeftTextArea().getDocument().addDocumentListener(realTimeDocumentListener);
        textDiffForm.getRightTextArea().getDocument().addDocumentListener(realTimeDocumentListener);
        Timer saveTimer=new Timer(500,e->{
            try{textDiffForm.save();}catch(Exception ex){log.error("保存文本对比内容失败",ex);}
        });
        saveTimer.setRepeats(false);
        DocumentListener saveDocumentListener=new DocumentListener(){
            @Override public void insertUpdate(DocumentEvent e){saveTimer.restart();}
            @Override public void removeUpdate(DocumentEvent e){saveTimer.restart();}
            @Override public void changedUpdate(DocumentEvent e){saveTimer.restart();}
        };

        // 为左右文本区域添加保存监听器
        textDiffForm.getLeftTextArea().getDocument().addDocumentListener(saveDocumentListener);
        textDiffForm.getRightTextArea().getDocument().addDocumentListener(saveDocumentListener);
    }
}

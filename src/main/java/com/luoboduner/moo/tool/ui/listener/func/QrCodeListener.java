package com.luoboduner.moo.tool.ui.listener.func;

import cn.hutool.core.io.FileUtil;
import cn.hutool.log.Log;
import cn.hutool.log.LogFactory;
import com.formdev.flatlaf.util.SystemFileChooser;
import com.luoboduner.moo.tool.App;
import com.luoboduner.moo.tool.ui.form.func.QrCodeForm;
import com.luoboduner.moo.tool.util.ConsoleUtil;
import com.luoboduner.moo.tool.util.MsgUtil;

import javax.swing.*;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.awt.event.KeyEvent;
import java.awt.event.KeyListener;
import java.io.File;

/**
 * <pre>
 * QrCodeListener
 * </pre>
 *
 * @author <a href="https://github.com/rememberber">RememBerBer</a>
 * @since 2019/10/15.
 */
public class QrCodeListener {
    private static final Log logger = LogFactory.get();

    public static void addListeners() {
        QrCodeForm qrCodeForm = QrCodeForm.getInstance();
        qrCodeForm.getGenerateButton().addActionListener(e -> QrCodeForm.generate(true));
        qrCodeForm.getExploreButton().addActionListener(e -> {
            File beforeFile = new File(qrCodeForm.getLogoPathTextField().getText());
            SystemFileChooser fileChooser;

            if (beforeFile.exists()) {
                fileChooser = new SystemFileChooser(beforeFile);
            } else {
                fileChooser = new SystemFileChooser();
            }

            SystemFileChooser.FileNameExtensionFilter filter = new SystemFileChooser.FileNameExtensionFilter("*.png,*.jpg,*.jpeg", "png", "jpg", "jpeg");
            fileChooser.setFileFilter(filter);

            int approve = fileChooser.showOpenDialog(qrCodeForm.getQrCodePanel());
            if (approve == SystemFileChooser.APPROVE_OPTION) {
                qrCodeForm.getLogoPathTextField().setText(fileChooser.getSelectedFile().getAbsolutePath());
            }
        });
        qrCodeForm.getSaveAsButton().addActionListener(e -> {
            File beforeFile = new File(App.config.getQrCodeSaveAsPath());
            SystemFileChooser fileChooser;
            if (beforeFile.exists()) {
                fileChooser = new SystemFileChooser(beforeFile);
            } else {
                fileChooser = new SystemFileChooser();
            }
            fileChooser.setFileSelectionMode(SystemFileChooser.DIRECTORIES_ONLY);
            int approve = fileChooser.showOpenDialog(qrCodeForm.getQrCodePanel());
            String exportPath;
            if (approve == SystemFileChooser.APPROVE_OPTION) {
                exportPath = fileChooser.getSelectedFile().getAbsolutePath();
            } else {
                return;
            }

            BufferedImage image=qrCodeForm.generatedImage();
            if(image==null){JOptionPane.showMessageDialog(qrCodeForm.getQrCodePanel(),
                    com.luoboduner.moo.tool.ui.component.StructuredDataUi.tr("Generate a QR code first.","请先生成二维码。","QR コードを先に生成してください。"));return;}
            try{
                java.nio.file.Path output=java.nio.file.Files.createTempFile(java.nio.file.Path.of(exportPath),"qrCode-",".png");
                if(!javax.imageio.ImageIO.write(image,"png",output.toFile()))throw new java.io.IOException("Cannot export PNG");
                MsgUtil.success(qrCodeForm.getQrCodePanel(),"msg.saveSuccess");
                App.config.setQrCodeSaveAsPath(exportPath);App.config.save();
                if(Desktop.isDesktopSupported())Desktop.getDesktop().open(new File(exportPath));
            }catch(Exception ex){MsgUtil.errorWithDetail(App.mainFrame,"msg.generateFailed","Cannot save QR image");}
        });
        qrCodeForm.getRecognitionExploreButton().addActionListener(e -> {
            File beforeFile = new File(qrCodeForm.getRecognitionImagePathTextField().getText());
            SystemFileChooser fileChooser;

            if (beforeFile.exists()) {
                fileChooser = new SystemFileChooser(beforeFile);
            } else {
                fileChooser = new SystemFileChooser();
            }

            SystemFileChooser.FileNameExtensionFilter filter = new SystemFileChooser.FileNameExtensionFilter("*.png,*.jpg,*.jpeg", "png", "jpg", "jpeg");
            fileChooser.setFileFilter(filter);

            int approve = fileChooser.showOpenDialog(qrCodeForm.getQrCodePanel());
            if (approve == SystemFileChooser.APPROVE_OPTION) {
                qrCodeForm.getRecognitionImagePathTextField().setText(fileChooser.getSelectedFile().getAbsolutePath());
                QrCodeForm.recognition();
            }
        });
        qrCodeForm.getRecognitionButton().addActionListener(e -> QrCodeForm.recognition());

        qrCodeForm.getFromClipBoardButton().addActionListener(e -> {
            QrCodeForm.recognitionFromClipBoard();
        });

        // 文本域按键事件
        qrCodeForm.getHistoryTextArea().addKeyListener(new KeyListener() {
            @Override
            public void keyReleased(KeyEvent arg0) {
//                QrCodeForm.saveContent();
            }

            @Override
            public void keyPressed(KeyEvent evt) {
                if ((evt.isControlDown() || evt.isMetaDown()) && evt.getKeyCode() == KeyEvent.VK_S) {
                    QrCodeForm.saveContent();
                }
            }

            @Override
            public void keyTyped(KeyEvent arg0) {
            }
        });
    }

    public static void output(String text) {
        QrCodeForm qrCodeForm = QrCodeForm.getInstance();
        if(qrCodeForm.getHistoryTextArea().getDocument().getLength()+text.length()>131072)qrCodeForm.getHistoryTextArea().setText("");
        ConsoleUtil.consoleOnly(qrCodeForm.getHistoryTextArea(),text);if(qrCodeForm.mayPersist())QrCodeForm.saveContent();
    }
}

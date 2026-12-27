package com.luoboduner.moo.tool.ui.listener.func;

import cn.hutool.core.codec.Base64;
import cn.hutool.core.io.FileUtil;
import cn.hutool.core.swing.clipboard.ClipboardUtil;
import com.formdev.flatlaf.util.SystemFileChooser;
import com.luoboduner.moo.tool.App;
import com.luoboduner.moo.tool.ui.Init;
import com.luoboduner.moo.tool.ui.dialog.Base64Dialog;
import com.luoboduner.moo.tool.ui.dialog.ImageCompressDialog;
import com.luoboduner.moo.tool.ui.dialog.LocalBatchDialog;
import com.luoboduner.moo.tool.util.LocalFileCommit;
import com.luoboduner.moo.tool.util.ToolWorkflowText;
import com.luoboduner.moo.tool.ui.dialog.ImageOcrDialog;
import com.luoboduner.moo.tool.ui.dialog.ImageOcrResultDialog;
import com.luoboduner.moo.tool.ui.dialog.ImageSvgDialog;
import com.luoboduner.moo.tool.ui.dialog.ImageWatermarkDialog;
import com.luoboduner.moo.tool.util.ImageCompressUtil;
import com.luoboduner.moo.tool.util.ImageDisplayUtil;
import com.luoboduner.moo.tool.util.ImageOcrUtil;
import com.luoboduner.moo.tool.util.ImageSvgUtil;
import com.luoboduner.moo.tool.util.ImageWatermarkUtil;
import com.luoboduner.moo.tool.util.TesseractEnvUtil;
import com.luoboduner.moo.tool.ui.form.MainWindow;
import com.luoboduner.moo.tool.ui.form.func.ImageForm;
import com.luoboduner.moo.tool.ui.frame.ScreenCaptureFrame;
import com.luoboduner.moo.tool.util.AlertUtil;
import com.luoboduner.moo.tool.util.I18n;
import com.luoboduner.moo.tool.util.NamingUtil;
import com.luoboduner.moo.tool.util.MsgUtil;
import com.luoboduner.moo.tool.util.SystemUtil;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.lang3.exception.ExceptionUtils;
import org.apache.commons.lang3.time.DateFormatUtils;

import javax.imageio.ImageIO;
import javax.swing.*;
import java.awt.*;
import java.awt.event.*;
import java.awt.image.BufferedImage;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;

/**
 * <pre>
 * ImageListener
 * </pre>
 *
 * @author <a href="https://github.com/rememberber">RememBerBer</a>
 * @since 2019/12/16.
 */
@Slf4j
public class ImageListener {
    public static String selectedName;

    public static Image selectedImage;

    /** 相对原图的展示缩放比例，始终从原图重采样以避免多次缩放导致模糊 */
    private static double displayZoomFactor = 1.0;

    public static final String IMAGE_PATH_PRE_FIX = SystemUtil.CONFIG_HOME + File.separator + "images" + File.separator;

    public static final Image DEFAULT_IMAGE = Toolkit.getDefaultToolkit().getImage(ImageListener.class.getResource("/icon/image_128.png"));

    /** 忽略 JOptionPane 关闭后回传到列表的 Enter 键，避免重命名弹框重复弹出 */
    private static boolean suppressListEnterRename;

    public static void addListeners() {
        ImageForm imageForm = ImageForm.getInstance();

        // 截图
        imageForm.get截图Button().addActionListener(e -> captureScreen());

        // 从剪贴板获取
        imageForm.getSaveFromClipboardButton().addActionListener(e -> getImageFromClipboard());
        if (SystemUtil.isMacOs()) {
            imageForm.getImagePanel().registerKeyboardAction(e -> getImageFromClipboard(), KeyStroke.getKeyStroke(KeyEvent.VK_V, InputEvent.META_DOWN_MASK), JComponent.WHEN_IN_FOCUSED_WINDOW);
        } else {
            imageForm.getImagePanel().registerKeyboardAction(e -> getImageFromClipboard(), KeyStroke.getKeyStroke(KeyEvent.VK_V, InputEvent.CTRL_DOWN_MASK), JComponent.WHEN_IN_FOCUSED_WINDOW);
        }//        MainWindow.getInstance().getTabbedPane().registerKeyboardAction(e -> {
//            int index = MainWindow.getInstance().getTabbedPane().getSelectedIndex();
//            if (index == 11) {
//                imageForm.getImageFromClipboard();
//            }
//        }, KeyStroke.getKeyStroke(KeyEvent.VK_V, InputEvent.CTRL_DOWN_MASK), JComponent.WHEN_IN_FOCUSED_WINDOW);

        // 列表显示切换按钮事件
        imageForm.getListItemButton().addActionListener(e -> {
            int currentDividerLocation = imageForm.getSplitPane().getDividerLocation();
            if (currentDividerLocation < 5) {
                imageForm.getSplitPane().setDividerLocation((int) (App.mainFrame.getWidth() / 5));
            } else {
                imageForm.getSplitPane().setDividerLocation(0);
            }
        });

        // 压缩按钮事件
        imageForm.getScaleImageButton().addActionListener(e -> compressImages(imageForm));

        // 加水印按钮事件
        imageForm.getPressImageButton().addActionListener(e -> watermarkImages(imageForm));

        // OCR 识别按钮事件
        imageForm.getOcrButton().addActionListener(e -> ocrImages(imageForm));

        // 图片矢量化为 SVG
        imageForm.getToSvgButton().addActionListener(e -> convertImagesToSvg(imageForm));

        // 保存按钮事件
        imageForm.getSaveButton().addActionListener(e -> {
            saveImage();
        });
        if (SystemUtil.isMacOs()) {
            imageForm.getImagePanel().registerKeyboardAction(e -> quickSave(), KeyStroke.getKeyStroke(KeyEvent.VK_S, InputEvent.META_DOWN_MASK), JComponent.WHEN_IN_FOCUSED_WINDOW);
        } else {
            imageForm.getImagePanel().registerKeyboardAction(e -> quickSave(), KeyStroke.getKeyStroke(KeyEvent.VK_S, InputEvent.CTRL_DOWN_MASK), JComponent.WHEN_IN_FOCUSED_WINDOW);
        }
        // 点击左侧列表事件
        imageForm.getImageList().addMouseListener(new MouseAdapter() {
            @Override
            public void mousePressed(MouseEvent e) {
                quickSave();
                int index = imageForm.getImageList().locationToIndex(e.getPoint());
                if (index == -1) {
                    return;
                }
                DefaultListModel<String> listModel = (DefaultListModel<String>) imageForm.getImageList().getModel();
                showImageByFileName(imageForm, listModel.getElementAt(index));
                super.mousePressed(e);
            }
        });

        // 左侧列表鼠标点击事件（显示下方删除按钮）
        imageForm.getImageList().addMouseListener(new MouseListener() {
            @Override
            public void mouseClicked(MouseEvent e) {
                imageForm.getDeletePanel().setVisible(true);
            }

            @Override
            public void mousePressed(MouseEvent e) {

            }

            @Override
            public void mouseReleased(MouseEvent e) {

            }

            @Override
            public void mouseEntered(MouseEvent e) {

            }

            @Override
            public void mouseExited(MouseEvent e) {

            }
        });

        // 浏览区点击事件，隐藏删除按钮
        imageForm.getShowImagePanel().addMouseListener(new MouseListener() {
            @Override
            public void mouseClicked(MouseEvent e) {
                imageForm.getDeletePanel().setVisible(false);
                // 双击打开图片
                int clickTimes = e.getClickCount();
                if (clickTimes == 2) {
                    File imageFile = resolveCurrentImageFile(imageForm);
                    if (imageFile == null) {
                        return;
                    }
                    try {
                        Desktop.getDesktop().open(imageFile);
                    } catch (IOException ex) {
                        log.error(ExceptionUtils.getStackTrace(ex));
                    }
                }
            }

            @Override
            public void mousePressed(MouseEvent e) {

            }

            @Override
            public void mouseReleased(MouseEvent e) {

            }

            @Override
            public void mouseEntered(MouseEvent e) {

            }

            @Override
            public void mouseExited(MouseEvent e) {

            }
        });

        // 从系统打开按钮事件
        imageForm.getOpenButton().addActionListener(e -> {
            File imageFile = resolveCurrentImageFile(imageForm);
            if (imageFile == null) {
                MsgUtil.info(imageForm.getImagePanel(), "msg.selectImageFirst");
                return;
            }
            try {
                Desktop.getDesktop().open(imageFile);
            } catch (IOException ex) {
                log.error(ExceptionUtils.getStackTrace(ex));
            }
        });

        // 删除按钮事件
        imageForm.getDeleteButton().addActionListener(e -> {
            deleteFiles(imageForm);
        });

        // 左侧列表按键事件（重命名）
        imageForm.getImageList().addKeyListener(new KeyListener() {
            @Override
            public void keyTyped(KeyEvent e) {

            }

            @Override
            public void keyPressed(KeyEvent evt) {

            }

            @Override
            public void keyReleased(KeyEvent evt) {
                if (evt.getKeyCode() == KeyEvent.VK_ENTER) {
                    if (suppressListEnterRename) {
                        suppressListEnterRename = false;
                        return;
                    }
                    renameSelectedImage(imageForm);
                } else if (evt.getKeyCode() == KeyEvent.VK_DELETE) {
                    deleteFiles(imageForm);
                } else if (evt.getKeyCode() == KeyEvent.VK_UP || evt.getKeyCode() == KeyEvent.VK_DOWN) {
                    quickSave();
                    int selectedIndex = imageForm.getImageList().getSelectedIndex();
                    if (selectedIndex < 0) {
                        return;
                    }
                    DefaultListModel<String> listModel = (DefaultListModel<String>) imageForm.getImageList().getModel();
                    showImageByFileName(imageForm, listModel.getElementAt(selectedIndex));
                }
            }
        });

        // 复制到剪贴板
        imageForm.getCopyToClipboardButton().addActionListener(e -> copyToClipboard());
        if (SystemUtil.isMacOs()) {
            imageForm.getImagePanel().registerKeyboardAction(e -> copyToClipboard(), KeyStroke.getKeyStroke(KeyEvent.VK_C, InputEvent.META_DOWN_MASK), JComponent.WHEN_IN_FOCUSED_WINDOW);
        } else {
            imageForm.getImagePanel().registerKeyboardAction(e -> copyToClipboard(), KeyStroke.getKeyStroke(KeyEvent.VK_C, InputEvent.CTRL_DOWN_MASK), JComponent.WHEN_IN_FOCUSED_WINDOW);
        }
        // 新建
        imageForm.getNewButton().addActionListener(e -> newImage());
        if (SystemUtil.isMacOs()) {
            imageForm.getImagePanel().registerKeyboardAction(e -> newImage(), KeyStroke.getKeyStroke(KeyEvent.VK_N, InputEvent.META_DOWN_MASK), JComponent.WHEN_IN_FOCUSED_WINDOW);
        } else {
            imageForm.getImagePanel().registerKeyboardAction(e -> newImage(), KeyStroke.getKeyStroke(KeyEvent.VK_N, InputEvent.CTRL_DOWN_MASK), JComponent.WHEN_IN_FOCUSED_WINDOW);
        }

        // 导出
        imageForm.getExportButton().addActionListener(e -> {
            int[] selectedIndices = imageForm.getImageList().getSelectedIndices();

            try {
                if (selectedIndices.length > 0) {
                    SystemFileChooser fileChooser = new SystemFileChooser(App.config.getImageExportPath());
                    fileChooser.setFileSelectionMode(SystemFileChooser.DIRECTORIES_ONLY);
                    int approve = fileChooser.showOpenDialog(imageForm.getImagePanel());
                    String exportPath;
                    if (approve == SystemFileChooser.APPROVE_OPTION) {
                        exportPath = fileChooser.getSelectedFile().getAbsolutePath();
                        App.config.setImageExportPath(exportPath);
                        App.config.save();
                    } else {
                        return;
                    }

                    DefaultListModel<String> listModel = (DefaultListModel<String>) imageForm.getImageList().getModel();
                    for (int index : selectedIndices) {
                        String fileName = listModel.getElementAt(index);
                        File exportFile = FileUtil.touch(exportPath + File.separator + fileName);
                        FileUtil.copy(FileUtil.file(IMAGE_PATH_PRE_FIX + fileName), exportFile, true);
                    }
                    MsgUtil.success(imageForm.getImagePanel(), "msg.exportSuccess");
                    try {
                        Desktop desktop = Desktop.getDesktop();
                        desktop.open(new File(exportPath));
                    } catch (Exception e2) {
                        log.error(ExceptionUtils.getStackTrace(e2));
                    }
                } else {
                    MsgUtil.info(imageForm.getImagePanel(), "msg.selectAtLeastOne");
                }

            } catch (Exception e1) {
                MsgUtil.errorWithDetail(imageForm.getImagePanel(), "msg.exportFailed", e1.getMessage());
                log.error(ExceptionUtils.getStackTrace(e1));
            }

        });

        // 导出为Base64
        imageForm.getToBase64Button().addActionListener(e -> {
            File imageFile = resolveCurrentImageFile(imageForm);
            if (imageFile == null || !imageFile.isFile()) {
                MsgUtil.info(imageForm.getImagePanel(), "msg.selectOrSaveImageFirst");
                return;
            }
            Base64Dialog dialog = new Base64Dialog();

            dialog.setToTextArea(Base64.encode(imageFile));

            dialog.pack();
            dialog.setVisible(true);
        });

        // 从Base64获取
        imageForm.getFromBase64Button().addActionListener(e -> {
            try {
                Base64Dialog.textInputValue = null;
                Base64Dialog.ok = false;
                Base64Dialog dialog = new Base64Dialog();
                dialog.pack();
                dialog.setVisible(true);

                if (Base64Dialog.ok && StringUtils.isNotBlank(Base64Dialog.textInputValue)) {
                    ImageIcon imageIcon = new ImageIcon(Base64.decode(Base64Dialog.textInputValue.getBytes()));
                    Image image = imageIcon.getImage();
                    ImageListener.selectedImage = image;
                    if (image != null) {
                        selectedName = null;
                        displayZoomFactor = 1.0;
                        updateImageDisplay(imageForm);

                        selectedName = NamingUtil.defaultUntitledName();
                        File imageFile = FileUtil.touch(new File(IMAGE_PATH_PRE_FIX + selectedName + ".png"));
                        ImageIO.write(toBufferedImage(selectedImage), "png", imageFile);
                        ImageForm.initList();
                    } else {
                        MsgUtil.info(App.mainFrame, "msg.invalidImageBase64");
                    }
                }
            } catch (Exception e1) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.base64FetchFailed", e1.getMessage());
                log.error("从Base64获取异常,{}", ExceptionUtils.getStackTrace(e1));
            }

        });

        imageForm.getZoomInButton().addActionListener(e -> {
            if (selectedImage == null) {
                return;
            }
            displayZoomFactor *= 1.1;
            updateImageDisplay(imageForm);
        });

        imageForm.getZoomOutButton().addActionListener(e -> {
            if (selectedImage == null) {
                return;
            }
            displayZoomFactor *= 0.9;
            updateImageDisplay(imageForm);
        });

        imageForm.getOriginalSizeButton().addActionListener(e -> {
            if (selectedImage == null) {
                return;
            }
            displayZoomFactor = 1.0;
            updateImageDisplay(imageForm);
        });

        imageForm.getFitSizeButton().addActionListener(e -> {
            if (selectedImage == null) {
                return;
            }
            double scale = ImageDisplayUtil.getScaleFactor(imageForm.getImagePreview());
            BufferedImage source = toBufferedImage(selectedImage);
            int baseLogicalWidth = Math.max(1, (int) Math.round(source.getWidth() / scale));
            int availableWidth = imageForm.getScrollPane().getViewport().getWidth();
            if (availableWidth <= 0) {
                availableWidth = imageForm.getImageControlPanel().getWidth();
            }
            if (availableWidth > 0) {
                displayZoomFactor = (double) availableWidth / baseLogicalWidth;
            }
            updateImageDisplay(imageForm);
        });

        // 左侧列表增加右键菜单
        JPopupMenu noteListPopupMenu = new JPopupMenu();
        JMenuItem renameMenuItem = new JMenuItem(I18n.get("common.rename"));
        JMenuItem deleteMenuItem = new JMenuItem(I18n.get("common.delete"));
        JMenuItem exportMenuItem = new JMenuItem(I18n.get("common.export"));
        noteListPopupMenu.add(renameMenuItem);
        noteListPopupMenu.add(deleteMenuItem);
        noteListPopupMenu.add(exportMenuItem);
        imageForm.getImageList().setComponentPopupMenu(noteListPopupMenu);

        renameMenuItem.addActionListener(e -> renameSelectedImage(imageForm));

        deleteMenuItem.addActionListener(e -> {
            deleteFiles(imageForm);
        });

        exportMenuItem.addActionListener(e -> exportImages(imageForm));


    }

    private static List<File> selectedFiles(ImageForm form) {
        DefaultListModel<String> model=(DefaultListModel<String>)form.getImageList().getModel();
        List<File> files=new ArrayList<>();
        for(int index:form.getImageList().getSelectedIndices()) files.add(FileUtil.file(IMAGE_PATH_PRE_FIX+model.getElementAt(index)));
        return List.copyOf(files);
    }

    private static boolean confirmImageOverwrite(ImageForm form,int count) {
        Object[] choices={ToolWorkflowText.text("Replace","覆盖","上書き"),ToolWorkflowText.text("Cancel","取消","キャンセル")};
        return JOptionPane.showOptionDialog(form.getImagePanel(),I18n.format("msg.confirmOverwrite",count)+"\n"+
                ToolWorkflowText.text("A different output format will keep the original file.","输出格式变化时将保留原文件。","出力形式が異なる場合は元ファイルを保持します。"),
                I18n.get("msg.confirmOverwriteTitle"),JOptionPane.DEFAULT_OPTION,JOptionPane.WARNING_MESSAGE,null,choices,choices[1])==0;
    }

    private static void refreshProcessedImage(ImageForm form,String name) {
        ImageForm.initList();
        if(name==null) return;
        DefaultListModel<String> model=(DefaultListModel<String>)form.getImageList().getModel();
        for(int i=0;i<model.size();i++) {
            String file=model.getElementAt(i), base=FileUtil.mainName(file);
            if(name.equals(base)||base.startsWith(name+"_compressed")||base.startsWith(name+"_watermarked")) {
                form.getImageList().setSelectedIndex(i); showImageByFileName(form,file); break;
            }
        }
    }

    private static void compressImages(ImageForm imageForm) {
        List<File> files=selectedFiles(imageForm);
        if(files.isEmpty()) { MsgUtil.info(imageForm.getImagePanel(),"msg.selectAtLeastOneImage"); return; }
        ImageCompressDialog dialog=new ImageCompressDialog(files.size()); dialog.setVisible(true);
        if(!dialog.isConfirmed()) return;
        ImageCompressUtil.CompressOptions options=dialog.getOptions();
        if(options.getOutputMode()==ImageCompressUtil.OutputMode.OVERWRITE&&!confirmImageOverwrite(imageForm,files.size())) return;
        String refresh=selectedName, title=I18n.get("msg.compressCompleteTitle");
        LocalBatchDialog.run(imageForm.getImagePanel(),title,files.stream().map(File::getName).toList(),(index,cancel,progress)->{
            var result=ImageCompressUtil.compress(files.get(index),options,cancel);
            return result.isSuccess()?LocalBatchDialog.Outcome.ok(result.getSavedBytes()):LocalBatchDialog.Outcome.failed(result.getErrorMessage());
        },null,result->{refreshProcessedImage(imageForm,refresh);LocalBatchDialog.showSummary(imageForm.getImagePanel(),title,result,files.size());});
    }

    private static void exportImages(ImageForm form) {
        List<File> files=selectedFiles(form);
        if(files.isEmpty()){MsgUtil.info(form.getImagePanel(),"msg.selectAtLeastOne");return;}
        SystemFileChooser chooser=new SystemFileChooser(App.config.getImageExportPath());
        chooser.setFileSelectionMode(SystemFileChooser.DIRECTORIES_ONLY);
        if(chooser.showOpenDialog(form.getImagePanel())!=SystemFileChooser.APPROVE_OPTION)return;
        File output=chooser.getSelectedFile();
        try {
            List<LocalFileCommit.Target> targets=new ArrayList<>();
            for(File file:files) {
                var target=LocalFileCommit.plan(output.toPath().resolve(file.getName()));
                if(file.toPath().toAbsolutePath().normalize().equals(target.path())||target.exists()&&java.nio.file.Files.isSameFile(file.toPath(),target.path()))
                    throw new IOException("Export destination must differ from source");
                targets.add(target);
            }
            if(!PdfQueueUi.confirmOverwrite(form.getImagePanel(),targets))return;
            App.config.setImageExportPath(output.getAbsolutePath()); App.config.save();
            String title=ToolWorkflowText.text("Export images","导出图像","画像をエクスポート");
            LocalBatchDialog.run(form.getImagePanel(),title,files.stream().map(File::getName).toList(),(index,cancel,progress)->{
                var target=targets.get(index);
                LocalFileCommit.write(target,target.exists(),cancel,temp->java.nio.file.Files.copy(files.get(index).toPath(),temp,java.nio.file.StandardCopyOption.REPLACE_EXISTING));
                return LocalBatchDialog.Outcome.ok(0);
            },null,result->LocalBatchDialog.showSummary(form.getImagePanel(),title,result,files.size()));
        } catch(Exception e){MsgUtil.errorWithDetail(form.getImagePanel(),"msg.exportFailed",e.getMessage());}
    }

    private static void convertImagesToSvg(ImageForm imageForm) {
        List<File> files=selectedFiles(imageForm);
        if(files.isEmpty()){MsgUtil.info(imageForm.getImagePanel(),"msg.selectAtLeastOneImage");return;}
        ImageSvgDialog optionsDialog=new ImageSvgDialog(files.size()); optionsDialog.setVisible(true);
        if(!optionsDialog.isConfirmed())return;
        ImageSvgUtil.SvgOptions options=optionsDialog.getOptions();
        SystemFileChooser chooser=new SystemFileChooser(App.config.getImageExportPath());
        chooser.setDialogTitle(I18n.get("imageSvg.outputDirectory")); chooser.setFileSelectionMode(SystemFileChooser.DIRECTORIES_ONLY);
        if(chooser.showOpenDialog(imageForm.getImagePanel())!=SystemFileChooser.APPROVE_OPTION)return;
        File output=chooser.getSelectedFile();
        App.config.setImageExportPath(output.getAbsolutePath());App.config.save();
        String title=I18n.get("imageSvg.progressTitle");
        LocalBatchDialog.run(imageForm.getImagePanel(),title,files.stream().map(File::getName).toList(),(index,cancel,progress)->{
            var result=ImageSvgUtil.convert(files.get(index),output,options,cancel);
            return result.success()?LocalBatchDialog.Outcome.ok(0):LocalBatchDialog.Outcome.failed(result.errorMessage());
        },null,result->LocalBatchDialog.showSummary(imageForm.getImagePanel(),title,result,files.size()));
    }

    private static void ocrImages(ImageForm imageForm) {
        List<File> imageFiles = resolveOcrImageFiles(imageForm);
        if (imageFiles.isEmpty()) {
            MsgUtil.info(imageForm.getImagePanel(), "msg.selectAtLeastOneImage");
            return;
        }

        ImageOcrDialog dialog = new ImageOcrDialog(imageFiles.size());
        dialog.setVisible(true);
        if (!dialog.isConfirmed()) {
            return;
        }

        ImageOcrUtil.OcrOptions options = dialog.getOptions();
        String title=I18n.get("msg.ocrTitle");
        List<File> files=List.copyOf(imageFiles);
        StringBuilder recognized=new StringBuilder();
        LocalBatchDialog.run(imageForm.getImagePanel(),title,files.stream().map(File::getName).toList(),(index,cancel,progress)->{
            File file=files.get(index);
            var result=ImageOcrUtil.recognize(file,options);
            LocalFileCommit.checkCancelled(cancel);
            if(files.size()>1) recognized.append("===== ").append(file.getName()).append(" =====\n");
            if(result.isSuccess()) { recognized.append(result.getText()).append("\n\n"); return LocalBatchDialog.Outcome.ok(0); }
            recognized.append("[OCR failed] ").append(result.getErrorMessage()).append("\n\n");
            return LocalBatchDialog.Outcome.failed(result.getErrorMessage());
        },null,result->{
            if(!result.errors().isEmpty()||result.cancelled())LocalBatchDialog.showSummary(imageForm.getImagePanel(),title,result,files.size());
            if(recognized.toString().isBlank()) {
                if(!result.cancelled())MsgUtil.show(imageForm.getImagePanel(),I18n.get("msg.ocrNoText"),"msg.ocrTitle",JOptionPane.INFORMATION_MESSAGE);
            } else new ImageOcrResultDialog(recognized.toString().trim()).setVisible(true);
        });
    }

    private static File resolveCurrentImageFile(ImageForm imageForm) {
        int selectedIndex = imageForm.getImageList().getSelectedIndex();
        DefaultListModel<String> listModel = (DefaultListModel<String>) imageForm.getImageList().getModel();
        if (selectedIndex >= 0) {
            return FileUtil.file(IMAGE_PATH_PRE_FIX + listModel.getElementAt(selectedIndex));
        }
        if (StringUtils.isNotBlank(selectedName)) {
            for (int i = 0; i < listModel.size(); i++) {
                String fileName = listModel.getElementAt(i);
                if (selectedName.equals(FileUtil.mainName(fileName))) {
                    return FileUtil.file(IMAGE_PATH_PRE_FIX + fileName);
                }
            }
            File pngFile = FileUtil.file(IMAGE_PATH_PRE_FIX + selectedName + ".png");
            if (pngFile.isFile()) {
                return pngFile;
            }
        }
        return null;
    }

    private static List<File> resolveOcrImageFiles(ImageForm imageForm) {
        List<File> files = new ArrayList<>();
        int[] selectedIndices = imageForm.getImageList().getSelectedIndices();
        DefaultListModel<String> listModel = (DefaultListModel<String>) imageForm.getImageList().getModel();
        if (selectedIndices.length > 0) {
            for (int index : selectedIndices) {
                files.add(FileUtil.file(IMAGE_PATH_PRE_FIX + listModel.getElementAt(index)));
            }
            return files;
        }
        if (StringUtils.isNotBlank(selectedName)) {
            for (int i = 0; i < listModel.size(); i++) {
                String fileName = listModel.getElementAt(i);
                if (selectedName.equals(FileUtil.mainName(fileName))) {
                    files.add(FileUtil.file(IMAGE_PATH_PRE_FIX + fileName));
                    break;
                }
            }
        }
        return files;
    }

    private static void watermarkImages(ImageForm imageForm) {
        List<File> files=selectedFiles(imageForm);
        if(files.isEmpty()){MsgUtil.info(imageForm.getImagePanel(),"msg.selectAtLeastOneImage");return;}
        ImageWatermarkDialog dialog=new ImageWatermarkDialog(files.size()); dialog.setVisible(true);
        if(!dialog.isConfirmed())return;
        ImageWatermarkUtil.WatermarkOptions options=dialog.getOptions();
        if(options.getOutputMode()==ImageWatermarkUtil.OutputMode.OVERWRITE&&!confirmImageOverwrite(imageForm,files.size()))return;
        String refresh=selectedName,title=I18n.get("msg.watermarkCompleteTitle");
        LocalBatchDialog.run(imageForm.getImagePanel(),title,files.stream().map(File::getName).toList(),(index,cancel,progress)->{
            var result=ImageWatermarkUtil.watermark(files.get(index),options,cancel);
            return result.isSuccess()?LocalBatchDialog.Outcome.ok(0):LocalBatchDialog.Outcome.failed(result.getErrorMessage());
        },null,result->{refreshProcessedImage(imageForm,refresh);LocalBatchDialog.showSummary(imageForm.getImagePanel(),title,result,files.size());});
    }

    public static void showImageByFileName(ImageForm imageForm, String fileName) {
        previewImageAsync(imageForm, fileName);
    }

    /**
     * 后台解码图片，完成后若仍选中同一文件则更新预览。
     */
    public static void previewImageAsync(ImageForm imageForm, String fileName) {
        if (imageForm == null || StringUtils.isBlank(fileName)) {
            return;
        }
        imageForm.getImagePreview().setPlaceholderImage(DEFAULT_IMAGE);
        final String requested = fileName;
        com.luoboduner.moo.tool.ui.startup.AppExecutors.io().execute(() -> {
            try {
                BufferedImage image = ImageIO.read(FileUtil.newFile(IMAGE_PATH_PRE_FIX + requested));
                if (image == null) {
                    SwingUtilities.invokeLater(() ->
                            MsgUtil.error(App.mainFrame, "msg.cannotReadImage", requested));
                    return;
                }
                String pixel = image.getWidth() + " x " + image.getHeight();
                String size = FileUtil.readableFileSize(FileUtil.file(IMAGE_PATH_PRE_FIX + requested).length());
                String info = I18n.format("image.info.size", pixel, size);
                SwingUtilities.invokeLater(() -> {
                    Object selected = imageForm.getImageList().getSelectedValue();
                    if (selected != null && !requested.equals(String.valueOf(selected))) {
                        return;
                    }
                    showDecodedImage(imageForm, requested, image, info);
                });
            } catch (IOException ex) {
                SwingUtilities.invokeLater(() ->
                        MsgUtil.errorDetail(App.mainFrame, "common.exception", ex.getMessage()));
                log.error(ExceptionUtils.getStackTrace(ex));
            }
        });
    }

    /**
     * 使用已在后台解码的图片展示，避免 EDT 再读盘。
     */
    public static void showDecodedImage(ImageForm imageForm, String fileName, BufferedImage image, String infoText) {
        imageForm.getImagePreview().setPlaceholderImage(DEFAULT_IMAGE);
        selectedName = FileUtil.mainName(fileName);
        selectedImage = image;
        if (selectedImage == null) {
            return;
        }
        displayZoomFactor = 1.0;
        updateImageDisplay(imageForm);
        imageForm.getShowImagePanel().updateUI();
        if (StringUtils.isNotBlank(infoText)) {
            imageForm.getImageInfoLabel().setText(infoText);
        } else {
            String pixel = selectedImage.getWidth(null) + " x " + selectedImage.getHeight(null);
            imageForm.getImageInfoLabel().setText(I18n.format("image.info.size", pixel, ""));
        }
    }

    private static void renameSelectedImage(ImageForm imageForm) {
        int selectedIndex = imageForm.getImageList().getSelectedIndex();
        if (selectedIndex < 0) {
            return;
        }
        DefaultListModel<String> model = (DefaultListModel<String>) imageForm.getImageList().getModel();
        String beforeName = model.getElementAt(selectedIndex);
        if (StringUtils.isBlank(beforeName)) {
            return;
        }
        suppressListEnterRename = true;
        String afterName = MsgUtil.inputName(MainWindow.getInstance().getMainPanel(), beforeName);
        if (StringUtils.isBlank(afterName) || afterName.equals(beforeName)) {
            return;
        }
        try {
            FileUtil.rename(FileUtil.file(IMAGE_PATH_PRE_FIX + beforeName), afterName.replace(".png", ""), true, true);
            model.set(selectedIndex, afterName);
            selectedName = afterName.replace(".png", "");
        } catch (Exception e) {
            MsgUtil.errorWithDetail(App.mainFrame, "msg.renameFailedDetail", e.getMessage());
            ImageForm.initList();
            log.error(ExceptionUtils.getStackTrace(e));
        }
    }

    private static void deleteFiles(ImageForm imageForm) {
        try {
            int[] selectedIndices = imageForm.getImageList().getSelectedIndices();

            if (selectedIndices.length == 0) {
                MsgUtil.info(App.mainFrame, "msg.selectAtLeastOne");
            } else {
                int isDelete = MsgUtil.confirm(App.mainFrame, "msg.confirmDelete");
                if (isDelete == JOptionPane.YES_OPTION) {
                    DefaultListModel<String> listModel = (DefaultListModel<String>) imageForm.getImageList().getModel();

                    for (int selectedIndex : selectedIndices) {
                        String fileName = listModel.getElementAt(selectedIndex);
                        FileUtil.del(IMAGE_PATH_PRE_FIX + fileName);
                    }
                    selectedName = null;
                    ImageForm.initList();
                }
            }
        } catch (Exception e1) {
            MsgUtil.errorWithDetail(App.mainFrame, "msg.deleteFailed", e1.getMessage());
            log.error(ExceptionUtils.getStackTrace(e1));
        }
    }

    private static void newImage() {
        ImageForm imageForm = ImageForm.getInstance();
        imageForm.getImagePreview().setPlaceholderImage(DEFAULT_IMAGE);
        selectedName = null;
        selectedImage = null;
        displayZoomFactor = 1.0;

        Image image = ClipboardUtil.getImage();
        ImageListener.selectedImage = image;
        if (image != null) {
            updateImageDisplay(imageForm);
        }
    }

    public static void captureScreen() {
        GraphicsEnvironment ge = GraphicsEnvironment.getLocalGraphicsEnvironment();
        GraphicsDevice gd = ge.getDefaultScreenDevice();
        if (!gd.isWindowTranslucencySupported(GraphicsDevice.WindowTranslucency.PERPIXEL_TRANSLUCENT)) {
            MsgUtil.info(App.mainFrame, "msg.screenshotUnsupported");
            return;
        }

        App.mainFrame.setVisible(false);
        Timer timer = new Timer(150, evt -> {
            ((Timer) evt.getSource()).stop();
            ScreenCaptureFrame.start(
                    ImageListener::loadCapturedImage,
                    Init::showMainFrame
            );
        });
        timer.setRepeats(false);
        timer.start();
    }

    private static void loadCapturedImage(BufferedImage image) {
        try {
            Init.showMainFrame();
            ImageForm imageForm = ImageForm.getInstance();
            selectedImage = image;
            selectedName = "截图_" + DateFormatUtils.format(new Date(), "yyyy-MM-dd_HH-mm-ss");
            displayZoomFactor = 1.0;
            updateImageDisplay(imageForm);

            File imageFile = FileUtil.touch(new File(IMAGE_PATH_PRE_FIX + selectedName + ".png"));
            ImageIO.write(image, "png", imageFile);
            ImageForm.initList();

            String pixel = image.getWidth() + " x " + image.getHeight();
            String size = FileUtil.readableFileSize(imageFile.length());
            imageForm.getImageInfoLabel().setText(I18n.format("image.info.size", pixel, size));
        } catch (Exception ex) {
            MsgUtil.errorWithDetail(App.mainFrame, "msg.screenshotSaveFailed", ex.getMessage());
            log.error(ExceptionUtils.getStackTrace(ex));
        }
    }

    public static void getImageFromClipboard() {
        try {
            ImageForm imageForm = ImageForm.getInstance();
            Image image = ClipboardUtil.getImage();
            ImageListener.selectedImage = image;
            if (image != null) {
                selectedName = null;
                displayZoomFactor = 1.0;
                updateImageDisplay(imageForm);

                selectedName = NamingUtil.defaultUntitledName();
                File imageFile = FileUtil.touch(new File(IMAGE_PATH_PRE_FIX + selectedName + ".png"));
                ImageIO.write(toBufferedImage(selectedImage), "png", imageFile);
                ImageForm.initList();
            } else {
                MsgUtil.info(App.mainFrame, "msg.clipboardNoImage");
            }
        } catch (HeadlessException ex) {
            ex.printStackTrace();
            log.error(ExceptionUtils.getStackTrace(ex));
        } catch (IOException e) {
            e.printStackTrace();
            log.error(ExceptionUtils.getStackTrace(e));
        }
    }

    private static void copyToClipboard() {
        if (selectedImage == null) {
            MsgUtil.info(App.mainFrame, "msg.selectImageFirst");
            return;
        }
        try {
            ClipboardUtil.setImage(selectedImage);
            ImageForm imageForm = ImageForm.getInstance();
            AlertUtil.buttonInfo(imageForm.getCopyToClipboardButton(), "复制到剪贴板", "已复制", 2000);

        } catch (Exception e1) {
            MsgUtil.errorWithDetail(App.mainFrame, "msg.copyFailed", e1.getMessage());
            log.error(ExceptionUtils.getStackTrace(e1));
        }
    }

    /**
     * save for manual
     */
    private static void saveImage() {
        if (StringUtils.isEmpty(selectedName)) {
            selectedName = NamingUtil.defaultUntitledName();
        }
        String name = MsgUtil.inputName(MainWindow.getInstance().getMainPanel(), selectedName);
        if (StringUtils.isNotBlank(name)) {
            try {
                if (selectedImage != null) {
                    File imageFile = FileUtil.touch(new File(IMAGE_PATH_PRE_FIX + name + ".png"));
                    ImageIO.write(toBufferedImage(selectedImage), "png", imageFile);
                    ImageForm.initList();
                }
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.saveFailed", ex.getMessage());
                log.error(ExceptionUtils.getStackTrace(ex));
            }
        }
    }

    /**
     * save for quick key and item change
     */
    private static void quickSave() {
        try {
            if (selectedImage != null && selectedName == null) {
                String tempName = NamingUtil.defaultUntitledName();
                String name = MsgUtil.inputName(MainWindow.getInstance().getMainPanel(), tempName);
                if (StringUtils.isNotBlank(name)) {
                    name = name.replace(".png", "");

                    File imageFile = FileUtil.touch(new File(IMAGE_PATH_PRE_FIX + name + ".png"));
                    ImageIO.write(toBufferedImage(selectedImage), "png", imageFile);
                    ImageForm.initList();
                    selectedName = name;
                }
            }
        } catch (Exception ex) {
            log.error(ExceptionUtils.getStackTrace(ex));
        }
    }

    private static void updateImageDisplay(ImageForm imageForm) {
        if (selectedImage == null) {
            return;
        }
        imageForm.getImagePreview().setSourceImage(toBufferedImage(selectedImage), displayZoomFactor);
        imageForm.getShowImagePanel().revalidate();
        imageForm.getShowImagePanel().repaint();
    }

    public static BufferedImage toBufferedImage(Image image) {
        if (image instanceof BufferedImage bufferedImage) {
            return bufferedImage;
        }
        int width = image.getWidth(null);
        int height = image.getHeight(null);
        if (width < 1 || height < 1) {
            MediaTracker tracker = new MediaTracker(new JLabel());
            tracker.addImage(image, 0);
            try {
                tracker.waitForID(0, 5000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("图片加载被中断", e);
            }
            width = image.getWidth(null);
            height = image.getHeight(null);
        }
        if (width < 1 || height < 1) {
            throw new IllegalStateException("无法获取图片尺寸");
        }
        BufferedImage bufferedImage = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = bufferedImage.createGraphics();
        g.drawImage(image, 0, 0, null);
        g.dispose();
        return bufferedImage;
    }
}

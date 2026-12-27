package com.luoboduner.moo.tool.ui.listener.func;

import cn.hutool.core.thread.ThreadUtil;
import cn.hutool.log.Log;
import cn.hutool.log.LogFactory;
import cn.hutool.json.JSONUtil;
import com.luoboduner.moo.tool.App;
import com.luoboduner.moo.tool.dao.THttpRequestHistoryMapper;
import com.luoboduner.moo.tool.dao.TMsgHttpMapper;
import com.luoboduner.moo.tool.domain.TMsgHttp;
import com.luoboduner.moo.tool.service.HttpMsgMaker;
import com.luoboduner.moo.tool.service.HttpMsgSender;
import com.luoboduner.moo.tool.service.HttpSendResult;
import com.luoboduner.moo.tool.ui.component.FindReplaceBar;
import com.luoboduner.moo.tool.ui.form.MainWindow;
import com.luoboduner.moo.tool.ui.form.func.HttpRequestForm;
import com.luoboduner.moo.tool.ui.form.func.HttpResultForm;
import com.luoboduner.moo.tool.ui.frame.HttpResultFrame;
import com.luoboduner.moo.tool.ui.dialog.JsonResultDialog;
import com.luoboduner.moo.tool.util.CurlParserUtil;
import com.luoboduner.moo.tool.util.AutoIndentDocumentFilter;
import com.luoboduner.moo.tool.util.MybatisUtil;
import com.luoboduner.moo.tool.util.SqliteUtil;
import com.luoboduner.moo.tool.util.I18n;
import com.luoboduner.moo.tool.util.MsgUtil;
import com.luoboduner.moo.tool.util.NamingUtil;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.lang3.exception.ExceptionUtils;
import org.apache.commons.lang3.time.DateFormatUtils;

import javax.swing.*;
import javax.swing.event.DocumentEvent;
import javax.swing.event.DocumentListener;
import javax.swing.table.DefaultTableModel;
import java.awt.event.*;
import java.util.Date;
import java.util.HashSet;
import java.util.Set;

/**
 * <pre>
 * Http请求事件监听
 * </pre>
 *
 * @author <a href="https://github.com/rememberber">Zhou Bo</a>
 * @since 2019/9/7.
 */
@Slf4j
public class HttpRequestListener {

    private static final Log logger = LogFactory.get();

    private static TMsgHttpMapper msgHttpMapper = MybatisUtil.getSqlSession().getMapper(TMsgHttpMapper.class);
    private static THttpRequestHistoryMapper httpRequestHistoryMapper = MybatisUtil.getSqlSession().getMapper(THttpRequestHistoryMapper.class);

    public static String selectedName;

    /** 忽略 JOptionPane 关闭后回传到列表的 Enter 键，避免重命名弹框重复弹出 */
    private static boolean suppressListEnterRename;

    public static void addListeners() {
        HttpRequestForm httpRequestForm = HttpRequestForm.getInstance();

        httpRequestForm.getSaveButton().addActionListener(e -> {
            String suggested=StringUtils.isBlank(selectedName)?NamingUtil.defaultUntitledName():selectedName;
            String name = MsgUtil.inputName(MainWindow.getInstance().getMainPanel(), suggested);
            if (StringUtils.isNotBlank(name) && JOptionPane.showConfirmDialog(App.mainFrame,I18n.get("httpRequest.saveSecretConfirm"),"HTTP",JOptionPane.OK_CANCEL_OPTION)==JOptionPane.OK_OPTION) {
                HttpMsgMaker.capture(); // commit any active table edit before the explicit save
                HttpRequestForm.save(name);
                selectedName=name;
            }
        });

        // 点击左侧列表事件
        httpRequestForm.getNoteList().addMouseListener(new MouseAdapter() {
            @Override
            public void mousePressed(MouseEvent e) {
                int index = httpRequestForm.getNoteList().locationToIndex(e.getPoint());
                if (index == -1) {
                    return;
                }
                DefaultListModel<TMsgHttp> listModel = (DefaultListModel<TMsgHttp>) httpRequestForm.getNoteList().getModel();
                String name = listModel.getElementAt(index).getMsgName();
                selectedName = name;
                HttpRequestForm.initMsg(name);
                super.mousePressed(e);
            }
        });

        // 删除按钮事件
        httpRequestForm.getDeleteButton().addActionListener(e -> deleteFiles(httpRequestForm));

        // 添加按钮事件
        httpRequestForm.getAddButton().addActionListener(e -> {
            HttpRequestForm.clearAllField();
            selectedName = null;
        });

        // 导入 cURL 按钮事件（URL 文本框尾随按钮）
        httpRequestForm.getImportCurlButton().addActionListener(e -> {
            try {
                JsonResultDialog dialog = new JsonResultDialog(null, I18n.get("http.curlInputPrompt"), "Input");
                dialog.setVisible(true);
                String curl = JsonResultDialog.textInputValue;
                if (StringUtils.isBlank(curl)) {
                    return;
                }
                CurlParserUtil.CurlResult result = CurlParserUtil.parse(curl);

                int headerCount = result.getHeaders() == null ? 0 : result.getHeaders().size();
                int cookieCount = result.getCookies() == null ? 0 : result.getCookies().size();
                int bodyLen = result.getBody() == null ? 0 : result.getBody().length();
                String methodShow = result.getMethod() == null ? "" : result.getMethod();
                String urlShow = result.getUrl() == null ? "" : result.getUrl();

                String msg = I18n.format("msg.confirmImportBody", methodShow, urlShow, headerCount, cookieCount, bodyLen);
                int confirm = JOptionPane.showConfirmDialog(App.mainFrame, msg, I18n.get("msg.confirmImport"), JOptionPane.YES_NO_OPTION);
                if (confirm != JOptionPane.YES_OPTION) {
                    return;
                }

                HttpRequestForm.clearAllField();
                HttpRequestForm.applyImportedRequest(result);
                if(java.util.Set.of("GET","HEAD","OPTIONS").contains(result.getMethod()))HttpRequestForm.splitQueryToParamTable(result.getUrl());
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.importCurlFailed", ex.getClass().getSimpleName());
            }
        });

        // Body 自动缩进（回车保持缩进/格式化）
        try {
            javax.swing.text.AbstractDocument doc = (javax.swing.text.AbstractDocument) httpRequestForm.getBodyTextArea().getDocument();
            doc.setDocumentFilter(new AutoIndentDocumentFilter(() -> (String) httpRequestForm.getBodyTypeComboBox().getSelectedItem()));
        } catch (Exception ignore) {
        }

        if (httpRequestForm.getResponseFindButton() != null) {
            httpRequestForm.getResponseFindButton().addActionListener(e -> showFindPanel());
        }
        if (httpRequestForm.getResponseBodyTextArea() != null) {
            httpRequestForm.getResponseBodyTextArea().addKeyListener(new KeyAdapter() {
                @Override
                public void keyPressed(KeyEvent evt) {
                    if ((evt.isControlDown() || evt.isMetaDown()) && evt.getKeyCode() == KeyEvent.VK_F) {
                        showFindPanel();
                    }
                }
            });
        }

        // 左侧列表按键事件（重命名）
        httpRequestForm.getNoteList().addKeyListener(new KeyListener() {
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
                    renameSelectedMsg(httpRequestForm);
                } else if (evt.getKeyCode() == KeyEvent.VK_DELETE) {
                    deleteFiles(httpRequestForm);
                } else if (evt.getKeyCode() == KeyEvent.VK_UP || evt.getKeyCode() == KeyEvent.VK_DOWN) {
                    int selectedIndex = httpRequestForm.getNoteList().getSelectedIndex();
                    if (selectedIndex < 0) {
                        return;
                    }
                    DefaultListModel<TMsgHttp> listModel = (DefaultListModel<TMsgHttp>) httpRequestForm.getNoteList().getModel();
                    String name = listModel.getElementAt(selectedIndex).getMsgName();
                    selectedName = name;
                    HttpRequestForm.initMsg(name);
                    HttpRequestForm.initHistoryTable();
                }
            }
        });

        httpRequestForm.getParamAddButton().addActionListener(e -> {
            String[] data = new String[2];
            data[0] = httpRequestForm.getParamNameTextField().getText();
            data[1] = httpRequestForm.getParamValueTextField().getText();

            if (httpRequestForm.getParamTable().getModel().getRowCount() == 0) {
                HttpRequestForm.initParamTable();
            }

            DefaultTableModel tableModel = (DefaultTableModel) httpRequestForm.getParamTable().getModel();
            int rowCount = tableModel.getRowCount();

            Set<String> keySet = new HashSet<>();
            String keyData;
            for (int i = 0; i < rowCount; i++) {
                keyData = (String) tableModel.getValueAt(i, 0);
                keySet.add(keyData);
            }

            if (StringUtils.isEmpty(data[0]) || StringUtils.isEmpty(data[1])) {
                MsgUtil.info(App.mainFrame, "msg.nameValueRequired");
            } else if (keySet.contains(data[0])) {
                MsgUtil.info(App.mainFrame, "msg.nameDuplicate");
            } else {
                tableModel.addRow(data);
            }
        });

        httpRequestForm.getHeaderAddButton().addActionListener(e -> {
            String[] data = new String[2];
            data[0] = httpRequestForm.getHeaderNameTextField().getText();
            data[1] = httpRequestForm.getHeaderValueTextField5().getText();

            if (httpRequestForm.getHeaderTable().getModel().getRowCount() == 0) {
                HttpRequestForm.initHeaderTable();
            }

            DefaultTableModel tableModel = (DefaultTableModel) httpRequestForm.getHeaderTable().getModel();
            int rowCount = tableModel.getRowCount();

            Set<String> keySet = new HashSet<>();
            String keyData;
            for (int i = 0; i < rowCount; i++) {
                keyData = (String) tableModel.getValueAt(i, 0);
                keySet.add(keyData);
            }

            if (StringUtils.isEmpty(data[0]) || StringUtils.isEmpty(data[1])) {
                MsgUtil.info(App.mainFrame, "msg.nameValueRequired");
            } else if (keySet.contains(data[0])) {
                MsgUtil.info(App.mainFrame, "msg.nameDuplicate");
            } else {
                tableModel.addRow(data);
            }
        });

        httpRequestForm.getCookieAddButton().addActionListener(e -> {
            String[] data = new String[5];
            data[0] = httpRequestForm.getCookieNameTextField().getText();
            data[1] = httpRequestForm.getCookieValueTextField().getText();
            data[2] = httpRequestForm.getCookieDomainTextField().getText();
            data[3] = httpRequestForm.getCookiePathTextField().getText();
            data[4] = httpRequestForm.getCookieExpiryTextField().getText();

            if (httpRequestForm.getCookieTable().getModel().getRowCount() == 0) {
                HttpRequestForm.initCookieTable();
            }

            DefaultTableModel tableModel = (DefaultTableModel) httpRequestForm.getCookieTable().getModel();
            int rowCount = tableModel.getRowCount();

            Set<String> keySet = new HashSet<>();
            String keyData;
            for (int i = 0; i < rowCount; i++) {
                keyData = (String) tableModel.getValueAt(i, 0);
                keySet.add(keyData);
            }

            if (StringUtils.isEmpty(data[0]) || StringUtils.isEmpty(data[1]) || StringUtils.isEmpty(data[4])) {
                MsgUtil.info(App.mainFrame, "msg.nameValueExpiryRequired");
            } else if (keySet.contains(data[0])) {
                MsgUtil.info(App.mainFrame, "msg.nameDuplicate");
            } else {
                tableModel.addRow(data);
            }
        });

        // 消息类型切换事件
        httpRequestForm.getMethodComboBox().addItemListener(e -> {
            if (e.getStateChange() == ItemEvent.SELECTED) {
                HttpRequestForm.switchMethod(e.getItem().toString());
            }
        });

        httpRequestForm.getSendToWindowButton().addActionListener(e -> sendRequest(httpRequestForm,true));
        httpRequestForm.getSendButton().addActionListener(e -> {
            if(activeSender!=null){activeSender.cancel();return;}
            sendRequest(httpRequestForm,false);
        });
        // Body 格式化按钮事件
        if (httpRequestForm.getBodyFormatButton() != null) {
            httpRequestForm.getBodyFormatButton().addActionListener(e -> {
                try {
                    String bodyType = (String) httpRequestForm.getBodyTypeComboBox().getSelectedItem();
                    String text = httpRequestForm.getBodyTextArea().getText();
                    if (StringUtils.isBlank(text)) {
                        MsgUtil.info(App.mainFrame, "msg.bodyEmpty");
                        return;
                    }
                    String formatted;
                    if ("application/json".equalsIgnoreCase(bodyType)) {
                        try {
                            formatted = JSONUtil.toJsonPrettyStr(text);
                        } catch (Exception ex) {
                            MsgUtil.errorWithDetail(App.mainFrame, "msg.jsonFormatFailed", ex.getMessage());
                            return;
                        }
                    } else if ("application/xml".equalsIgnoreCase(bodyType) || "text/xml".equalsIgnoreCase(bodyType)) {
                        try {
                            // pre-validate XML
                            var factory=javax.xml.parsers.DocumentBuilderFactory.newInstance();
                            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);
                            factory.setAttribute(javax.xml.XMLConstants.ACCESS_EXTERNAL_DTD,"");
                            factory.setAttribute(javax.xml.XMLConstants.ACCESS_EXTERNAL_SCHEMA,"");
                            factory.newDocumentBuilder().parse(new org.xml.sax.InputSource(new java.io.StringReader(text)));
                        } catch (Exception ex) {
                            MsgUtil.errorWithDetail(App.mainFrame, "msg.xmlFormatFailed", ex.getMessage());
                            return;
                        }
                        formatted = com.luoboduner.moo.tool.util.XmlReformatUtil.format(text);
                    } else {
                        MsgUtil.info(App.mainFrame, "msg.bodyTypeNoFormat");
                        return;
                    }
                    httpRequestForm.getBodyTextArea().setText(formatted);
                    httpRequestForm.getBodyTextArea().setCaretPosition(0);
                } catch (Exception ex) {
                    MsgUtil.errorWithDetail(App.mainFrame, "msg.formatFailedShort", ex.getMessage());
                    logger.error(ExceptionUtils.getStackTrace(ex));
                }
            });
        }

        // 搜索框变更事件
        httpRequestForm.getSearchTextField().getDocument().addDocumentListener(new DocumentListener() {
            @Override
            public void insertUpdate(DocumentEvent e) {
                HttpRequestForm.initList();
            }

            @Override
            public void removeUpdate(DocumentEvent e) {
                HttpRequestForm.initList();
            }

            @Override
            public void changedUpdate(DocumentEvent e) {
//                HttpRequestForm.initList();
            }
        });

        // 历史记录按钮事件
        httpRequestForm.getHistoryButton().addActionListener(e -> {
            // toggle history panel visibility
            int totalWidth = httpRequestForm.getHistorySplitPane().getWidth();
            int currentDividerLocation = httpRequestForm.getHistorySplitPane().getDividerLocation();

            if (totalWidth - currentDividerLocation < 10) {
                httpRequestForm.getHistoryPanel().setVisible(true);
                httpRequestForm.getHistorySplitPane().setDividerLocation((int) (totalWidth * 0.6));
            } else {
                httpRequestForm.getHistorySplitPane().setDividerLocation(totalWidth);
                httpRequestForm.getHistoryPanel().setVisible(false);
            }
        });

        // 历史记录关闭按钮事件
        httpRequestForm.getCloseHistoryButton().addActionListener(e -> {
            httpRequestForm.getHistorySplitPane().setDividerLocation(httpRequestForm.getHistorySplitPane().getWidth());
            httpRequestForm.getHistoryPanel().setVisible(false);
        });

        // 点击历史记录表格事件
        httpRequestForm.getHistoryTable().addMouseListener(new MouseAdapter() {
            @Override
            public void mousePressed(MouseEvent e) {
                int focusedRowIndex = httpRequestForm.getHistoryTable().rowAtPoint(e.getPoint());
                if (focusedRowIndex == -1) {
                    return;
                }
                Integer historyId = (Integer) httpRequestForm.getHistoryTable().getValueAt(focusedRowIndex, 0);
                HttpRequestForm.initMsg(historyId);
                super.mousePressed(e);
            }
        });

        httpRequestForm.getDeleteHistoryButton().addActionListener(e -> {
            try {
                int[] selectedRows = httpRequestForm.getHistoryTable().getSelectedRows();

                if (selectedRows.length == 0) {
                    MsgUtil.info(App.mainFrame, "msg.selectAtLeastOne");
                } else {
                    int isDelete = MsgUtil.confirm(App.mainFrame, "msg.confirmDelete");
                    if (isDelete == JOptionPane.YES_OPTION) {
                        DefaultTableModel tableModel = (DefaultTableModel) httpRequestForm.getHistoryTable().getModel();

                        for (int i = 0; i < selectedRows.length; i++) {
                            int selectedRow = selectedRows[i];
                            Integer id = (Integer) tableModel.getValueAt(selectedRow, 0);
                            httpRequestHistoryMapper.deleteByPrimaryKey(id);
                        }

                        TMsgHttp tMsgHttp = msgHttpMapper.selectByMsgName(selectedName);
                        if (tMsgHttp != null) {
                            HttpRequestForm.initHistoryListTable(tMsgHttp.getId());
                        }
                    }
                }
            } catch (Exception e1) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.deleteFailed", e1.getMessage());
                log.error(e1.toString());
            }
        });

        // 左侧列表增加右键菜单
        JPopupMenu noteListPopupMenu = new JPopupMenu();
        JMenuItem renameMenuItem = new JMenuItem(I18n.get("common.rename"));
        JMenuItem deleteMenuItem = new JMenuItem(I18n.get("common.delete"));
        noteListPopupMenu.add(renameMenuItem);
        noteListPopupMenu.add(deleteMenuItem);
        httpRequestForm.getNoteList().setComponentPopupMenu(noteListPopupMenu);

        renameMenuItem.addActionListener(e -> renameSelectedMsg(httpRequestForm));

        deleteMenuItem.addActionListener(e -> {
            deleteFiles(httpRequestForm);
        });
    }

    private static HttpMsgSender activeSender;
    private static void sendRequest(HttpRequestForm form,boolean separate){
        if(activeSender!=null)return;
        try{
            HttpRequestForm.applyTimeoutFromForm();
            var snapshot=HttpMsgMaker.capture();
            final long sourceEpoch=HttpRequestForm.currentDraftEpoch();
            final String sourceName=selectedName;
            TMsgHttp source=sourceName==null?null:msgHttpMapper.selectByMsgName(sourceName);
            final Integer sourceId=source==null?null:source.getId();
            var sender=new HttpMsgSender(snapshot.request(System.getenv()),
                    HttpMsgSender.clientForRequest(App.config.isHttpUseProxy(),false));
            activeSender=sender;
            String oldText=form.getSendButton().getText(),oldTip=form.getSendButton().getToolTipText();
            form.getSendButton().setText(I18n.get("httpRequest.cancel"));form.getSendButton().setToolTipText(I18n.get("httpRequest.cancel"));form.getSendToWindowButton().setEnabled(false);
            new SwingWorker<HttpSendResult,Void>(){
                protected HttpSendResult doInBackground(){return sender.send();}
                protected void done(){
                    try{
                        HttpSendResult result=get();
                        if(result.isCancelled()){return;}
                        if(result.getStatusCode()==0||result.getBody()==null){MsgUtil.errorWithDetail(App.mainFrame,"msg.sendFailed",result.getInfo());return;}
                        String title="HTTP "+result.getStatusCode()+" | "+result.getElapsedMs()+" ms | "+result.getReceivedBytes()+" bytes"+(result.isTruncated()?" ("+I18n.get("httpRequest.previewTruncated")+")":"");
                        boolean unchanged=sourceEpoch==HttpRequestForm.currentDraftEpoch()&&snapshot.equals(HttpMsgMaker.capture())&&java.util.Objects.equals(sourceName,selectedName);
                        boolean historySaved=HttpRequestForm.saveHistory(sourceId,snapshot,result,unchanged);
                        if(!historySaved)title+=" | "+I18n.get("httpRequest.unsavedHistory");
                        if(separate||!unchanged){
                            var view=HttpResultForm.getInstance();view.getResponseBodyTextArea().setText(result.getBody());view.getResponseBodyTextArea().setCaretPosition(0);view.getHeadersTextArea().setText(title+"\n"+result.getHeaders());view.getCookiesTextArea().setText(result.getCookies());HttpResultFrame.showResultWindow();
                        }else{
                            form.getResponseBodyTextArea().setText(result.getBody());form.getResponseBodyTextArea().setCaretPosition(0);form.getHeadersTextArea().setText(title+"\n"+result.getHeaders());form.getCookiesTextArea().setText(result.getCookies());
                            form.getTabbedPane2().setToolTipText(title);
                        }
                    }catch(Exception ex){MsgUtil.errorWithDetail(App.mainFrame,"msg.sendFailed",ex.getClass().getSimpleName());}
                    finally{activeSender=null;form.getSendButton().setText(oldText);form.getSendButton().setToolTipText(oldTip);form.getSendToWindowButton().setEnabled(true);}
                }
            }.execute();
        }catch(Exception ex){MsgUtil.errorWithDetail(App.mainFrame,"msg.sendFailed",ex.getClass().getSimpleName());}
    }

    private static void renameSelectedMsg(HttpRequestForm httpRequestForm) {
        int selectedIndex = httpRequestForm.getNoteList().getSelectedIndex();
        if (selectedIndex < 0) {
            return;
        }
        DefaultListModel<TMsgHttp> model = (DefaultListModel<TMsgHttp>) httpRequestForm.getNoteList().getModel();
        TMsgHttp item = model.getElementAt(selectedIndex);
        String beforeName = item.getMsgName();
        if (StringUtils.isBlank(beforeName)) {
            return;
        }
        suppressListEnterRename = true;
        String afterName = MsgUtil.inputName(MainWindow.getInstance().getMainPanel(), beforeName);
        if (StringUtils.isBlank(afterName) || afterName.equals(beforeName)) {
            return;
        }
        try {
            TMsgHttp tMsgHttp = new TMsgHttp();
            tMsgHttp.setId(item.getId());
            tMsgHttp.setMsgName(afterName);
            tMsgHttp.setModifiedTime(SqliteUtil.nowDateForSqlite());
            msgHttpMapper.updateByPrimaryKeySelective(tMsgHttp);
            selectedName = afterName;
            item.setMsgName(afterName);
            model.set(selectedIndex, item);
        } catch (Exception e) {
            MsgUtil.info(App.mainFrame, "msg.renameNoteFailed");
            HttpRequestForm.initList();
            log.error(e.toString());
        }
    }

    public static void showFindPanel() {
        HttpRequestForm httpRequestForm = HttpRequestForm.getInstance();
        if (httpRequestForm.getFindReplacePanel() == null
                || !(httpRequestForm.getResponseBodyTextArea() instanceof org.fife.ui.rsyntaxtextarea.RSyntaxTextArea textArea)) {
            return;
        }
        httpRequestForm.getTabbedPane2().setSelectedIndex(0);
        httpRequestForm.getFindReplacePanel().removeAll();
        httpRequestForm.getFindReplacePanel().setDoubleBuffered(true);
        FindReplaceBar findReplaceBar = new FindReplaceBar(textArea);
        httpRequestForm.getFindReplacePanel().add(findReplaceBar.getFindOptionPanel());
        httpRequestForm.getFindReplacePanel().setVisible(true);
        httpRequestForm.getFindReplacePanel().updateUI();
        findReplaceBar.getFindField().setText(textArea.getSelectedText());
        findReplaceBar.getFindField().grabFocus();
        findReplaceBar.getFindField().selectAll();
    }

    private static void deleteFiles(HttpRequestForm httpRequestForm) {
        try {
            int[] selectedIndices = httpRequestForm.getNoteList().getSelectedIndices();

            if (selectedIndices.length == 0) {
                MsgUtil.info(App.mainFrame, "msg.selectAtLeastOne");
            } else {
                int isDelete = MsgUtil.confirm(App.mainFrame, "msg.confirmDelete");
                if (isDelete == JOptionPane.YES_OPTION) {
                    DefaultListModel<TMsgHttp> listModel = (DefaultListModel<TMsgHttp>) httpRequestForm.getNoteList().getModel();

                    for (int selectedIndex : selectedIndices) {
                        Integer id = listModel.getElementAt(selectedIndex).getId();
                        msgHttpMapper.deleteByPrimaryKey(id);
                    }
                    selectedName = null;
                    HttpRequestForm.initList();
                }
            }
        } catch (Exception e1) {
            MsgUtil.errorWithDetail(App.mainFrame, "msg.deleteFailed", e1.getMessage());
            log.error(e1.toString());
        }
    }
}

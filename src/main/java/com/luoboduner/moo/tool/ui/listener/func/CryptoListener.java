package com.luoboduner.moo.tool.ui.listener.func;

import cn.hutool.core.codec.Base32;
import cn.hutool.core.codec.Base64;
import cn.hutool.core.io.FileUtil;
import cn.hutool.core.swing.clipboard.ClipboardUtil;
import cn.hutool.core.util.CharsetUtil;
import cn.hutool.core.util.IdUtil;
import cn.hutool.core.util.StrUtil;
import cn.hutool.crypto.SecureUtil;
import cn.hutool.crypto.SmUtil;
import cn.hutool.crypto.asymmetric.KeyType;
import cn.hutool.crypto.asymmetric.RSA;
import cn.hutool.crypto.asymmetric.SM2;
import cn.hutool.crypto.digest.DigestAlgorithm;
import cn.hutool.crypto.digest.DigestUtil;
import cn.hutool.crypto.digest.Digester;
import cn.hutool.crypto.symmetric.AES;
import cn.hutool.crypto.symmetric.DES;
import cn.hutool.crypto.symmetric.SM4;
import cn.hutool.crypto.symmetric.SymmetricAlgorithm;
import cn.hutool.log.Log;
import cn.hutool.log.LogFactory;
import com.formdev.flatlaf.util.SystemFileChooser;
import com.luoboduner.moo.tool.App;
import com.luoboduner.moo.tool.ui.FuncConsts;
import com.luoboduner.moo.tool.ui.form.func.CryptoForm;
import com.luoboduner.moo.tool.util.AlertUtil;
import com.luoboduner.moo.tool.util.AesGcmEnvelope;
import com.luoboduner.moo.tool.util.SecureRandomValues;
import com.luoboduner.moo.tool.util.PrivacyText;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import com.luoboduner.moo.tool.util.FuncHistoryUtil;
import com.luoboduner.moo.tool.util.MsgUtil;
import org.apache.commons.lang3.StringUtils;

import javax.swing.*;
import java.io.File;
import java.security.KeyPair;

/**
 * <pre>
 * CryptoListener
 * </pre>
 *
 * @author <a href="https://github.com/rememberber">RememBerBer</a>
 * @since 2019/10/24.
 */
public class CryptoListener {
    private static final Log logger = LogFactory.get();


    public static void addListeners() {
        CryptoForm cryptoForm = CryptoForm.getInstance();
        cryptoForm.getSymEncryptButton().addActionListener(e -> runSymmetric(cryptoForm, true));
        cryptoForm.getSymDecryptButton().addActionListener(e -> runSymmetric(cryptoForm, false));

        // 文本摘要加密
        cryptoForm.getDigestTextButton().addActionListener(e -> {
            try {
                String digestContent = cryptoForm.getDigestContentTextArea().getText();
                String digestType = (String) cryptoForm.getDigestTypeComboBox().getSelectedItem();
                String digestResult = "";
                assert digestType != null;
                switch (digestType) {
                    case "MD5":
                        digestResult = DigestUtil.md5Hex(digestContent);
                        break;
                    case "SHA-1":
                        digestResult = DigestUtil.sha1Hex(digestContent);
                        break;
                    case "SHA-256":
                        digestResult = DigestUtil.sha256Hex(digestContent);
                        break;
                    case "SHA-384":
                        digestResult = new Digester(DigestAlgorithm.SHA384).digestHex(digestContent, CharsetUtil.UTF_8);
                        break;
                    case "SHA-512":
                        digestResult = new Digester(DigestAlgorithm.SHA512).digestHex(digestContent, CharsetUtil.UTF_8);
                        break;
                    case "SM3":
                        digestResult = SmUtil.sm3(digestContent);
                        break;
                    default:
                        digestResult = "";
                }
                cryptoForm.getDigestResultTextArea().setText(digestResult);
                saveCryptoHistory("摘要", "DigestText", digestContent, digestResult, digestType + " 摘要");
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.encryptFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // 文件摘要加密
        cryptoForm.getDigestFileButton().addActionListener(e -> {
            try {
                String filePath = cryptoForm.getDigestFilePathTextField().getText();
                String digestType = (String) cryptoForm.getDigestTypeComboBox().getSelectedItem();
                String digestResult = "";
                assert digestType != null;
                switch (digestType) {
                    case "MD5":
                        digestResult = DigestUtil.md5Hex(FileUtil.file(filePath));
                        break;
                    case "SHA-1":
                        digestResult = DigestUtil.sha1Hex(FileUtil.file(filePath));
                        break;
                    case "SHA-256":
                        digestResult = DigestUtil.sha256Hex(FileUtil.file(filePath));
                        break;
                    case "SHA-384":
                        digestResult = new Digester(DigestAlgorithm.SHA384).digestHex(FileUtil.file(filePath));
                        break;
                    case "SHA-512":
                        digestResult = new Digester(DigestAlgorithm.SHA512).digestHex(FileUtil.file(filePath));
                        break;
                    case "SM3":
                        digestResult = SmUtil.sm3(FileUtil.file(filePath));
                        break;
                    default:
                        digestResult = "";
                }
                cryptoForm.getDigestResultTextArea().setText(digestResult);
                App.config.setDigestFilePath(filePath);
                App.config.save();
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.encryptFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // 文件摘要加密-文件浏览按钮
        cryptoForm.getExploreButton().addActionListener(e -> {
            File beforeFile = new File(App.config.getDigestFilePath());
            SystemFileChooser fileChooser;

            if (beforeFile.exists()) {
                fileChooser = new SystemFileChooser(beforeFile);
            } else {
                fileChooser = new SystemFileChooser();
            }

            int approve = fileChooser.showOpenDialog(cryptoForm.getCryptoPanel());
            if (approve == SystemFileChooser.APPROVE_OPTION) {
                cryptoForm.getDigestFilePathTextField().setText(fileChooser.getSelectedFile().getAbsolutePath());
            }
        });

        cryptoForm.getGenerateUuidButton().addActionListener(e -> {
            String randomUUID = IdUtil.randomUUID();
            cryptoForm.getUuidTextField().setText(randomUUID);
        });

        cryptoForm.getGenerateRandomNumButton().addActionListener(e -> {
            try {
                int digit = Integer.parseInt(cryptoForm.getRandomNumDigitTextField().getText().trim());
                String randomNumbers = SecureRandomValues.numbers(digit);
                cryptoForm.getRandomNumTextField().setText(randomNumbers);
                App.config.setRandomNumDigit(digit);
                App.config.save();
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.generateFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        cryptoForm.getGenerateRadomStringButton().addActionListener(e -> {
            try {
                int digit = Integer.parseInt(cryptoForm.getRandomStringDigitTextField().getText().trim());
                String randomString = SecureRandomValues.alphanumeric(digit);
                cryptoForm.getRandomStringTextField().setText(randomString);
                App.config.setRandomStringDigit(digit);
                App.config.save();
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.generateFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        cryptoForm.getToUpperCaseButton().addActionListener(e -> {
            cryptoForm.getRandomStringTextField().setText(cryptoForm.getRandomStringTextField().getText().toUpperCase());
        });

        cryptoForm.getToLowerCaseButton().addActionListener(e -> {
            cryptoForm.getRandomStringTextField().setText(cryptoForm.getRandomStringTextField().getText().toLowerCase());
        });

        cryptoForm.getGenerateRandomPasswordButton().addActionListener(e -> {
            try {
                int digit = Integer.parseInt(cryptoForm.getRandomPasswordDigitTextField().getText().trim());
                String randomPassword = SecureRandomValues.password(digit);
                cryptoForm.getRandomPasswordTextField().setText(randomPassword);
                App.config.setRandomPasswordDigit(digit);
                App.config.save();
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.generateFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        cryptoForm.getCopyUuidButton().addActionListener(e -> {
            try {
                ClipboardUtil.setStr(cryptoForm.getUuidTextField().getText());
                AlertUtil.buttonInfo(cryptoForm.getCopyUuidButton(), "复制", "已复制", 2000);
            } catch (Exception e1) {
                logger.warn("Crypto clipboard operation failed: {}", e1.getClass().getSimpleName());
            }
        });

        cryptoForm.getCopyRandomNumButton().addActionListener(e -> {
            try {
                ClipboardUtil.setStr(cryptoForm.getRandomNumTextField().getText());
                AlertUtil.buttonInfo(cryptoForm.getCopyRandomNumButton(), "复制", "已复制", 2000);
            } catch (Exception e1) {
                logger.warn("Crypto clipboard operation failed: {}", e1.getClass().getSimpleName());
            }
        });

        cryptoForm.getCopyRadomStringButton().addActionListener(e -> {
            try {
                ClipboardUtil.setStr(cryptoForm.getRandomStringTextField().getText());
                AlertUtil.buttonInfo(cryptoForm.getCopyRadomStringButton(), "复制", "已复制", 2000);
            } catch (Exception e1) {
                logger.warn("Crypto clipboard operation failed: {}", e1.getClass().getSimpleName());
            }
        });

        cryptoForm.getCopyRandomPasswordButton().addActionListener(e -> {
            try {
                ClipboardUtil.setStr(cryptoForm.getRandomPasswordTextField().getText());
                AlertUtil.buttonInfo(cryptoForm.getCopyRandomPasswordButton(), "复制", "已复制", 2000);
            } catch (Exception e1) {
                logger.warn("Crypto clipboard operation failed: {}", e1.getClass().getSimpleName());
            }
        });

        // 生成一对密钥
        cryptoForm.getAsymKeyGenerateButton().addActionListener(e -> {
            try {
                String asymType = (String) cryptoForm.getAsymComboBox().getSelectedItem();
                String privateKeyStr = "";
                String publicKeyStr = "";
                if ("RSA".equals(asymType)) {
                    KeyPair pair = SecureUtil.generateKeyPair("RSA");
                    privateKeyStr = Base64.encode(pair.getPrivate().getEncoded());
                    publicKeyStr = Base64.encode(pair.getPublic().getEncoded());
                } else if ("DSA".equals(asymType)) {
                    KeyPair pair = SecureUtil.generateKeyPair("DSA");
                    privateKeyStr = Base64.encode(pair.getPrivate().getEncoded());
                    publicKeyStr = Base64.encode(pair.getPublic().getEncoded());
                } else if ("SM2".equals(asymType)) {
                    SM2 sm2 = SmUtil.sm2();
                    privateKeyStr = sm2.getPrivateKeyBase64();
                    publicKeyStr = sm2.getPublicKeyBase64();
                }
                cryptoForm.getAsymPubKeyTextArea().setText(publicKeyStr);
                cryptoForm.getAsymPubKeyTextArea().setCaretPosition(0);
                cryptoForm.getAsymPrivateKeyTextArea().setText(privateKeyStr);
                cryptoForm.getAsymPrivateKeyTextArea().setCaretPosition(0);
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.generateFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // 使用公钥加密
        cryptoForm.getAsymEncryptWithPubKeyButton().addActionListener(e -> {
            try {
                String asymType = (String) cryptoForm.getAsymComboBox().getSelectedItem();
                String publicKeyStr = cryptoForm.getAsymPubKeyTextArea().getText();
                String toEncryptStr = cryptoForm.getAsymLeftTextArea().getText();
                String encryptStr = "";
                if ("RSA".equals(asymType)) {
                    RSA rsa = new RSA(null, publicKeyStr);
                    encryptStr = Base64.encode(rsa.encrypt(StrUtil.bytes(toEncryptStr, CharsetUtil.CHARSET_UTF_8), KeyType.PublicKey));
                } else if ("SM2".equals(asymType)) {
                    SM2 sm2 = SmUtil.sm2(null, publicKeyStr);
                    encryptStr = Base64.encode(sm2.encrypt(StrUtil.bytes(toEncryptStr, CharsetUtil.CHARSET_UTF_8), KeyType.PublicKey));
                }

                cryptoForm.getAsymRightTextArea().setText(encryptStr);
                cryptoForm.getAsymRightTextArea().setCaretPosition(0);
                saveCryptoHistory("非对称加密", "AsymEncryptPub", toEncryptStr, encryptStr, asymType + " 公钥加密");
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.encryptFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // 使用私钥解密
        cryptoForm.getAsymDecryptWithPrivateKeyButton().addActionListener(e -> {
            try {
                String asymType = (String) cryptoForm.getAsymComboBox().getSelectedItem();
                String privateKeyStr = cryptoForm.getAsymPrivateKeyTextArea().getText();
                String toDecryptStr = cryptoForm.getAsymRightTextArea().getText();
                String decryptStr = "";
                if ("RSA".equals(asymType)) {
                    RSA rsa = new RSA(privateKeyStr, null);
                    decryptStr = StrUtil.str(rsa.decrypt(Base64.decode(toDecryptStr), KeyType.PrivateKey), CharsetUtil.CHARSET_UTF_8);
                } else if ("SM2".equals(asymType)) {
                    SM2 sm2 = SmUtil.sm2(privateKeyStr, null);
                    decryptStr = StrUtil.str(sm2.decrypt(Base64.decode(toDecryptStr), KeyType.PrivateKey), CharsetUtil.CHARSET_UTF_8);
                }

                cryptoForm.getAsymLeftTextArea().setText(decryptStr);
                cryptoForm.getAsymLeftTextArea().setCaretPosition(0);
                saveCryptoHistory("非对称加密", "AsymDecryptPri", toDecryptStr, decryptStr, asymType + " 私钥解密");
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.decryptFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // 使用私钥加密
        cryptoForm.getAsymEncryptWithPrivateKeyButton().addActionListener(e -> {
            try {
                String asymType = (String) cryptoForm.getAsymComboBox().getSelectedItem();
                String privateKeyStr = cryptoForm.getAsymPrivateKeyTextArea().getText();
                String toEncryptStr = cryptoForm.getAsymLeftTextArea().getText();
                String encryptStr = "";
                if ("RSA".equals(asymType)) {
                    RSA rsa = new RSA(privateKeyStr, null);
                    encryptStr = Base64.encode(rsa.encrypt(StrUtil.bytes(toEncryptStr, CharsetUtil.CHARSET_UTF_8), KeyType.PrivateKey));
                } else if ("SM2".equals(asymType)) {
                    SM2 sm2 = SmUtil.sm2(privateKeyStr, null);
                    encryptStr = Base64.encode(sm2.encrypt(StrUtil.bytes(toEncryptStr, CharsetUtil.CHARSET_UTF_8), KeyType.PrivateKey));
                }

                cryptoForm.getAsymRightTextArea().setText(encryptStr);
                cryptoForm.getAsymRightTextArea().setCaretPosition(0);
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.encryptFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // 使用公钥解密
        cryptoForm.getAsymDecryptWithPubKeyButton().addActionListener(e -> {
            try {
                String asymType = (String) cryptoForm.getAsymComboBox().getSelectedItem();
                String publicKeyStr = cryptoForm.getAsymPubKeyTextArea().getText();
                String toDecryptStr = cryptoForm.getAsymRightTextArea().getText();
                String decryptStr = "";
                if ("RSA".equals(asymType)) {
                    RSA rsa = new RSA(null, publicKeyStr);
                    decryptStr = StrUtil.str(rsa.decrypt(Base64.decode(toDecryptStr), KeyType.PublicKey), CharsetUtil.CHARSET_UTF_8);
                } else if ("SM2".equals(asymType)) {
                    SM2 sm2 = SmUtil.sm2(null, publicKeyStr);
                    decryptStr = StrUtil.str(sm2.decrypt(Base64.decode(toDecryptStr), KeyType.PublicKey), CharsetUtil.CHARSET_UTF_8);
                }

                cryptoForm.getAsymLeftTextArea().setText(decryptStr);
                cryptoForm.getAsymLeftTextArea().setCaretPosition(0);
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.decryptFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // 使用私钥签名（SM2 国密）
        cryptoForm.getAsymSignButton().addActionListener(e -> {
            try {
                String asymType = (String) cryptoForm.getAsymComboBox().getSelectedItem();
                if (!"SM2".equals(asymType)) {
                    MsgUtil.info(App.mainFrame, "msg.signSm2Only");
                    return;
                }
                String privateKeyStr = cryptoForm.getAsymPrivateKeyTextArea().getText();
                String content = cryptoForm.getAsymLeftTextArea().getText();
                SM2 sm2 = SmUtil.sm2(privateKeyStr, null);
                String signStr = Base64.encode(sm2.sign(StrUtil.bytes(content, CharsetUtil.CHARSET_UTF_8)));
                cryptoForm.getAsymRightTextArea().setText(signStr);
                cryptoForm.getAsymRightTextArea().setCaretPosition(0);
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.signFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // 使用公钥验签（SM2 国密）
        cryptoForm.getAsymVerifyButton().addActionListener(e -> {
            try {
                String asymType = (String) cryptoForm.getAsymComboBox().getSelectedItem();
                if (!"SM2".equals(asymType)) {
                    MsgUtil.info(App.mainFrame, "msg.verifySm2Only");
                    return;
                }
                String publicKeyStr = cryptoForm.getAsymPubKeyTextArea().getText();
                String content = cryptoForm.getAsymLeftTextArea().getText();
                String signStr = cryptoForm.getAsymRightTextArea().getText();
                SM2 sm2 = SmUtil.sm2(null, publicKeyStr);
                boolean verified = sm2.verify(StrUtil.bytes(content, CharsetUtil.CHARSET_UTF_8), Base64.decode(signStr));
                if (verified) {
                    MsgUtil.success(App.mainFrame, "msg.verifySuccess");
                } else {
                    MsgUtil.error(App.mainFrame, "msg.verifyFailedResult");
                }
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.verifyFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // Base64加密
        cryptoForm.getBase64EncodeButton().addActionListener(e -> {
            try {
                String type = (String) cryptoForm.getBase64ComboBox().getSelectedItem();
                String text = cryptoForm.getBase64LeftTextArea().getText();
                String encode = "";
                if ("Base64".equals(type)) {
                    encode = Base64.encode(text);
                } else if ("Base32".equals(type)) {
                    encode = Base32.encode(text);
                }

                cryptoForm.getBase64RightTextArea().setText(encode);
                cryptoForm.getBase64RightTextArea().setCaretPosition(0);
                saveCryptoHistory("Base64", "Base64Encode", text, encode, type + " 编码");
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.encryptFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });

        // Base64解密
        cryptoForm.getBase64DecodeButton().addActionListener(e -> {
            try {
                String type = (String) cryptoForm.getBase64ComboBox().getSelectedItem();
                String text = cryptoForm.getBase64RightTextArea().getText();
                String decode = "";
                if ("Base64".equals(type)) {
                    decode = Base64.decodeStr(text);
                } else if ("Base32".equals(type)) {
                    decode = Base32.decodeStr(text);
                }

                cryptoForm.getBase64LeftTextArea().setText(decode);
                cryptoForm.getBase64LeftTextArea().setCaretPosition(0);
                saveCryptoHistory("Base64", "Base64Decode", text, decode, type + " 解码");
            } catch (Exception ex) {
                MsgUtil.errorWithDetail(App.mainFrame, "msg.decryptFailed", safeError(ex));
                logger.warn("Crypto operation failed: {}", ex.getClass().getSimpleName());
            }
        });
    }

    private static String safeError(Exception ex) {
        return ex.getClass().getSimpleName() + ": " + PrivacyText.text("Check the input, format and algorithm.",
                "请检查输入、格式及所选算法。", "入力、形式、アルゴリズムを確認してください。");
    }

    private static void runSymmetric(CryptoForm form, boolean encrypt) {
        String mode = (String) form.getSymTypeComboBox().getSelectedItem();
        String content = encrypt ? form.getSymTextAreaLeft().getText() : form.getSymTextAreaRight().getText();
        char[] passphrase = form.getSymKeyTextField().getText().toCharArray();
        if (content.length() > 8 * 1024 * 1024 || passphrase.length > 4096) {
            Arrays.fill(passphrase, '\0');
            MsgUtil.errorWithDetail(App.mainFrame, encrypt ? "msg.encryptFailed" : "msg.decryptFailed",
                    PrivacyText.text("Input or key exceeds the size limit.", "输入或密钥超过大小限制。", "入力または鍵がサイズ制限を超えています。"));
            return;
        }
        if (passphrase.length == 0) {
            Arrays.fill(passphrase, '\0');
            MsgUtil.errorWithDetail(App.mainFrame, encrypt ? "msg.encryptFailed" : "msg.decryptFailed",
                    PrivacyText.text("Enter a passphrase or key.", "请输入口令或密钥。", "パスフレーズまたは鍵を入力してください。"));
            return;
        }
        form.getSymDecryptButton().setEnabled(false);
        form.getSymEncryptButton().setEnabled(false);
        form.getSymTypeComboBox().setEnabled(false);
        form.getSymKeyTextField().setEditable(false);
        form.getSymTextAreaLeft().setEditable(false);
        form.getSymTextAreaRight().setEditable(false);
        new SwingWorker<String, Void>() {
            @Override protected String doInBackground() throws Exception {
                try {
                    if (AesGcmEnvelope.MODE.equals(mode))
                        return encrypt ? AesGcmEnvelope.encrypt(content, passphrase) : AesGcmEnvelope.decrypt(content, passphrase);
                    // Compatibility modes retain the original Hutool key behavior;
                    // they are explicitly labelled legacy and are not authenticated.
                    String legacy = mode == null ? "" : mode.split(" ", 2)[0];
                    byte[] key = new String(passphrase).getBytes(StandardCharsets.UTF_8);
                    try {
                        return switch (legacy) {
                            case "AES" -> {
                                byte[] generated = SecureUtil.generateKey(SymmetricAlgorithm.AES.getValue(), key).getEncoded();
                                try { AES aes = SecureUtil.aes(generated); yield encrypt ? aes.encryptHex(content) : aes.decryptStr(content); }
                                finally { Arrays.fill(generated, (byte) 0); }
                            }
                            case "DES" -> {
                                byte[] generated = SecureUtil.generateKey(SymmetricAlgorithm.DES.getValue(), key).getEncoded();
                                try { DES des = SecureUtil.des(generated); yield encrypt ? des.encryptHex(content) : des.decryptStr(content); }
                                finally { Arrays.fill(generated, (byte) 0); }
                            }
                            case "SM4" -> {
                                byte[] generated = SecureUtil.generateKey("SM4", key).getEncoded();
                                try { SM4 sm4 = SmUtil.sm4(generated); yield encrypt ? sm4.encryptHex(content) : sm4.decryptStr(content); }
                                finally { Arrays.fill(generated, (byte) 0); }
                            }
                            default -> throw new IllegalArgumentException("Unsupported algorithm");
                        };
                    } finally { Arrays.fill(key, (byte) 0); }
                } finally { Arrays.fill(passphrase, '\0'); }
            }
            @Override protected void done() {
                try {
                    String result = get();
                    JTextArea destination = encrypt ? form.getSymTextAreaRight() : form.getSymTextAreaLeft();
                    destination.setText(result);
                    destination.setCaretPosition(0);
                    saveCryptoHistory("对称加密", encrypt ? "SymEncrypt" : "SymDecrypt", content, result, mode + (encrypt ? " 加密" : " 解密"));
                } catch (Exception failure) {
                    MsgUtil.errorWithDetail(App.mainFrame, encrypt ? "msg.encryptFailed" : "msg.decryptFailed",
                            PrivacyText.text("Check the passphrase, algorithm or envelope. No partial plaintext is returned.",
                                    "请检查口令、算法或密文信封；验证失败时不会输出部分明文。", "パスフレーズ、アルゴリズム、形式を確認してください。検証失敗時は平文を出力しません。"));
                } finally {
                    form.getSymDecryptButton().setEnabled(true);
                    form.getSymEncryptButton().setEnabled(true);
                    form.getSymTypeComboBox().setEnabled(true);
                    form.getSymKeyTextField().setEditable(true);
                    form.getSymTextAreaLeft().setEditable(true);
                    form.getSymTextAreaRight().setEditable(true);
                }
            }
        }.execute();
    }

    private static void saveCryptoHistory(String tab, String operation, String input, String output, String summary) {
        if (operation.startsWith("Random") || StringUtils.isAllBlank(input, output)) {
            return;
        }
        FuncHistoryUtil.save(FuncConsts.CRYPTO, summary, input, output, tab + "|" + operation);
        if (CryptoForm.getHistoryPanel() != null) {
            CryptoForm.getHistoryPanel().refreshListIfVisible();
        }
    }
}

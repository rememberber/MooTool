package com.rememberber.mootool.nextfx.features.crypto;

import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.domain.crypto.CryptoEngine;
import com.rememberber.mootool.nextfx.domain.crypto.CryptoEngine.*;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.ToolActionEvent;
import javafx.application.Platform;
import javafx.geometry.Insets;
import javafx.scene.control.*;
import javafx.scene.input.Clipboard;
import javafx.scene.input.ClipboardContent;
import javafx.scene.layout.*;
import javafx.stage.FileChooser;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.*;

public final class CryptoView extends BorderPane {
 private final Translator t;private final AppExecutors executors;
 private final AtomicLong revision=new AtomicLong();private Future<?> job;
 private final Label status=new Label();private final TabPane tabs=new TabPane();
 private final ComboBox<Symmetric> sym=choice(Symmetric.values(),Symmetric.GCM);
 private final PasswordField symKey=new PasswordField();
 private final TextArea symIn=area("crypto-sym-input",true),symOut=area("crypto-sym-output",false);
 private final ComboBox<Asymmetric> asym=choice(Asymmetric.values(),Asymmetric.RSA_OAEP);
 private final TextField pubKey=new TextField(),signature=new TextField();
 private final PasswordField privKey=new PasswordField();
 private final TextArea asymIn=area("crypto-asym-input",true),asymOut=area("crypto-asym-output",false);
 private final ComboBox<Digest> digestAlg=choice(Digest.values(),Digest.SHA256);
 private final TextArea digestIn=area("crypto-digest-input",true),digestOut=area("crypto-digest-output",false);
 private final ComboBox<Base> base=choice(Base.values(),Base.BASE64);
 private final TextArea baseIn=area("crypto-base-input",true),baseOut=area("crypto-base-output",false);
 private final ComboBox<RandomKind> kind=choice(RandomKind.values(),RandomKind.PASSWORD);
 private final TextField length=new TextField("24");
 private final TextArea randomOut=area("crypto-random-output",false);
 public CryptoView(Translator t,AppExecutors executors){this(t,executors,24);}
 public CryptoView(Translator t,AppExecutors executors,int initialRandomLength){
  length.setId("crypto-random-length");length.setText(Integer.toString(initialRandomLength));
  this.t=t;this.executors=executors;getStyleClass().add("precision-crypto");
  Label title=new Label(t.t("app.nav.crypto"));title.getStyleClass().add("mt-section-title");
  Label intro=new Label(t.t("crypto.fx.privacy"));intro.setWrapText(true);
  Button cancel=button("cancel",()->invalidate(true));Button detach=new Button(t.t("toolWindow.detach"));detach.setOnAction(e->fireEvent(new ToolActionEvent(ToolActionEvent.DETACH)));
  VBox heading=new VBox(8,title,intro,new FlowPane(8,8,cancel,detach));heading.setPadding(new Insets(12));setTop(heading);
  tabs.getTabs().setAll(tab("sym",symmetric()),tab("asym",asymmetric()),tab("digest",digest()),tab("base",base()),tab("random",random()));
  tabs.setTabClosingPolicy(TabPane.TabClosingPolicy.UNAVAILABLE);tabs.getSelectionModel().selectedItemProperty().addListener((o,a,b)->invalidate(false));setCenter(tabs);setBottom(status);BorderPane.setMargin(status,new Insets(8,12,12,12));status.setWrapText(true);
 }
 private static <T> ComboBox<T> choice(T[] values,T initial){var box=new ComboBox<T>();box.getItems().setAll(values);box.setValue(initial);return box;}
 private static TextArea area(String id,boolean edit){TextArea a=new TextArea();a.setId(id);a.setEditable(edit);a.setWrapText(true);a.setPrefRowCount(6);a.getStyleClass().add("mt-code-area");if(edit)limit(a,CryptoEngine.MAX_ENCODED);return a;}
 private static void limit(TextInputControl field,int max){field.setTextFormatter(new TextFormatter<String>(c->c.getControlNewText().length()<=max?c:null));}
 private Tab tab(String key,Pane content){return new Tab(t.t("crypto.fx."+key),content);}
 private Button button(String key,Runnable action){Button b=new Button(t.t("crypto.fx."+key));b.setOnAction(e->action.run());return b;}
 private void copy(String value){if(value==null||value.isEmpty())return;ClipboardContent c=new ClipboardContent();c.putString(value);Clipboard.getSystemClipboard().setContent(c);}
 private VBox panel(javafx.scene.Node... children){VBox box=new VBox(10,children);box.setPadding(new Insets(12));return box;}
 private SplitPane editors(TextArea input,TextArea output){VBox l=new VBox(6,new Label(t.t("crypto.fx.input")),input);VBox r=new VBox(6,new Label(t.t("crypto.fx.output")),output);VBox.setVgrow(input,Priority.ALWAYS);VBox.setVgrow(output,Priority.ALWAYS);l.setMinWidth(80);r.setMinWidth(80);l.setPadding(new Insets(8));r.setPadding(new Insets(8));SplitPane split=new SplitPane(l,r);split.setDividerPositions(.5);VBox.setVgrow(split,Priority.ALWAYS);return split;}
 private void watch(TextInputControl input,TextArea output){input.textProperty().addListener((o,a,b)->{invalidate(false);output.clear();});}
 private void watch(ComboBox<?> input,TextArea output){input.valueProperty().addListener((o,a,b)->{invalidate(false);output.clear();});}
 private void invalidate(boolean message){revision.incrementAndGet();if(job!=null)job.cancel(true);status.setText(message?t.t("crypto.fx.cancelled"):"");}
 private <T> void run(Supplier<T> task,Consumer<T> publish){
  invalidate(false);long id=revision.get();status.setText(t.t("crypto.fx.busy"));
  job=executors.cpu().submit(()->{try{T value=task.get();Platform.runLater(()->{if(revision.get()==id){publish.accept(value);status.setText(t.t("crypto.fx.done"));}});}
  catch(RuntimeException e){Platform.runLater(()->{if(revision.get()==id){status.setText(t.t("crypto.fx.failed"));}});}});
 }
 private VBox symmetric(){
  sym.setId("crypto-sym-mode");symKey.setId("crypto-sym-key");symKey.setPromptText(t.t("crypto.fx.key"));limit(symKey,1024);
  Label hint=new Label();hint.setWrapText(true);
  Runnable hintUpdate=()->hint.setText(t.t(sym.getValue()==Symmetric.GCM?"crypto.fx.gcmHint":"crypto.fx.legacyHint"));
  sym.setConverter(new javafx.util.StringConverter<Symmetric>(){public String toString(Symmetric v){return v==null?"":switch(v){case GCM->"AES-256-GCM";case AES_ECB->"AES-ECB (legacy)";case AES_CLASSIC->"AES-ECB (Classic padded key)";case DES_ECB->"DES-ECB (legacy)";case SM4_ECB->"SM4-ECB (legacy)";};}public Symmetric fromString(String s){return null;}});
  Button encrypt=button("encrypt",()->{var mode=sym.getValue();String in=symIn.getText(),k=symKey.getText();symOut.clear();run(()->CryptoEngine.encrypt(mode,in,k),symOut::setText);});encrypt.setId("crypto-encrypt");encrypt.getStyleClass().add("primary");
  Button decrypt=button("decrypt",()->{var mode=sym.getValue();String in=symIn.getText(),k=symKey.getText();symOut.clear();run(()->CryptoEngine.decrypt(mode,in,k),symOut::setText);});decrypt.setId("crypto-decrypt");
  watch(sym,symOut);watch(symKey,symOut);watch(symIn,symOut);sym.valueProperty().addListener((o,a,b)->hintUpdate.run());hintUpdate.run();
  return panel(new FlowPane(8,8,sym,symKey),hint,new FlowPane(8,8,encrypt,decrypt,button("copy",()->copy(symOut.getText())),button("useOutput",()->{String value=symOut.getText();symIn.setText(value);}),button("clear",()->{symKey.clear();symIn.clear();symOut.clear();})),editors(symIn,symOut));
 }
 private VBox asymmetric(){
  asym.setConverter(new javafx.util.StringConverter<Asymmetric>(){public String toString(Asymmetric v){return v==null?"":switch(v){case RSA_OAEP->"RSA-2048 OAEP/SHA-256";case RSA_PKCS1->"RSA PKCS#1 v1.5 (legacy)";case SM2->"SM2 C1C3C2 / DER";};}public Asymmetric fromString(String s){return null;}});
  pubKey.setPromptText(t.t("crypto.fx.publicKey"));privKey.setPromptText(t.t("crypto.fx.privateKey"));signature.setPromptText(t.t("crypto.fx.signature"));pubKey.setId("crypto-public");privKey.setId("crypto-private");signature.setId("crypto-signature");for(var f:List.of(pubKey,privKey,signature)){limit(f,CryptoEngine.MAX_KEY_CHARS);f.setPrefColumnCount(20);}
  Label hint=new Label(t.t("crypto.fx.asymHint"));hint.setWrapText(true);
  Button generate=button("generate",()->{var mode=asym.getValue();run(()->CryptoEngine.generate(mode),pair->{pubKey.setText(pair.publicKey());privKey.setText(pair.privateKey());});});generate.setId("crypto-generate-keys");
  Button derive=button("derive",()->{var mode=asym.getValue();String key=privKey.getText();run(()->CryptoEngine.derivePublic(mode,key),pubKey::setText);});
  Button enc=button("encrypt",()->{var mode=asym.getValue();String in=asymIn.getText(),k=pubKey.getText();asymOut.clear();run(()->CryptoEngine.publicEncrypt(mode,in,k),asymOut::setText);});
  Button dec=button("decrypt",()->{var mode=asym.getValue();String in=asymIn.getText(),k=privKey.getText();asymOut.clear();run(()->CryptoEngine.privateDecrypt(mode,in,k),asymOut::setText);});
  Button sign=button("sign",()->{var mode=asym.getValue();String in=asymIn.getText(),k=privKey.getText();asymOut.clear();run(()->CryptoEngine.sign(mode,in,k),asymOut::setText);});
  Button verify=button("verify",()->{var mode=asym.getValue();String in=asymIn.getText(),k=pubKey.getText(),sig=signature.getText();asymOut.clear();run(()->CryptoEngine.verify(mode,in,sig,k),valid->asymOut.setText(t.t(valid?"crypto.fx.valid":"crypto.fx.invalid")));});
  Button pe=button("privateEncrypt",()->{String in=asymIn.getText(),k=privKey.getText();asymOut.clear();run(()->CryptoEngine.privateEncryptLegacy(in,k),asymOut::setText);});
  Button pd=button("publicDecrypt",()->{String in=asymIn.getText(),k=pubKey.getText();asymOut.clear();run(()->CryptoEngine.publicDecryptLegacy(in,k),asymOut::setText);});
  pe.disableProperty().bind(asym.valueProperty().isNotEqualTo(Asymmetric.RSA_PKCS1));pd.disableProperty().bind(pe.disableProperty());
  watch(asym,asymOut);for(var field:List.of(pubKey,privKey,signature,asymIn))watch(field,asymOut);
  asym.valueProperty().addListener((o,a,b)->{pubKey.clear();privKey.clear();signature.clear();});
  HBox pubs=new HBox(8,new Label(t.t("crypto.fx.publicKey")),pubKey,button("copy",()->copy(pubKey.getText())));HBox.setHgrow(pubKey,Priority.ALWAYS);
  HBox privs=new HBox(8,new Label(t.t("crypto.fx.privateKey")),privKey,button("copyPrivate",()->copy(privKey.getText())));HBox.setHgrow(privKey,Priority.ALWAYS);
  HBox sigs=new HBox(8,new Label(t.t("crypto.fx.signature")),signature,button("useOutput",()->{String value=asymOut.getText();signature.setText(value);}));HBox.setHgrow(signature,Priority.ALWAYS);
  return panel(new FlowPane(8,8,asym,generate,derive),hint,pubs,privs,sigs,new FlowPane(8,6,enc,dec,sign,verify,pe,pd,button("copy",()->copy(asymOut.getText())),button("useOutput",()->{String value=asymOut.getText();asymIn.setText(value);}),button("clear",()->{pubKey.clear();privKey.clear();signature.clear();asymIn.clear();asymOut.clear();})),editors(asymIn,asymOut));
 }
 private VBox digest(){
  watch(digestAlg,digestOut);watch(digestIn,digestOut);
  Button hash=button("digest",()->{var alg=digestAlg.getValue();String in=digestIn.getText();digestOut.clear();run(()->CryptoEngine.digest(alg,in),digestOut::setText);});
  Button file=button("digestFile",()->{FileChooser chooser=new FileChooser();chooser.setTitle(t.t("crypto.fx.digestFile"));var selected=chooser.showOpenDialog(getScene()==null?null:getScene().getWindow());if(selected==null)return;var alg=digestAlg.getValue();Path path=selected.toPath();digestOut.clear();run(()->CryptoEngine.digestFile(alg,path,()->Thread.currentThread().isInterrupted()),digestOut::setText);});
  Label hint=new Label(t.t("crypto.fx.digestHint"));hint.setWrapText(true);
  return panel(new FlowPane(8,8,digestAlg,hash,file,button("copy",()->copy(digestOut.getText())),button("clear",()->{digestIn.clear();digestOut.clear();})),hint,editors(digestIn,digestOut));
 }
 private VBox base(){
  watch(base,baseOut);watch(baseIn,baseOut);
  Button enc=button("encode",()->{var mode=base.getValue();String in=baseIn.getText();baseOut.clear();run(()->CryptoEngine.baseEncode(mode,in),baseOut::setText);});
  Button dec=button("decode",()->{var mode=base.getValue();String in=baseIn.getText();baseOut.clear();run(()->CryptoEngine.baseDecode(mode,in),baseOut::setText);});
  return panel(new FlowPane(8,8,base,enc,dec,button("copy",()->copy(baseOut.getText())),button("useOutput",()->{String value=baseOut.getText();baseIn.setText(value);}),button("clear",()->{baseIn.clear();baseOut.clear();})),editors(baseIn,baseOut));
 }
 private VBox random(){
  limit(length,4);length.setPrefColumnCount(5);watch(kind,randomOut);watch(length,randomOut);randomOut.setPrefRowCount(8);VBox.setVgrow(randomOut,Priority.ALWAYS);
  kind.setConverter(new javafx.util.StringConverter<RandomKind>(){public String toString(RandomKind v){return v==null?"":t.t("crypto.fx.random."+v.name());}public RandomKind fromString(String v){return null;}});
  Button generate=button("generate",()->{var mode=kind.getValue();try{int n=mode==RandomKind.UUID?0:Integer.parseInt(length.getText());randomOut.clear();run(()->CryptoEngine.random(mode,n),randomOut::setText);}catch(NumberFormatException e){status.setText(t.t("crypto.fx.failed"));}});generate.setId("crypto-random-generate");generate.getStyleClass().add("primary");
  Label hint=new Label(t.t("crypto.fx.randomHint"));hint.setWrapText(true);
  return panel(hint,new FlowPane(8,8,kind,length,generate,button("copy",()->copy(randomOut.getText())),button("clear",()->{invalidate(false);randomOut.clear();})),randomOut);
 }
 public void close(){invalidate(false);symKey.clear();privKey.clear();symIn.clear();symOut.clear();asymIn.clear();asymOut.clear();pubKey.clear();signature.clear();digestIn.clear();digestOut.clear();baseIn.clear();baseOut.clear();randomOut.clear();}
}

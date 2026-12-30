package com.rememberber.mootool.nextfx.features.crypto;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class CryptoViewTest {
 @TempDir Path profile;
 @Test void nativeGcmUsesInputSnapshotAndNeverPersistsSecrets()throws Exception{
  var service=new AtomicReference<AppServices>();var view=new AtomicReference<CryptoView>();String secret="test-only-crypto-passphrase-20261230",plain="private-test-plaintext-20261230";
  try{
   FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var s=new AppServices(id,AppPaths.isolated(id,profile));service.set(s);var v=(CryptoView)s.session(ToolId.CRYPTO).view();view.set(v);new Scene(v,860,620);v.applyCss();v.layout();((PasswordField)v.lookup("#crypto-sym-key")).setText(secret);((TextArea)v.lookup("#crypto-sym-input")).setText(plain);((Button)v.lookup("#crypto-encrypt")).fire();});
   AtomicBoolean ready=new AtomicBoolean();for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(!((TextArea)view.get().lookup("#crypto-sym-output")).getText().isEmpty()));if(!ready.get())Thread.sleep(20);}assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=view.get();var input=(TextArea)v.lookup("#crypto-sym-input");var output=(TextArea)v.lookup("#crypto-sym-output");assertThat(input.getText()).isEqualTo(plain);String encrypted=output.getText();assertThat(encrypted).doesNotContain(plain);input.setText(encrypted);((Button)v.lookup("#crypto-decrypt")).fire();});
   ready.set(false);for(int i=0;i<100&&!ready.get();i++){FxSupport.run(()->ready.set(((TextArea)view.get().lookup("#crypto-sym-output")).getText().equals(plain)));if(!ready.get())Thread.sleep(20);}assertThat(ready.get()).isTrue();
   FxSupport.run(()->{var v=view.get();((Button)v.lookup("#crypto-decrypt")).fire();((TextArea)v.lookup("#crypto-sym-input")).setText("changed");});Thread.sleep(250);FxSupport.run(()->assertThat(((TextArea)view.get().lookup("#crypto-sym-output")).getText()).isEmpty());
  }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
  try(var files=Files.walk(profile)){for(Path f:files.filter(Files::isRegularFile).toList()){if(Files.size(f)>16_000_000)continue;String contents=new String(Files.readAllBytes(f),java.nio.charset.StandardCharsets.ISO_8859_1);assertThat(contents).doesNotContain(secret,plain);}}
 }
}

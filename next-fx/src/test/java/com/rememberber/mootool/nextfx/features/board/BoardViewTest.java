package com.rememberber.mootool.nextfx.features.board;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.domain.board.DisplayWake;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import javafx.scene.control.*;
import javafx.scene.text.Text;
import javafx.stage.Stage;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import java.util.concurrent.atomic.*;
import static org.assertj.core.api.Assertions.*;
@Tag("ui") class BoardViewTest {
 @TempDir Path profile;
 @Test void localPreviewAndRealStageExitReleaseSyntheticWakeLease()throws Exception{
  var service=new AtomicReference<AppServices>();var board=new AtomicReference<BoardView>();var stage=new AtomicReference<Stage>();
  var opened=new AtomicInteger();var finished=new AtomicInteger();
  try{
   FxSupport.run(()->{
    var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var svc=new AppServices(id,AppPaths.isolated(id,profile));service.set(svc);
    assertThat(svc.session(ToolId.MESSAGE_BOARD).view()).isInstanceOf(BoardView.class);
    var v=new BoardView(svc.translator(),svc.executors(),svc.database(),new DisplayWake(()->{opened.incrementAndGet();return finished::incrementAndGet;}));board.set(v);
    new Scene(v,560,620);v.applyCss();v.layout();((Button)v.lookup("#board-preset-MEETING")).fire();
    var editor=(TextArea)v.lookup("#board-message");editor.setText("会议中\n请稍候 🌱");v.layout();
    var preview=(Text)v.lookup("#board-display-text");assertThat(preview.getText()).isEqualTo(editor.getText());assertThat(preview.getFont().getSize()).isGreaterThan(8);
    stage.set(v.present(false));assertThat(stage.get().isShowing()).isTrue();assertThat(((Text)stage.get().getScene().lookup("#board-display-text")).getText()).isEqualTo(editor.getText());
    stage.get().getScene().getRoot().applyCss();stage.get().getScene().getRoot().layout();
    var raster=(javafx.scene.image.ImageView)stage.get().getScene().lookup("#board-rendered-raster");assertThat(raster.getImage()).isNotNull();
    var image=raster.getImage();assertThat(image.getWidth()).isPositive();int visible=0;for(int y=0;y<(int)image.getHeight();y+=4)for(int x=0;x<(int)image.getWidth();x+=4)if((image.getPixelReader().getArgb(x,y)>>>24)!=0)visible++;assertThat(visible).isPositive();
   });
   for(int i=0;i<150&&opened.get()==0;i++)Thread.sleep(20);assertThat(opened.get()).isEqualTo(1);
   FxSupport.run(()->((Button)stage.get().getScene().lookup("#board-exit")).fire());
   for(int i=0;i<150&&finished.get()==0;i++)Thread.sleep(20);assertThat(finished.get()).isEqualTo(1);
   FxSupport.run(()->{assertThat(stage.get().isShowing()).isFalse();board.get().close();});
  }finally{if(service.get()!=null)FxSupport.run(()->{if(stage.get()!=null)stage.get().close();if(board.get()!=null)board.get().close();service.get().close();});}
 }
 @Test void registeredBoardRestoresLocalDocumentAndStyle()throws Exception{
  FxSupport.run(()->{var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(id,profile.resolve("restore"));
   var first=new AppServices(id,paths);try{var v=(BoardView)first.session(ToolId.MESSAGE_BOARD).view();new Scene(v,700,620);v.applyCss();v.layout();
    ((TextArea)v.lookup("#board-message")).setText("Synthetic board");((ComboBox<?>)v.lookup("#board-theme")).getSelectionModel().select(2);((Slider)v.lookup("#board-scale")).setValue(80);
   }finally{first.close();}
   var second=new AppServices(id,paths);try{var v=(BoardView)second.session(ToolId.MESSAGE_BOARD).view();new Scene(v,700,620);v.applyCss();v.layout();
    assertThat(((TextArea)v.lookup("#board-message")).getText()).isEqualTo("Synthetic board");assertThat(((ComboBox<?>)v.lookup("#board-theme")).getSelectionModel().getSelectedIndex()).isEqualTo(2);assertThat(((Slider)v.lookup("#board-scale")).getValue()).isEqualTo(80);
   }finally{second.close();}
  });
 }
}

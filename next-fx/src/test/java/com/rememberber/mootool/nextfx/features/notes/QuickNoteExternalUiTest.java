package com.rememberber.mootool.nextfx.features.notes;

import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.support.FxSupport;
import javafx.scene.Scene;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.concurrent.atomic.*;
import java.util.function.BooleanSupplier;
import static org.assertj.core.api.Assertions.*;

@Tag("ui") class QuickNoteExternalUiTest {
    @TempDir Path profile;
    @Test void reloadsCachedCleanNotesAndRetainsDirtyDraftOnDiskChangeOrRemoval() throws Exception {
        var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);
        var paths=AppPaths.isolated(identity,profile);
        var vault=JsonVaultStore.markdown(paths.quickNoteVaultRoot());
        String first=vault.createFile("","first"),second=vault.createFile("","second");
        vault.save(first,"original");vault.save(second,"other");
        var service=new AtomicReference<AppServices>();var view=new AtomicReference<QuickNoteView>();
        try {
            FxSupport.run(()->{var s=new AppServices(identity,paths);service.set(s);var v=(QuickNoteView)s.session(ToolId.QUICK_NOTE).view();view.set(v);new Scene(v,1100,650);v.openDocument(first);});
            waitFx(()->view.get().activePath().equals(first)&&view.get().editor().text().equals("original"));
            FxSupport.run(()->view.get().openDocument(second));
            waitFx(()->view.get().activePath().equals(second));
            vault.save(first,"changed while inactive");
            FxSupport.run(()->view.get().openDocument(first));
            waitFx(()->view.get().editor().text().equals("changed while inactive"));
            vault.save(first,"new disk content");
            waitFx(()->view.get().editor().text().equals("new disk content"));
            FxSupport.run(()->view.get().editor().setText("unsaved local note","fixture"));
            vault.save(first,"external competing version");
            FxSupport.run(()->view.get().saveActive());
            Thread.sleep(2300);
            FxSupport.run(()->assertThat(view.get().editor().text()).isEqualTo("unsaved local note"));
            assertThat(vault.read(first)).isEqualTo("external competing version");
            Files.delete(paths.quickNoteVaultRoot().resolve(first));
            Thread.sleep(2300);
            FxSupport.run(()->{assertThat(view.get().editor().text()).isEqualTo("unsaved local note");view.get().saveActive();});
            assertThat(paths.quickNoteVaultRoot().resolve(first)).doesNotExist();
            FxSupport.run(()->{service.get().close();service.set(null);var fresh=new AppServices(identity,paths);service.set(fresh);var v=(QuickNoteView)fresh.session(ToolId.QUICK_NOTE).view();view.set(v);new Scene(v,1100,650);});
            waitFx(()->view.get().activePath().equals(first)&&view.get().editor().text().equals("unsaved local note"));
            FxSupport.run(()->view.get().saveActive());Thread.sleep(200);
            assertThat(paths.quickNoteVaultRoot().resolve(first)).doesNotExist();

        } finally {if(service.get()!=null)FxSupport.run(()->service.get().close());}
    }
    @Test void moveFolderRetainsActiveNoteAndRejectsDirtySource()throws Exception{
        var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,profile);
        var vault=JsonVaultStore.markdown(paths.quickNoteVaultRoot());vault.createFolder("","from");vault.createFolder("","destination");String path=vault.createFile("from","memo");vault.save(path,"memo");
        var folder=vault.list().stream().filter(n->n.relativePath().equals("from")).findFirst().orElseThrow();
        var service=new AtomicReference<AppServices>();var view=new AtomicReference<QuickNoteView>();
        try{
            FxSupport.run(()->{var s=new AppServices(identity,paths);service.set(s);var v=(QuickNoteView)s.session(ToolId.QUICK_NOTE).view();view.set(v);new Scene(v,1100,650);v.openDocument(path);});
            waitFx(()->view.get().activePath().equals(path));
            FxSupport.run(()->{var v=view.get();v.editor().setText("unsaved","fixture");assertThat(v.moveEntry(folder,"destination")).isFalse();v.editor().setText("memo","fixture");assertThat(v.moveEntry(folder,"destination")).isTrue();});
            String target="destination/from/memo.md";waitFx(()->view.get().activePath().equals(target)&&view.get().editor().text().equals("memo"));
            assertThat(vault.root().resolve(path)).doesNotExist();assertThat(vault.read(target)).isEqualTo("memo");
            FxSupport.run(()->{service.get().close();service.set(null);var fresh=new AppServices(identity,paths);service.set(fresh);var v=(QuickNoteView)fresh.session(ToolId.QUICK_NOTE).view();view.set(v);new Scene(v,1100,650);});
            waitFx(()->view.get().activePath().equals(target)&&view.get().editor().text().equals("memo"));
        }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
    }
    @Test void importedFrontmatterIsHiddenPreservedAndMetadataConflictBlocksSave()throws Exception{
        var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,profile);var vault=JsonVaultStore.markdown(paths.quickNoteVaultRoot());
        String path=vault.createFile("","legacy");String header="---\ntitle: Legacy\nfont_name: Menlo\nfont_size: \"18\"\nline_wrap: \"0\"\nunknown: original\n---\n";vault.save(path,header+"body");
        var service=new AtomicReference<AppServices>();var view=new AtomicReference<QuickNoteView>();
        try{
            FxSupport.run(()->{var s=new AppServices(identity,paths);service.set(s);var v=(QuickNoteView)s.session(ToolId.QUICK_NOTE).view();view.set(v);new Scene(v,1100,650);v.openDocument(path);});
            waitFx(()->view.get().activePath().equals(path)&&view.get().editor().text().equals("body"));
            FxSupport.run(()->{var v=view.get();assertThat(v.editor().snapshot().wrap()).isFalse();v.editor().setText("changed body","fixture");v.saveActive();});
            for(int i=0;i<100&&!vault.read(path).equals(header+"changed body");i++)Thread.sleep(30);
            assertThat(vault.read(path)).isEqualTo(header+"changed body");Thread.sleep(150);
            FxSupport.run(()->view.get().editor().setText("local unsaved","fixture"));
            String external=header.replace("title: Legacy","title: External")+"changed body";vault.save(path,external);
            FxSupport.run(()->view.get().saveActive());Thread.sleep(200);
            assertThat(vault.read(path)).isEqualTo(external);
            FxSupport.run(()->{assertThat(view.get().editor().text()).isEqualTo("local unsaved");service.get().close();service.set(null);var s=new AppServices(identity,paths);service.set(s);var v=(QuickNoteView)s.session(ToolId.QUICK_NOTE).view();view.set(v);new Scene(v,1100,650);});
            waitFx(()->view.get().activePath().equals(path)&&view.get().editor().text().equals("local unsaved"));
            FxSupport.run(()->view.get().saveActive());Thread.sleep(200);assertThat(vault.read(path)).isEqualTo(external);
        }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
    }
    @Test void actualNoteMoveCopiesLocalAttachmentAndKeepsOriginalSharedAsset()throws Exception{
        var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,profile);var vault=JsonVaultStore.markdown(paths.quickNoteVaultRoot());
        String path=vault.createFile("","attachment");vault.createFolder("","destination");var assets=new NoteAttachments(paths.quickNoteVaultRoot());
        String ref=assets.importPixels(path,1,1,new int[]{0xff123456});String body="![]("+ref+")";vault.save(path,body);
        var node=vault.list().stream().filter(n->n.relativePath().equals(path)).findFirst().orElseThrow();
        var service=new AtomicReference<AppServices>();var view=new AtomicReference<QuickNoteView>();
        try{
            FxSupport.run(()->{var s=new AppServices(identity,paths);service.set(s);var v=(QuickNoteView)s.session(ToolId.QUICK_NOTE).view();view.set(v);new Scene(v,1100,650);v.openDocument(path);});
            waitFx(()->view.get().activePath().equals(path)&&view.get().editor().text().equals(body));
            FxSupport.run(()->assertThat(view.get().moveEntry(node,"destination")).isTrue());
            String moved="destination/attachment.md";waitFx(()->view.get().activePath().equals(moved));
            assertThat(vault.read(moved)).isEqualTo(body);assertThat(paths.quickNoteVaultRoot().resolve(path)).doesNotExist();
            assertThat(java.nio.file.Files.readAllBytes(assets.resolveImage(moved,ref))).isEqualTo(java.nio.file.Files.readAllBytes(assets.resolveImage(path,ref)));
        }finally{if(service.get()!=null)FxSupport.run(()->service.get().close());}
    }
    private void waitFx(BooleanSupplier condition)throws Exception{
        AtomicBoolean ready=new AtomicBoolean();
        for(int i=0;i<200&&!ready.get();i++){FxSupport.run(()->ready.set(condition.getAsBoolean()));if(!ready.get())Thread.sleep(30);}
        assertThat(ready.get()).isTrue();
    }
}

package com.luoboduner.moo.tool.util;

import com.luoboduner.moo.tool.App;
import com.luoboduner.moo.tool.ui.Init;
import com.luoboduner.moo.tool.ui.UiConsts;
import com.luoboduner.moo.tool.ui.startup.StartupCoordinator;
import com.luoboduner.moo.tool.update.ClassicRestartUpdate;
import com.luoboduner.moo.tool.update.ClassicUpdateFiles;
import com.luoboduner.moo.tool.update.ClassicUpdateTrust;
import lombok.Getter;
import lombok.extern.slf4j.Slf4j;
import javax.swing.*;
import java.awt.Desktop;
import java.nio.file.Path;
import java.io.File;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;

/** Only authenticated Classic archives can enter the restart/install state. */
@Slf4j
public final class UpdateDownloadManager {
    public enum Status { IDLE, DOWNLOADING, READY, INSTALLING, MANUAL, ERROR }
    private static final UpdateDownloadManager INSTANCE = new UpdateDownloadManager();
    private final CopyOnWriteArrayList<Consumer<UpdateDownloadManager>> listeners = new CopyOnWriteArrayList<>();
    @Getter private volatile Status status = Status.IDLE;
    @Getter private volatile String version, releaseNotesHtml;
    @Getter private volatile int percent;
    @Getter private volatile File downloadedFile;
    private volatile ClassicUpdateTrust.Asset verifiedAsset;
    public static UpdateDownloadManager getInstance(){return INSTANCE;}
    private UpdateDownloadManager(){}
    public void addListener(Consumer<UpdateDownloadManager> listener){listeners.add(listener);listener.accept(this);}
    public void removeListener(Consumer<UpdateDownloadManager> listener){listeners.remove(listener);}
    public synchronized void startSilentDownload(String newVersion,String notes){
        String normalized;
        try{normalized=ClassicUpdateTrust.version(newVersion);if(ClassicUpdateTrust.compare(normalized,UiConsts.APP_VERSION)<=0)return;}
        catch(Exception ignored){return;}
        if(status==Status.DOWNLOADING||status==Status.INSTALLING)return;
        if(normalized.equals(version)&&status==Status.READY&&downloadedFile!=null&&downloadedFile.isFile()){if(notes!=null)releaseNotesHtml=notes;fire();return;}
        version=normalized;releaseNotesHtml=notes;percent=0;downloadedFile=null;verifiedAsset=null;status=Status.DOWNLOADING;fire();
        Thread.ofVirtual().name("classic-update-download").start(()->{
            try{
                if(!ClassicRestartUpdate.supported()){status=Status.MANUAL;return;}
                var asset=ClassicUpdateTrust.fetch(normalized, UiConsts.APP_VERSION);
                Path file=ClassicUpdateTrust.download(asset,ClassicUpdateFiles.cache(),p->{percent=p;fire();});
                verifiedAsset=asset;downloadedFile=file.toFile();percent=100;status=Status.READY;
            }catch(Exception e){log.warn("Signed Classic update unavailable: {}",e.getClass().getSimpleName());status=Status.MANUAL;}
            finally{fire();}
        });
    }
    public void openReleasePage(){
        try{Desktop.getDesktop().browse(ClassicUpdateTrust.releasePage(version));}
        catch(Exception e){JOptionPane.showMessageDialog(App.mainFrame,"https://github.com/rememberber/MooTool/releases");}
    }
    public synchronized void installAndExit(){
        if(status==Status.MANUAL||status==Status.ERROR){openReleasePage();return;}
        if(status!=Status.READY||verifiedAsset==null||downloadedFile==null)return;
        if(!StartupCoordinator.getInstance().bootstrapReady().isDone()||StartupCoordinator.getInstance().bootstrapReady().isCompletedExceptionally()){
            JOptionPane.showMessageDialog(App.mainFrame,I18n.get("update.restart.wait"));return;
        }
        final Path archive=downloadedFile.toPath();final var asset=verifiedAsset;
        status=Status.INSTALLING;fire();
        if(JOptionPane.showConfirmDialog(App.mainFrame,I18n.get("update.restart.confirm"),I18n.get("update.installNow"),JOptionPane.OK_CANCEL_OPTION)!=JOptionPane.OK_OPTION){
            status=Status.READY;fire();return;
        }
        Thread.ofVirtual().name("classic-update-install").start(()->{
            Path stage=null;
            try{
                stage=ClassicRestartUpdate.prepare(asset,archive);
                ClassicRestartUpdate.startHelper(stage);
                final Path prepared=stage;
                SwingUtilities.invokeLater(()->{
                    try{if(!ClassicRestartUpdate.supported())throw new IllegalStateException("Installation or data path changed");Init.shutdownForUpdate();}
                    catch(Exception e){ClassicRestartUpdate.abandon(prepared);status=Status.READY;fire();JOptionPane.showMessageDialog(App.mainFrame,I18n.get("update.sidebar.installFailed"));}
                });
            }catch(Exception e){if(stage!=null)ClassicRestartUpdate.abandon(stage);log.warn("Classic update preparation failed",e);status=Status.MANUAL;fire();}
        });
    }
    private void fire(){
        Runnable action=()->listeners.forEach(listener->{try{listener.accept(this);}catch(Exception e){log.debug("Update listener failed",e);}});
        if(SwingUtilities.isEventDispatchThread())action.run();else SwingUtilities.invokeLater(action);
    }
}

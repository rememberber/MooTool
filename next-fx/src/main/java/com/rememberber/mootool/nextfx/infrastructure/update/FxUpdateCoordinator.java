package com.rememberber.mootool.nextfx.infrastructure.update;

import com.rememberber.mootool.nextfx.app.ProductIdentity;
import com.rememberber.mootool.nextfx.infrastructure.*;
import javafx.application.Platform;
import javafx.beans.property.*;
import java.nio.file.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** Application-owned lifecycle. A development candidate never sends update requests. Installation is always a separate explicit action. */
public final class FxUpdateCoordinator implements AutoCloseable {
    public enum Status { DISABLED, IDLE, CHECKING, CURRENT, AVAILABLE, DOWNLOADING, DOWNLOADED, PREPARING, RESTARTING, MANUAL, ERROR, CANCELED }
    public record State(Status status,String version,int progress){}
    private final ProductIdentity identity;
    private final AppPaths paths;
    private final SettingsStore store;
    private final ScheduledExecutorService work=Executors.newSingleThreadScheduledExecutor(r->{var t=new Thread(r,"nextfx-updater");t.setDaemon(true);return t;});
    private final ReadOnlyObjectWrapper<State> state;
    private final AtomicBoolean busy=new AtomicBoolean(),cancel=new AtomicBoolean(),closed=new AtomicBoolean();
    private volatile FxUpdateDownload.VerifiedRelease found;
    private volatile Path archive;
    public FxUpdateCoordinator(ProductIdentity identity,AppPaths paths,SettingsStore store){
        this.identity=identity;this.paths=paths;this.store=store;
        state=new ReadOnlyObjectWrapper<>(new State(enabled()?Status.IDLE:Status.DISABLED,"",0));
    }
    public boolean enabled(){
        if(identity.development()||identity.version().endsWith("-SNAPSHOT")||!FxUpdateTrust.trustConfigured())return false;
        try{FxUpdateTrust.currentPlatform();FxUpdateTrust.stableVersion(identity.version());return true;}catch(RuntimeException ex){return false;}
    }
    public ReadOnlyObjectProperty<State> stateProperty(){return state.getReadOnlyProperty();}
    public State state(){return state.get();}
    public boolean hasVerifiedArchive(){return archive!=null;}
    private void publish(Status status,String version,int progress){
        if(closed.get())return;
        Platform.runLater(()->{if(!closed.get())state.set(new State(status,version,progress));});
    }
    public void startAutomatic(){
        if(!enabled())return;
        work.execute(()->{
            if(!busy.compareAndSet(false,true))return;
            try{
                String floor=FxUpdateFloor.read(paths.stateRoot(),identity.version());
                Path cache=paths.cacheRoot().resolve("signed-updates");
                var entry=FxUpdateCache.reopen(cache,identity.version(),floor);
                if(entry.isPresent()){var value=entry.get();found=value.release();archive=value.archive();publish(Status.DOWNLOADED,value.asset().version(),100);}
                FxUpdateCache.cleanup(cache,archive,java.time.Instant.now());
                FxRestartUpdate.cleanupConfirmed(identity,paths);
            }catch(Exception failure){publish(Status.ERROR,"",0);}
            finally{busy.set(false);}
        });
        work.scheduleWithFixedDelay(()->{if(store.updates().autoCheck()&&!busy.get()&&archive==null)check();},5,12*60*60,TimeUnit.SECONDS);
    }
    public void check(){
        if(!enabled()||closed.get()||archive!=null||!busy.compareAndSet(false,true))return;
        cancel.set(false);publish(Status.CHECKING,"",0);
        work.execute(()->{
            try{
                var match=FxUpdateDownload.check(identity.version(),FxUpdateFloor.read(paths.stateRoot(),identity.version()),cancel::get);
                if(cancel.get())throw new InterruptedException();
                if(match.isEmpty()){publish(Status.CURRENT,"",0);return;}
                found=match.get();publish(Status.AVAILABLE,found.manifest().version(),0);
                if(store.updates().autoDownload())downloadNow();
            }catch(Exception ex){publish(cancel.get()?Status.CANCELED:Status.ERROR,"",0);}
            finally{busy.set(false);}
        });
    }
    public void download(){
        if(!enabled()||closed.get()||found==null||archive!=null||!busy.compareAndSet(false,true))return;
        cancel.set(false);
        work.execute(()->{try{downloadNow();}catch(Exception e){publish(cancel.get()?Status.CANCELED:Status.ERROR,"",0);}finally{busy.set(false);}});
    }
    private void downloadNow()throws Exception{
        var release=found;var asset=release.manifest().forPlatform(FxUpdateTrust.currentPlatform());
        publish(Status.DOWNLOADING,asset.version(),0);
        // AppPaths is product-specific; no other line's update cache is touched.
        Path cache=paths.cacheRoot().resolve("signed-updates");
        java.nio.file.Files.createDirectories(cache);
        Path candidate=FxUpdateDownload.download(release,asset,identity.version(),FxUpdateFloor.read(paths.stateRoot(),identity.version()),cache,cancel::get,p->publish(Status.DOWNLOADING,asset.version(),p));
        if(cancel.get())throw new InterruptedException();
        archive=candidate;publish(Status.DOWNLOADED,asset.version(),100);
    }
    public void install(Runnable quit){
        if(!enabled()||closed.get()||archive==null||found==null||!busy.compareAndSet(false,true))return;
        cancel.set(false);
        String version=found.manifest().version();
        publish(Status.PREPARING,version,0);
        work.execute(()->{
            boolean handedOff=false;
            try {
                if(!FxRestartUpdate.supported(identity,paths)){publish(Status.MANUAL,version,0);return;}
                String floor=FxUpdateFloor.read(paths.stateRoot(),identity.version());
                var selected=FxUpdateCache.verify(archive,identity.version(),floor,FxUpdateTrust.currentPlatform(),FxUpdateTrust.pinnedKey());
                FxRestartUpdate.prepareAndStart(identity,paths,selected,cancel::get);
                handedOff=true;publish(Status.RESTARTING,version,100);
                Platform.runLater(quit);
            }catch(Exception failure){publish(cancel.get()?Status.CANCELED:Status.ERROR,version,0);}
            finally{if(!handedOff)busy.set(false);}
        });
    }
    public void openRelease(){
        var release=found;if(release==null)return;
        work.execute(()->{try{if(!java.awt.Desktop.isDesktopSupported())throw new java.io.IOException("Desktop unavailable");java.awt.Desktop.getDesktop().browse(FxUpdateTrust.releasePage(release.manifest().version()));}
            catch(Exception e){publish(Status.MANUAL,release.manifest().version(),0);}});
    }
    public void cancel(){cancel.set(true);}
    @Override public void close(){closed.set(true);cancel.set(true);work.shutdownNow();}
}

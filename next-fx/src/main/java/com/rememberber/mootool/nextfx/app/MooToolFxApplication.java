package com.rememberber.mootool.nextfx.app;

import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.shell.MainWindow;
import javafx.application.Application;
import javafx.application.Platform;
import javafx.scene.image.Image;
import javafx.stage.Stage;

public final class MooToolFxApplication extends Application {

    private static String[] launchArgs = new String[0];
    private AppServices services;

    public static void launchApp(String[] args) {
        launchArgs = args == null ? new String[0] : args;
        launch(MooToolFxApplication.class, launchArgs);
    }

    @Override
    public void start(Stage stage) {
        boolean replacing=java.util.Arrays.stream(launchArgs).anyMatch(a->a.startsWith("--fx-update-ready="));
        if(replacing)System.out.println("FX restart: JavaFX application start entered");
        Platform.setImplicitExit(true);
        ProductIdentity identity = ProductIdentity.fromArgs(launchArgs);
        AppPaths paths = AppPaths.fromArgs(identity, launchArgs);
        if(replacing)System.out.println("FX restart: validated startup profile path");
        try {
            services = new AppServices(identity, paths);
        } catch (SqliteDatabase.ProfileAlreadyInUse busy) {
            // The native Windows GUI launcher may display a blocking error dialog for
            // an uncaught Application.start exception. Reject the competitor cleanly.
            System.err.println(busy.getMessage());
            Platform.exit();
            System.exit(3);
            return;
        }
        if(replacing)System.out.println("FX restart: profile and services opened");
        MainWindow window = new MainWindow(services, stage);
        window.attach();
        var icon = MooToolFxApplication.class.getResource("/icons/icon.png");
        // macOS already uses the verified native bundle icon. Do not ask Glass to
        // install an additional per-window icon before the initial native window.
        if (icon != null && !System.getProperty("os.name", "").toLowerCase(java.util.Locale.ROOT).contains("mac")) {
            stage.getIcons().add(new Image(icon.toExternalForm()));
        }
        if(!replacing){stage.show();services.updates().startAutomatic();return;}
        // Block user events before showing the candidate, without applying disabled
        // CSS to the entire scene before Glass creates the initial native peer.
        // The native window is still noninteractive until the verified commit.
        var scene=stage.getScene();
        javafx.event.EventHandler<javafx.scene.input.InputEvent> blockInput=javafx.event.Event::consume;
        scene.addEventFilter(javafx.scene.input.InputEvent.ANY,blockInput);
        javafx.event.EventHandler<javafx.stage.WindowEvent> blockClose=javafx.event.Event::consume;
        stage.addEventFilter(javafx.stage.WindowEvent.WINDOW_CLOSE_REQUEST,blockClose);
        var shown=new java.util.concurrent.atomic.AtomicBoolean(false);
        // On Intel virtual displays a genuine native show previously stalled inside
        // Glass. Capture stack frames if it happens again; never fake readiness.
        Thread.ofVirtual().name("restart-window-watchdog").start(()->{
            try{Thread.sleep(15000);}catch(InterruptedException e){return;}
            if(!shown.get()){
                System.err.println("FX restart: native window show still pending");
                Thread.getAllStackTraces().entrySet().stream()
                    .filter(e->e.getKey().getName().contains("JavaFX")||e.getKey().getName().contains("Quantum")||e.getKey().getName().equals("main"))
                    .forEach(e->{System.err.println(e.getKey().getName()+" "+e.getKey().getState());for(var frame:e.getValue())System.err.println("  "+frame);});
            }
        });
        // Give Glass its initial event-loop turn before creating the window peer.
        Platform.runLater(()->{
            try{
                System.out.println("FX restart: showing input-blocked candidate window");
                stage.show();
                if(!stage.isShowing())throw new IllegalStateException("Candidate window not showing");
                shown.set(true);System.out.println("FX restart: candidate window shown");
                scene.getRoot().setDisable(true);
                services.executors().io().execute(()->{
                    try{
                        com.rememberber.mootool.nextfx.infrastructure.update.FxRestartUpdate.markReady(identity,paths,launchArgs);
                        System.out.println("FX restart: signed candidate readiness receipt written");
                        if(!com.rememberber.mootool.nextfx.infrastructure.update.FxRestartUpdate.awaitCommit(launchArgs))throw new IllegalStateException("Restart commit not confirmed");
                        Platform.runLater(()->{scene.getRoot().setDisable(false);scene.removeEventFilter(javafx.scene.input.InputEvent.ANY,blockInput);stage.removeEventFilter(javafx.stage.WindowEvent.WINDOW_CLOSE_REQUEST,blockClose);services.updates().startAutomatic();});
                    }catch(Exception e){System.err.println("FX restart readiness failed: "+e.getMessage());Platform.runLater(Platform::exit);}
                });
            }catch(Exception e){System.err.println("FX restart window failed: "+e.getMessage());Platform.exit();}
        });
    }

    @Override
    public void stop() {
        if (services != null) {
            services.close();
        }
    }
}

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
        if (icon != null) {
            stage.getIcons().add(new Image(icon.toExternalForm()));
        }
        if(replacing)stage.getScene().getRoot().setDisable(true);
        if(replacing)System.out.println("FX restart: showing disabled candidate window");
        stage.show();
        if(replacing){
            System.out.println("FX restart: candidate window shown");
            services.executors().io().execute(()->{
                try{
                    com.rememberber.mootool.nextfx.infrastructure.update.FxRestartUpdate.markReady(identity,paths,launchArgs);
                    System.out.println("FX restart: signed candidate readiness receipt written");
                    if(!com.rememberber.mootool.nextfx.infrastructure.update.FxRestartUpdate.awaitCommit(launchArgs))throw new IllegalStateException("Restart commit not confirmed");
                    Platform.runLater(()->{stage.getScene().getRoot().setDisable(false);services.updates().startAutomatic();});
                }catch(Exception e){System.err.println("FX restart readiness failed: "+e.getMessage());Platform.runLater(Platform::exit);}
            });
        }else services.updates().startAutomatic();
    }

    @Override
    public void stop() {
        if (services != null) {
            services.close();
        }
    }
}

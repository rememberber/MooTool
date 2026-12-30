// Test-only source, excluded from the application build. Embedded only in temporary fixture copies.
package com.rememberber.mootool.nextfx.infrastructure.update;
import com.rememberber.mootool.nextfx.app.*;
import com.rememberber.mootool.nextfx.infrastructure.*;
import com.rememberber.mootool.nextfx.ui.shell.MainWindow;
import javafx.application.Application;
import javafx.application.Platform;
import javafx.stage.Stage;
import java.nio.file.Path;
import java.util.Arrays;

public final class FixtureLauncher {
    static String[] args;
    public static void main(String[] a) {
        args=a;
        boolean install=Arrays.stream(a).anyMatch(s->s.startsWith("--fixture-install="));
        if(!install){MooToolFxApplication.launchApp(a);return;}
        Application.launch(InstallApp.class,a);
    }
    public static final class InstallApp extends Application {
        private AppServices services;
        @Override public void start(Stage stage)throws Exception {
            var id=ProductIdentity.fromArgs(args);
            var paths=AppPaths.fromArgs(id,args);
            services=new AppServices(id,paths);
            // Preserve a real disk-backed synthetic draft through candidate restart.
            services.database().drafts().save("quickNote","signed restart fixture retained");
            new MainWindow(services,stage).attach();stage.show();
            var archive=Path.of(Arrays.stream(args).filter(s->s.startsWith("--fixture-install=")).findFirst().orElseThrow().substring("--fixture-install=".length()));
            services.executors().io().execute(()->{
                try{
                    var cached=FxUpdateCache.verify(archive,id.version(),FxUpdateFloor.read(paths.stateRoot(),id.version()),FxUpdateTrust.currentPlatform(),FxUpdateTrust.pinnedKey());
                    FxRestartUpdate.prepareAndStart(id,paths,cached,()->false);
                    Platform.runLater(Platform::exit);
                }catch(Exception e){e.printStackTrace();Platform.runLater(()->{services.close();System.exit(2);});}
            });
        }
        @Override public void stop(){if(services!=null)services.close();}
    }
}

package com.rememberber.mootool.nextfx.ui.shell;

import javafx.stage.FileChooser;
import javafx.stage.DirectoryChooser;
import java.nio.file.*;
import java.io.File;
import java.util.function.Supplier;

/** A chooser hint only. Never creates folders, chooses a file, or publishes output. */
public final class ExportLocation {
    private ExportLocation(){}
    public static File existing(String configured){
        if(configured==null||configured.isBlank())return null;
        try{Path directory=Path.of(configured);return directory.isAbsolute()&&Files.isDirectory(directory,LinkOption.NOFOLLOW_LINKS)?directory.toFile():null;}
        catch(RuntimeException e){return null;}
    }
    public static void apply(FileChooser chooser,Supplier<String> configured){var directory=existing(configured.get());if(directory!=null)chooser.setInitialDirectory(directory);}
    public static void apply(DirectoryChooser chooser,Supplier<String> configured){var directory=existing(configured.get());if(directory!=null)chooser.setInitialDirectory(directory);}
}

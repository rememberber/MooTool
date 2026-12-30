package com.rememberber.mootool.nextfx.app;

import com.rememberber.mootool.nextfx.application.AppExecutors;
import com.rememberber.mootool.nextfx.application.ToolSession;
import com.rememberber.mootool.nextfx.application.ToolWindowCoordinator;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.features.encode.EncodeView;
import com.rememberber.mootool.nextfx.features.json.JsonView;
import com.rememberber.mootool.nextfx.features.notes.QuickNoteView;
import com.rememberber.mootool.nextfx.features.text.TextDiffView;
import com.rememberber.mootool.nextfx.features.text.SourceFormatterView;
import com.rememberber.mootool.nextfx.features.regex.RegexView;
import com.rememberber.mootool.nextfx.infrastructure.AppPaths;
import com.rememberber.mootool.nextfx.infrastructure.SettingsStore;
import com.rememberber.mootool.nextfx.infrastructure.SqliteDatabase;
import com.rememberber.mootool.nextfx.ui.components.ComponentGallery;
import com.rememberber.mootool.nextfx.ui.i18n.Translator;
import com.rememberber.mootool.nextfx.ui.shell.HomeView;
import com.rememberber.mootool.nextfx.ui.shell.PlaceholderView;
import com.rememberber.mootool.nextfx.ui.theme.ThemeSnapshot;
import javafx.scene.Node;

import java.util.EnumMap;
import java.util.Map;

public final class AppServices implements AutoCloseable {

    private final ProductIdentity identity;
    private final AppPaths paths;
    private final AppExecutors executors;
    private final SqliteDatabase database;
    private final SettingsStore settings;
    private final com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator updates;
    private com.rememberber.mootool.nextfx.infrastructure.OperationHistory operationHistory(){return new com.rememberber.mootool.nextfx.infrastructure.OperationHistory(database,()->settings.workspace().metadataHistory());}
    private final Translator translator;
    private final Map<ToolId, ToolSession> sessions = new EnumMap<>(ToolId.class);
    private ThemeSnapshot theme;
    private ToolWindowCoordinator windows;

    public AppServices(ProductIdentity identity, AppPaths paths) {
        this.identity = identity;
        this.paths = paths;
        this.executors = new AppExecutors();
        this.database = new SqliteDatabase(paths);
        this.database.open();
        this.settings = new SettingsStore(paths);
        this.settings.load();
        this.updates=new com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator(identity,paths,settings);
        this.translator = new Translator(this.settings.current().language());
        this.theme = resolveTheme(this.settings.current());
    }

    public ProductIdentity identity() {
        return identity;
    }

    public AppPaths paths() {
        return paths;
    }

    public AppExecutors executors() {
        return executors;
    }

    public SqliteDatabase database() {
        return database;
    }

    public com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateCoordinator updates(){return updates;}

    public SettingsStore settings() {
        return settings;
    }

    public Translator translator() {
        return translator;
    }

    public ThemeSnapshot theme() {
        return theme;
    }

    public void setWindows(ToolWindowCoordinator windows) {
        this.windows = windows;
    }

    public ToolWindowCoordinator windows() {
        return windows;
    }

    public void applySettings(SettingsStore.Settings next) {
        boolean wrapChanged=settings.current().wrapEditors()!=next.wrapEditors();
        settings.save(next);
        translator.setLanguage(next.language());
        theme = resolveTheme(next);
        ToolSession time=sessions.get(ToolId.TIME_CONVERT);if(time!=null&&time.loaded()&&time.view() instanceof com.rememberber.mootool.nextfx.features.time.TimeView view)view.applyClockTheme(theme);
        ToolSession json=sessions.get(ToolId.JSON);if(json!=null&&json.loaded()&&json.view() instanceof JsonView view)view.applyEditorSettings(next.fontSize(),next.wrapEditors(),wrapChanged);
        ToolSession note=sessions.get(ToolId.QUICK_NOTE);if(note!=null&&note.loaded()&&note.view() instanceof QuickNoteView view)view.applyEditorSettings(next.fontSize(),next.wrapEditors(),wrapChanged);
    }

    public ToolSession session(ToolId toolId) {
        ToolSession existing = sessions.get(toolId);
        if (existing != null) {
            return existing;
        }
        ToolSession[] holder = new ToolSession[1];
        holder[0] = new ToolSession(toolId, () -> createView(toolId, holder[0]));
        sessions.put(toolId, holder[0]);
        return holder[0];
    }

    private Node createView(ToolId toolId, ToolSession session) {
        return switch (toolId) {
            case MOOTOOL -> new HomeView(identity, translator);
            case QUICK_NOTE -> {QuickNoteView view=new QuickNoteView(translator,executors,database,paths).withExportDirectory(()->settings.toolDefaults().presentation().exportDirectory());view.applyEditorSettings(settings.current().fontSize(),settings.current().wrapEditors(),false);yield view;}
            case JSON -> {JsonView view=new JsonView(translator,executors,database,paths,session).withExportDirectory(()->settings.toolDefaults().presentation().exportDirectory());view.applyEditorSettings(settings.current().fontSize(),settings.current().wrapEditors(),false);yield view;}
            case TEXT_DIFF -> new TextDiffView(translator,executors,database);
            case REFORMAT -> new SourceFormatterView(translator,executors,database,settings.toolDefaults().presentation()).withExportDirectory(()->settings.toolDefaults().presentation().exportDirectory());
            case VARIABLES -> new com.rememberber.mootool.nextfx.features.variables.EnvView(translator,executors,paths).withOperationHistory(operationHistory());
            case TRANSLATION -> new com.rememberber.mootool.nextfx.features.translation.TranslationView(translator,executors,database,settings.toolDefaults());
            case JAVA -> new com.rememberber.mootool.nextfx.features.code.CodeView(translator,executors,paths,settings.toolDefaults()).withOperationHistory(operationHistory());
            case HOST -> new com.rememberber.mootool.nextfx.features.hosts.HostsView(translator,executors,database,paths).withOperationHistory(operationHistory());
            case PROTOBUF -> new com.rememberber.mootool.nextfx.features.protobuf.ProtoView(translator,executors,database);
            case HTTP -> new com.rememberber.mootool.nextfx.features.http.HttpView(translator,executors,database,settings.toolDefaults());
            case NET -> new com.rememberber.mootool.nextfx.features.network.NetworkView(translator,executors).withOperationHistory(operationHistory());
            case UA_PARSE -> new com.rememberber.mootool.nextfx.features.ua.UaView(translator,executors,database);
            case YML_PROPERTIES -> new com.rememberber.mootool.nextfx.features.config.ConfigView(translator,executors,database);
            case CRYPTO -> new com.rememberber.mootool.nextfx.features.crypto.CryptoView(translator,executors,settings.toolDefaults().extended().randomLength());
            case ENCODE -> new EncodeView(translator, executors, database);
            case CRON -> new com.rememberber.mootool.nextfx.features.cron.CronView(translator,executors,database);
            case TIME_CONVERT -> new com.rememberber.mootool.nextfx.features.time.TimeView(translator,database).withTheme(() -> theme);
            case COLOR_BOARD -> new com.rememberber.mootool.nextfx.features.color.ColorView(translator,database,executors);
            case IMAGE -> new com.rememberber.mootool.nextfx.features.image.ImageAssistantView(translator,executors,paths,settings.toolDefaults()).withExportDirectory(()->settings.toolDefaults().presentation().exportDirectory()).withOperationHistory(operationHistory());
            case PDF -> new com.rememberber.mootool.nextfx.features.pdf.PdfView(translator,executors,paths,settings.toolDefaults()).withExportDirectory(()->settings.toolDefaults().presentation().exportDirectory()).withOperationHistory(operationHistory());
            case HARDWARE -> new com.rememberber.mootool.nextfx.features.hardware.HardwareView(translator,executors);
            case MESSAGE_BOARD -> new com.rememberber.mootool.nextfx.features.board.BoardView(translator,executors,database);
            case QR_CODE -> new com.rememberber.mootool.nextfx.features.qrcode.QrView(translator,executors,database,settings::toolDefaults).withExportDirectory(()->settings.toolDefaults().presentation().exportDirectory());
            case CALCULATOR -> new com.rememberber.mootool.nextfx.features.calculator.CalculatorView(translator,executors,database);
            case REGEX -> new RegexView(translator, executors, database);
            default -> new PlaceholderView(ToolRegistry.require(toolId), translator);
        };
    }

    public Node gallery() {
        return new ComponentGallery(translator);
    }

    private ThemeSnapshot resolveTheme(SettingsStore.Settings current) {
        ThemeSnapshot.Appearance appearance = switch (current.theme()) {
            case LIGHT -> ThemeSnapshot.Appearance.LIGHT;
            case DARK -> ThemeSnapshot.Appearance.DARK;
            case MODENA -> ThemeSnapshot.Appearance.MODENA;
            case SYSTEM -> detectSystemDark() ? ThemeSnapshot.Appearance.DARK : ThemeSnapshot.Appearance.LIGHT;
        };
        return new ThemeSnapshot(appearance, current.accent(), current.fontSize());
    }

    private static boolean detectSystemDark() {
        String os = System.getProperty("os.name", "").toLowerCase();
        if (os.contains("mac")) {
            try {
                Process process = new ProcessBuilder("defaults", "read", "-g", "AppleInterfaceStyle").start();
                String output = new String(process.getInputStream().readAllBytes());
                return output.toLowerCase().contains("dark");
            } catch (Exception ignored) {
                return false;
            }
        }
        return false;
    }

    @Override
    public void close() {
        updates.close();
        if (windows != null) {
            windows.closeAll();
        }
        ToolSession json=sessions.get(ToolId.JSON);
        if(json!=null&&json.loaded()&&json.view() instanceof JsonView view)view.close();
        ToolSession note=sessions.get(ToolId.QUICK_NOTE);if(note!=null&&note.loaded()&&note.view() instanceof QuickNoteView view)view.close();
        ToolSession diff=sessions.get(ToolId.TEXT_DIFF);if(diff!=null&&diff.loaded()&&diff.view() instanceof TextDiffView view)view.close();
        ToolSession formatter=sessions.get(ToolId.REFORMAT);if(formatter!=null&&formatter.loaded()&&formatter.view() instanceof SourceFormatterView view)view.close();
        ToolSession regex=sessions.get(ToolId.REGEX);if(regex!=null&&regex.loaded()&&regex.view() instanceof RegexView view)view.close();
        ToolSession hosts=sessions.get(ToolId.HOST);if(hosts!=null&&hosts.loaded()&&hosts.view() instanceof com.rememberber.mootool.nextfx.features.hosts.HostsView view)view.close();
        ToolSession proto=sessions.get(ToolId.PROTOBUF);if(proto!=null&&proto.loaded()&&proto.view() instanceof com.rememberber.mootool.nextfx.features.protobuf.ProtoView view)view.close();
        ToolSession http=sessions.get(ToolId.HTTP);if(http!=null&&http.loaded()&&http.view() instanceof com.rememberber.mootool.nextfx.features.http.HttpView view)view.close();
        ToolSession net=sessions.get(ToolId.NET);if(net!=null&&net.loaded()&&net.view() instanceof com.rememberber.mootool.nextfx.features.network.NetworkView view)view.close();
        ToolSession crypto=sessions.get(ToolId.CRYPTO);if(crypto!=null&&crypto.loaded()&&crypto.view() instanceof com.rememberber.mootool.nextfx.features.crypto.CryptoView view)view.close();
        ToolSession ua=sessions.get(ToolId.UA_PARSE);if(ua!=null&&ua.loaded()&&ua.view() instanceof com.rememberber.mootool.nextfx.features.ua.UaView view)view.close();
        ToolSession cfg=sessions.get(ToolId.YML_PROPERTIES);if(cfg!=null&&cfg.loaded()&&cfg.view() instanceof com.rememberber.mootool.nextfx.features.config.ConfigView view)view.close();
        ToolSession calc=sessions.get(ToolId.CALCULATOR);if(calc!=null&&calc.loaded()&&calc.view() instanceof com.rememberber.mootool.nextfx.features.calculator.CalculatorView view)view.close();
        ToolSession time=sessions.get(ToolId.TIME_CONVERT);if(time!=null&&time.loaded()&&time.view() instanceof com.rememberber.mootool.nextfx.features.time.TimeView view)view.close();
        ToolSession cron=sessions.get(ToolId.CRON);if(cron!=null&&cron.loaded()&&cron.view() instanceof com.rememberber.mootool.nextfx.features.cron.CronView view)view.close();
        ToolSession code=sessions.get(ToolId.JAVA);if(code!=null&&code.loaded()&&code.view() instanceof com.rememberber.mootool.nextfx.features.code.CodeView view)view.close();
        ToolSession translation=sessions.get(ToolId.TRANSLATION);if(translation!=null&&translation.loaded()&&translation.view() instanceof com.rememberber.mootool.nextfx.features.translation.TranslationView view)view.close();
        ToolSession colorView=sessions.get(ToolId.COLOR_BOARD);if(colorView!=null&&colorView.loaded()&&colorView.view() instanceof com.rememberber.mootool.nextfx.features.color.ColorView view)view.close();
        ToolSession images=sessions.get(ToolId.IMAGE);if(images!=null&&images.loaded()&&images.view() instanceof com.rememberber.mootool.nextfx.features.image.ImageAssistantView view)view.close();
        ToolSession pdf=sessions.get(ToolId.PDF);if(pdf!=null&&pdf.loaded()&&pdf.view() instanceof com.rememberber.mootool.nextfx.features.pdf.PdfView view)view.close();
        ToolSession hardware=sessions.get(ToolId.HARDWARE);if(hardware!=null&&hardware.loaded()&&hardware.view() instanceof com.rememberber.mootool.nextfx.features.hardware.HardwareView view)view.close();
        ToolSession board=sessions.get(ToolId.MESSAGE_BOARD);if(board!=null&&board.loaded()&&board.view() instanceof com.rememberber.mootool.nextfx.features.board.BoardView view)view.close();
        ToolSession qr=sessions.get(ToolId.QR_CODE);if(qr!=null&&qr.loaded()&&qr.view() instanceof com.rememberber.mootool.nextfx.features.qrcode.QrView view)view.close();
        ToolSession variables=sessions.get(ToolId.VARIABLES);if(variables!=null&&variables.loaded()&&variables.view() instanceof com.rememberber.mootool.nextfx.features.variables.EnvView view)view.close();
        database.close();
        executors.close();
    }
}

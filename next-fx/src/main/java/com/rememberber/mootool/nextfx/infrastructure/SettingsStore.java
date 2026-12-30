package com.rememberber.mootool.nextfx.infrastructure;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;

public final class SettingsStore {

    private static final Set<String> ACCENTS = Set.of("yellow", "coral", "blue", "green", "red", "purple");
    private static final Set<String> LANGUAGES = Set.of("zh_CN", "en_US", "ja_JP");

    public enum ThemePreference {
        LIGHT,
        DARK,
        SYSTEM,
        MODENA
    }

    public record Settings(
            ThemePreference theme,
            String language,
            String accent,
            int fontSize,
            boolean wrapEditors,
            boolean showRecent,
            boolean compactNavigation,
            boolean showSeparators,
            boolean hideNavigationTitles
    ) {
        public static Settings defaults() {
            return new Settings(ThemePreference.SYSTEM, "zh_CN", "blue", 13, true, false, false, true, false);
        }

        public Settings withTheme(ThemePreference theme) {
            return new Settings(theme, language, accent, fontSize, wrapEditors, showRecent, compactNavigation, showSeparators, hideNavigationTitles);
        }

        public Settings withLanguage(String language) {
            return new Settings(theme, language, accent, fontSize, wrapEditors, showRecent, compactNavigation, showSeparators, hideNavigationTitles);
        }

        public Settings withAccent(String accent) {
            return new Settings(theme, language, accent, fontSize, wrapEditors, showRecent, compactNavigation, showSeparators, hideNavigationTitles);
        }

        public Settings withFontSize(int fontSize) {
            return new Settings(theme, language, accent, fontSize, wrapEditors, showRecent, compactNavigation, showSeparators, hideNavigationTitles);
        }

        public Settings withWrapEditors(boolean wrapEditors) {
            return new Settings(theme, language, accent, fontSize, wrapEditors, showRecent, compactNavigation, showSeparators, hideNavigationTitles);
        }

        public Settings withShowRecent(boolean showRecent) {
            return new Settings(theme, language, accent, fontSize, wrapEditors, showRecent, compactNavigation, showSeparators, hideNavigationTitles);
        }

        public Settings withCompactNavigation(boolean compactNavigation) {
            return new Settings(theme, language, accent, fontSize, wrapEditors, showRecent, compactNavigation, showSeparators, hideNavigationTitles);
        }

        public Settings withShowSeparators(boolean showSeparators) {
            return new Settings(theme, language, accent, fontSize, wrapEditors, showRecent, compactNavigation, showSeparators, hideNavigationTitles);
        }

        public Settings withHideNavigationTitles(boolean hideNavigationTitles) {
            return new Settings(theme, language, accent, fontSize, wrapEditors, showRecent, compactNavigation, showSeparators, hideNavigationTitles);
        }
    }

    public enum CloseBehavior { QUIT, ASK, MINIMIZE }
    public enum LaunchMode { RESTORE, NORMAL, MAXIMIZED }
    public record WorkspacePreferences(CloseBehavior closeBehavior,LaunchMode launchMode,boolean metadataHistory){
        public WorkspacePreferences{Objects.requireNonNull(closeBehavior);Objects.requireNonNull(launchMode);}
        public static WorkspacePreferences defaults(){return new WorkspacePreferences(CloseBehavior.QUIT,LaunchMode.RESTORE,false);}
    }

    public record UpdatePreferences(boolean autoCheck,boolean autoDownload){
        public static UpdatePreferences defaults(){return new UpdatePreferences(true,true);}
    }
    private volatile UpdatePreferences updates=UpdatePreferences.defaults();
    private final Path file;
    private final ObjectMapper mapper = new ObjectMapper();
    private volatile Settings settings = Settings.defaults();
    private volatile ToolDefaults defaults = ToolDefaults.defaults();
    private volatile WorkspacePreferences workspace = WorkspacePreferences.defaults();

    public SettingsStore(AppPaths paths) {
        this.file = Objects.requireNonNull(paths).settingsFile();
    }

    public synchronized Settings load() {
        try {
            if (!Files.exists(file,java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                settings = Settings.defaults();
                save(settings);
                return settings;
            }
            if(!Files.isRegularFile(file,java.nio.file.LinkOption.NOFOLLOW_LINKS))throw new IllegalStateException("Unsafe settings path");
            if(Files.size(file)>1024*1024)throw new IOException("settings");
            JsonNode node = mapper.readTree(Files.readString(file));
            if(node==null||!node.isObject())throw new IOException("settings");
            if(node.has("productId")&&!"next-fx".equals(node.path("productId").asText()))throw new IllegalStateException("Foreign settings product");
            defaults=readDefaults(node.path("toolDefaults"));
            workspace=readPart(node.path("workspace"),WorkspacePreferences.class,WorkspacePreferences.defaults());
            JsonNode updateNode=node.path("updates");
            updates=new UpdatePreferences(updateNode.path("autoCheck").asBoolean(true),updateNode.path("autoDownload").asBoolean(true));
            settings = new Settings(
                    parseTheme(node.path("theme").asText("system")),
                    parseLanguage(node.path("language").asText("zh_CN")),
                    parseAccent(node.path("accent").asText("blue")),
                    clampFontSize(node.path("fontSize").asInt(13)),
                    node.path("wrapEditors").asBoolean(true),
                    node.path("showRecent").asBoolean(false),
                    node.path("compactNavigation").asBoolean(false),
                    node.path("showSeparators").asBoolean(true),
                    node.path("hideNavigationTitles").asBoolean(false)
            );
            return settings;
        } catch (IOException exception) {
            settings = Settings.defaults();
            defaults=ToolDefaults.defaults();
            workspace=WorkspacePreferences.defaults();
            updates=UpdatePreferences.defaults();
            return settings;
        }
    }

    public Settings current() {
        return settings;
    }

    public ToolDefaults toolDefaults(){return defaults;}
    public WorkspacePreferences workspace(){return workspace;}
    public UpdatePreferences updates(){return updates;}
    public synchronized void saveUpdates(UpdatePreferences next){persist(settings,defaults,workspace,Objects.requireNonNull(next));updates=next;}
    public synchronized void saveWorkspace(WorkspacePreferences next){persist(settings,defaults,Objects.requireNonNull(next));workspace=next;}
    public synchronized void saveToolDefaults(ToolDefaults next){persist(settings,Objects.requireNonNull(next),workspace);defaults=next;}
    public synchronized void updateToolDefaults(java.util.function.UnaryOperator<ToolDefaults> change){saveToolDefaults(change.apply(defaults));}
    public synchronized void save(Settings next){persist(Objects.requireNonNull(next),defaults,workspace);settings=next;}
    private ToolDefaults readDefaults(JsonNode node){
        ToolDefaults base=ToolDefaults.defaults();
        ToolDefaults.Network n=readPart(node.path("network"),ToolDefaults.Network.class,base.network());
        ToolDefaults.Runtime r=readPart(node.path("runtime"),ToolDefaults.Runtime.class,base.runtime());
        ToolDefaults.Tools t=readPart(node.path("tools"),ToolDefaults.Tools.class,base.tools());
        ToolDefaults.Shortcuts s=readPart(node.path("shortcuts"),ToolDefaults.Shortcuts.class,base.shortcuts());
        var extended=readPart(node.path("extended"),ToolDefaults.Extended.class,base.extended());
        var presentation=readPart(node.path("presentation"),ToolDefaults.Presentation.class,base.presentation());
        return new ToolDefaults(n,r,t,s,extended,presentation);
    }
    private <T>T readPart(JsonNode node,Class<T> type,T fallback){
        try{return !node.isObject()?fallback:mapper.treeToValue(node,type);}catch(Exception e){return fallback;}
    }
    private void persist(Settings next,ToolDefaults preferences,WorkspacePreferences workspacePreferences){
        persist(next,preferences,workspacePreferences,updates);
    }
    private void persist(Settings next,ToolDefaults preferences,WorkspacePreferences workspacePreferences,UpdatePreferences updatePreferences){
        Path temp=null;
        try {
            Files.createDirectories(file.getParent());
            if(Files.isSymbolicLink(file.getParent())||Files.isSymbolicLink(file))throw new IOException("settings-link");
            ObjectNode node=mapper.createObjectNode();
            node.put("productId","next-fx");
            node.put("theme", next.theme().name().toLowerCase(Locale.ROOT));
            node.put("language", next.language());
            node.put("accent", next.accent());
            node.put("fontSize", next.fontSize());
            node.put("wrapEditors", next.wrapEditors());
            node.put("showRecent", next.showRecent());
            node.put("compactNavigation", next.compactNavigation());
            node.put("showSeparators", next.showSeparators());
            node.put("hideNavigationTitles", next.hideNavigationTitles());
            node.set("toolDefaults",mapper.valueToTree(preferences));
            node.set("workspace",mapper.valueToTree(workspacePreferences));
            node.set("updates",mapper.valueToTree(updatePreferences));
            temp=Files.createTempFile(file.getParent(),".next-fx-settings-",".tmp");
            if(Files.getFileStore(temp).supportsFileAttributeView("posix"))Files.setPosixFilePermissions(temp,java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"));
            Files.writeString(temp,mapper.writerWithDefaultPrettyPrinter().writeValueAsString(node));
            try(var channel=java.nio.channels.FileChannel.open(temp,java.nio.file.StandardOpenOption.WRITE)){channel.force(true);}
            Files.move(temp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        }catch(IOException exception){throw new IllegalStateException("Unable to save settings",exception);}
        finally{if(temp!=null)try{Files.deleteIfExists(temp);}catch(IOException ignored){}}
    }

    private static ThemePreference parseTheme(String value) {
        return switch (value.toLowerCase(Locale.ROOT)) {
            case "light" -> ThemePreference.LIGHT;
            case "dark" -> ThemePreference.DARK;
            case "modena" -> ThemePreference.MODENA;
            default -> ThemePreference.SYSTEM;
        };
    }

    private static String parseLanguage(String value) {
        return LANGUAGES.contains(value) ? value : "zh_CN";
    }

    private static String parseAccent(String value) {
        return ACCENTS.contains(value) ? value : "blue";
    }

    private static int clampFontSize(int size) {
        return Math.max(12, Math.min(18, size));
    }
}

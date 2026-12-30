package com.rememberber.mootool.nextfx.infrastructure;

import com.rememberber.mootool.nextfx.app.ProductIdentity;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

class SettingsStoreTest {

    @TempDir
    Path temp;

    @Test
    void roundTripsLayoutAndAppearanceWithoutTouchingUserHome() {
        ProductIdentity identity = ProductIdentity.load(ProductIdentity.Profile.DEV);
        AppPaths paths = AppPaths.isolated(identity, temp);
        SettingsStore store = new SettingsStore(paths);
        store.save(SettingsStore.Settings.defaults()
                .withTheme(SettingsStore.ThemePreference.DARK)
                .withLanguage("en_US")
                .withAccent("coral")
                .withFontSize(15)
                .withShowRecent(true)
                .withHideNavigationTitles(true));
        SettingsStore reloaded = new SettingsStore(paths);
        SettingsStore.Settings settings = reloaded.load();
        assertThat(settings.theme()).isEqualTo(SettingsStore.ThemePreference.DARK);
        assertThat(settings.language()).isEqualTo("en_US");
        assertThat(settings.accent()).isEqualTo("coral");
        assertThat(settings.fontSize()).isEqualTo(15);
        assertThat(settings.showRecent()).isTrue();
        assertThat(settings.hideNavigationTitles()).isTrue();
        assertThat(Files.exists(paths.settingsFile())).isTrue();
        assertThat(paths.settingsFile().toString()).startsWith(temp.toAbsolutePath().toString());
    }
    @Test void updateDefaultsAreEnabledAndSavedChoicesSurviveOtherSettings() throws Exception {
        var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,temp);
        var store=new SettingsStore(paths);store.load();assertThat(store.updates()).isEqualTo(new SettingsStore.UpdatePreferences(true,true));
        store.saveUpdates(new SettingsStore.UpdatePreferences(false,false));
        store.save(store.current().withTheme(SettingsStore.ThemePreference.DARK));
        var reload=new SettingsStore(paths);reload.load();assertThat(reload.updates()).isEqualTo(new SettingsStore.UpdatePreferences(false,false));
        Files.writeString(paths.settingsFile(),"{\"productId\":\"next-fx\",\"updates\":{\"autoCheck\":false}}");
        reload.load();assertThat(reload.updates()).isEqualTo(new SettingsStore.UpdatePreferences(false,true));
    }
    @Test
    void toolDefaultsPersistAcrossAppearanceChangeAndRejectForeignConfiguration()throws Exception{
        var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,temp);
        var store=new SettingsStore(paths);store.load();
        var n=new ToolDefaults.Network(19,"HTTP","127.0.0.1",8081,true,true);
        var r=new ToolDefaults.Runtime(temp.resolve("fixture-java").toString(),"","","",18);
        var tools=new ToolDefaults.Tools(384,"H",true,"MICROSOFT_AZURE",180,65,70,60);
        var shortcuts=new ToolDefaults.Shortcuts("P","SEMICOLON","G");
        var desired=new ToolDefaults(n,r,tools,shortcuts);store.saveToolDefaults(desired);
        var workspace=new SettingsStore.WorkspacePreferences(SettingsStore.CloseBehavior.MINIMIZE,SettingsStore.LaunchMode.MAXIMIZED,true);store.saveWorkspace(workspace);
        store.save(store.current().withTheme(SettingsStore.ThemePreference.DARK));
        var reloaded=new SettingsStore(paths);reloaded.load();assertThat(reloaded.toolDefaults()).isEqualTo(desired);assertThat(reloaded.workspace()).isEqualTo(workspace);
        assertThat(reloaded.current().theme()).isEqualTo(SettingsStore.ThemePreference.DARK);
        var foreign="{\"productId\":\"next-electron\"}";Files.writeString(paths.settingsFile(),foreign);
        org.assertj.core.api.Assertions.assertThatThrownBy(()->new SettingsStore(paths).load()).hasMessage("Foreign settings product");assertThat(Files.readString(paths.settingsFile())).isEqualTo(foreign);
    }
    @Test
    void modenaPersistsWithoutChangingDefaultLegacyThemesOrAccent()throws Exception{
        var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);
        var paths=AppPaths.isolated(identity,temp);
        var store=new SettingsStore(paths); store.load();
        assertThat(store.current().theme()).isEqualTo(SettingsStore.ThemePreference.SYSTEM);
        for(var theme:SettingsStore.ThemePreference.values()){
            store.save(store.current().withTheme(theme).withAccent("purple"));
            var loaded=new SettingsStore(paths);loaded.load();
            assertThat(loaded.current().theme()).isEqualTo(theme);
            assertThat(loaded.current().accent()).isEqualTo("purple");
        }
        Files.writeString(paths.settingsFile(),"{\"productId\":\"next-fx\",\"theme\":\"unknown\"}");
        var fallback=new SettingsStore(paths);fallback.load();
        assertThat(fallback.current().theme()).isEqualTo(SettingsStore.ThemePreference.SYSTEM);
    }
}

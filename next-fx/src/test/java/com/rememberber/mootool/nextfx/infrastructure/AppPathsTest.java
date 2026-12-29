package com.rememberber.mootool.nextfx.infrastructure;

import com.rememberber.mootool.nextfx.app.ProductIdentity;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

class AppPathsTest {

    @TempDir
    Path temp;

    @Test
    void developmentProfileUsesDistinctBundleSuffixOnMacLayout() {
        ProductIdentity identity = new ProductIdentity(ProductIdentity.Profile.DEV, "0.1.0-SNAPSHOT");
        AppPaths paths = AppPaths.standard(identity, temp, "Mac OS X", key -> null);
        assertThat(paths.configRoot().toString()).contains("com.rememberber.mootool.next.fx.dev");
        assertThat(paths.databaseFile().getFileName().toString()).isEqualTo("MooToolNextFX.db");
        assertThat(paths.lockFile().getParent().getFileName().toString()).isEqualTo("state");
    }

    @Test
    void releaseProfileDoesNotUseDevSuffix() {
        ProductIdentity identity = new ProductIdentity(ProductIdentity.Profile.RELEASE, "0.1.0");
        AppPaths paths = AppPaths.standard(identity, temp, "Mac OS X", key -> null);
        assertThat(paths.configRoot().toString()).contains("com.rememberber.mootool.next.fx");
        assertThat(paths.configRoot().toString()).doesNotContain(".dev");
    }

    @Test
    void windowsUsesSeparateRoamingAndLocalDirectoriesForBothProfiles() {
        Path roaming = temp.resolve("roaming"), local = temp.resolve("local");
        for (ProductIdentity.Profile profile : ProductIdentity.Profile.values()) {
            ProductIdentity identity = ProductIdentity.load(profile);
            AppPaths paths = AppPaths.standard(identity, temp, "Windows 11",
                    key -> switch (key) {
                        case "APPDATA" -> roaming.toString();
                        case "LOCALAPPDATA" -> local.toString();
                        default -> null;
                    });
            String name = profile == ProductIdentity.Profile.DEV ? "MooToolNextFXDev" : "MooToolNextFX";
            assertThat(paths.configRoot()).isEqualTo(roaming.resolve(name).resolve("config"));
            assertThat(paths.dataRoot()).isEqualTo(local.resolve(name).resolve("data"));
            assertThat(paths.lockFile()).isEqualTo(local.resolve(name).resolve("state").resolve("instance.lock"));
        }
    }

    @Test
    void linuxUsesExplicitXdgRootsOrDistinctHomeFallbacks() {
        for (ProductIdentity.Profile profile : ProductIdentity.Profile.values()) {
            ProductIdentity identity = ProductIdentity.load(profile);
            String name = profile == ProductIdentity.Profile.DEV ? "mootool-next-fx-dev" : "mootool-next-fx";
            AppPaths explicit = AppPaths.standard(identity, temp, "Linux",
                    key -> temp.resolve(key).toString());
            assertThat(explicit.configRoot()).isEqualTo(temp.resolve("XDG_CONFIG_HOME").resolve(name));
            assertThat(explicit.dataRoot()).isEqualTo(temp.resolve("XDG_DATA_HOME").resolve(name));
            assertThat(explicit.cacheRoot()).isEqualTo(temp.resolve("XDG_CACHE_HOME").resolve(name));
            assertThat(explicit.stateRoot()).isEqualTo(temp.resolve("XDG_STATE_HOME").resolve(name));
            AppPaths fallback = AppPaths.standard(identity, temp, "Linux", key -> "");
            assertThat(fallback.configRoot()).isEqualTo(temp.resolve(".config").resolve(name));
            assertThat(fallback.dataRoot()).isEqualTo(temp.resolve(".local/share").resolve(name));
            assertThat(fallback.cacheRoot()).isEqualTo(temp.resolve(".cache").resolve(name));
            assertThat(fallback.stateRoot()).isEqualTo(temp.resolve(".local/state").resolve(name));
        }
    }

    @Test
    void isolatedRootsDoNotReadUserHome() {
        ProductIdentity identity = ProductIdentity.load(ProductIdentity.Profile.DEV);
        AppPaths paths = AppPaths.isolated(identity, temp.resolve("fx-test"));
        assertThat(paths.dataRoot().toString()).startsWith(temp.toAbsolutePath().toString());
        assertThat(paths.dataRoot().toString()).doesNotContain(".MooTool");
        assertThat(paths.jsonVaultRoot()).isEqualTo(paths.dataRoot().resolve("vaults").resolve("json"));
    }
}

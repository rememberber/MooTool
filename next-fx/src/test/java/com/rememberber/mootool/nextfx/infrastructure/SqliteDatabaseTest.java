package com.rememberber.mootool.nextfx.infrastructure;

import com.rememberber.mootool.nextfx.app.ProductIdentity;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class SqliteDatabaseTest {

    @TempDir
    Path temp;

    @Test
    void roundTripsWindowStateAndHistoryWithoutTouchingUserData() throws Exception {
        ProductIdentity identity = ProductIdentity.load(ProductIdentity.Profile.DEV);
        AppPaths paths = AppPaths.isolated(identity, temp);
        try (SqliteDatabase database = new SqliteDatabase(paths)) {
            database.open();
            database.windowState().save("main", "{\"width\":1440}");
            assertThat(database.windowState().load("main")).contains("1440");
            database.history().save("json", "format", "{\"a\":1}", "{\n  \"a\": 1\n}");
            assertThat(database.history().latest("json", 10)).hasSize(1);
            database.history().save("encode", "URL 编码", "你好 a/b", "%E4%BD%A0%E5%A5%BD%20a%2Fb", "{\"tab\":\"url\"}");
            assertThat(database.history().latest("encode", 1).getFirst().extra()).contains("url");
            database.favorites().save("regex", "手机号", "1[3-9]\\d{9}");
            assertThat(database.favorites().list("regex")).hasSize(1);
            database.favorites().delete(database.favorites().list("regex").getFirst().id());
            assertThat(database.favorites().list("regex")).isEmpty();
            database.drafts().save("json", "{\"text\":\"{}\"}");
            assertThat(database.drafts().load("json")).contains("{}");
            assertThat(Files.readString(paths.productMarker())).contains("next-fx");
        }
    }

    @Test
    void reopensJacksonPrettyPrintedOwnMarker() throws Exception {
        ProductIdentity identity = ProductIdentity.load(ProductIdentity.Profile.RELEASE);
        AppPaths paths = AppPaths.isolated(identity, temp.resolve("release"));
        try (SqliteDatabase database = new SqliteDatabase(paths)) {
            database.open();
        }
        assertThat(Files.readString(paths.productMarker())).contains("\"productId\" : \"next-fx\"");
        try (SqliteDatabase database = new SqliteDatabase(paths)) {
            database.open();
            database.windowState().save("main", "{\"width\":1100}");
            assertThat(database.windowState().load("main")).contains("1100");
        }
    }

    @Test
    void refusesForeignProductMarker() throws Exception {
        ProductIdentity identity = ProductIdentity.load(ProductIdentity.Profile.DEV);
        AppPaths paths = AppPaths.isolated(identity, temp.resolve("foreign"));
        Files.createDirectories(paths.dataRoot());
        Files.writeString(paths.productMarker(), """
                {
                  "productId" : "next-electron",
                  "schema" : 1
                }
                """);
        try (SqliteDatabase database = new SqliteDatabase(paths)) {
            assertThatThrownBy(database::open)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("another product");
        }
    }

    @Test
    void locksSameProfileAndDrainsAcceptedWritesOnClose() throws Exception {
        var identity = ProductIdentity.load(ProductIdentity.Profile.DEV);
        var paths = AppPaths.isolated(identity, temp.resolve("locking"));
        var first = new SqliteDatabase(paths);
        first.open();
        try (var second = new SqliteDatabase(paths)) {
            assertThatThrownBy(second::open).isInstanceOf(SqliteDatabase.ProfileAlreadyInUse.class).hasMessageContaining("already in use");
        }
        var written = first.write(connection -> {
            try (var st = connection.createStatement()) {
                st.execute("INSERT INTO window_state(id,payload,updated_at) VALUES ('test','queued','now')");
            }
            return "ok";
        });
        first.close();
        assertThat(written.get()).isEqualTo("ok");
        try (var reopened = new SqliteDatabase(paths)) {
            reopened.open();
            assertThat(reopened.windowState().load("test")).isEqualTo("queued");
        }
    }

    @Test
    void refusesForeignProfileAndFutureSchemaWithoutChangingMarker() throws Exception {
        var identity = ProductIdentity.load(ProductIdentity.Profile.DEV);
        var paths = AppPaths.isolated(identity, temp.resolve("guard"));
        Files.createDirectories(paths.dataRoot());
        for (String marker : java.util.List.of(
                "{\"productId\":\"next-fx\",\"schema\":4,\"profile\":\"release\"}",
                "{\"productId\":\"next-fx\",\"schema\":999,\"profile\":\"dev\"}")) {
            Files.writeString(paths.productMarker(), marker);
            try (var database = new SqliteDatabase(paths)) {
                assertThatThrownBy(database::open).isInstanceOf(IllegalStateException.class);
            }
            assertThat(Files.readString(paths.productMarker())).isEqualTo(marker);
            assertThat(paths.databaseFile()).doesNotExist();
        }
    }

    @Test
    void migratesHistoryExtraDataFromSchema2() throws Exception {
        ProductIdentity identity = ProductIdentity.load(ProductIdentity.Profile.DEV);
        AppPaths paths = AppPaths.isolated(identity, temp.resolve("schema2"));
        Files.createDirectories(paths.dataRoot());
        try (Connection connection = DriverManager.getConnection("jdbc:sqlite:" + paths.databaseFile());
             Statement statement = connection.createStatement()) {
            statement.execute("CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
            statement.execute("INSERT INTO schema_version(version, applied_at) VALUES (2, '2026-09-09T00:00:00Z')");
            statement.execute("""
                    CREATE TABLE history_entry (
                      id INTEGER PRIMARY KEY AUTOINCREMENT,
                      tool_id TEXT NOT NULL,
                      summary TEXT NOT NULL,
                      input_text TEXT NOT NULL,
                      output_text TEXT NOT NULL,
                      created_at TEXT NOT NULL
                    )
                    """);
        }
        try (SqliteDatabase database = new SqliteDatabase(paths)) {
            database.open();
            database.history().save("encode", "URL 编码", "你好", "%E4%BD%A0", "{\"tab\":\"url\"}");
            assertThat(database.history().latest("encode", 1).getFirst().extra()).contains("url");
        }
    }
    @Test void matchingDraftIdsUseExactLiteralDirectoryAndUnicode()throws Exception{
        var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,temp.resolve("draft-prefix"));
        try(var db=new SqliteDatabase(paths)){
            db.open();
            db.drafts().save("quickNote:folder%🙂","a");
            db.drafts().save("quickNote:folder%🙂/a.md","b");
            db.drafts().save("quickNote:folderX🙂/a.md","c");
            db.drafts().save("quickNote:folder%🙂more/a.md","d");
            assertThat(db.drafts().matchingIds("quickNote:folder%🙂")).containsExactlyInAnyOrder("quickNote:folder%🙂","quickNote:folder%🙂/a.md");
        }
    }
    @Test void vaultTreePreferencesPersistIndependently() {
        var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(id,temp);
        try(var db=new SqliteDatabase(paths)){db.open();var note=new com.rememberber.mootool.nextfx.features.vault.VaultTreePreferences(db.drafts(),"quickNote.library");note.sort=JsonVaultStore.Sort.CREATED;note.collapsed.add("folder");note.hideIgnored=true;note.save();
            var json=new com.rememberber.mootool.nextfx.features.vault.VaultTreePreferences(db.drafts(),"json.library");json.sort=JsonVaultStore.Sort.MODIFIED;json.save();
        }
        try(var db=new SqliteDatabase(paths)){db.open();var note=new com.rememberber.mootool.nextfx.features.vault.VaultTreePreferences(db.drafts(),"quickNote.library");assertThat(note.sort).isEqualTo(JsonVaultStore.Sort.CREATED);assertThat(note.collapsed).containsExactly("folder");assertThat(note.hideIgnored).isTrue();
            var json=new com.rememberber.mootool.nextfx.features.vault.VaultTreePreferences(db.drafts(),"json.library");assertThat(json.sort).isEqualTo(JsonVaultStore.Sort.MODIFIED);assertThat(json.collapsed).isEmpty();assertThat(json.hideIgnored).isFalse();}
    }

    @Test void namedTemplateUpdateIsAtomicAndKindScoped() throws Exception {
        var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,temp.resolve("template-update"));
        try(var db=new SqliteDatabase(paths)){db.open();db.favorites().save("http-template","fixture","old");db.favorites().save("regex","other","untouched");
            long id=db.favorites().list("http-template").getFirst().id(),other=db.favorites().list("regex").getFirst().id();
            assertThat(db.favorites().update(other,"http-template","wrong","bad")).isFalse();assertThat(db.favorites().update(id,"http-template","fixture","new")).isTrue();
            assertThat(db.favorites().list("http-template")).hasSize(1);assertThat(db.favorites().list("http-template").getFirst().value()).isEqualTo("new");assertThat(db.favorites().list("regex").getFirst().value()).isEqualTo("untouched");
        }
    }

}

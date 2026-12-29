package com.rememberber.mootool.nextfx.infrastructure;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class JsonVaultStoreTest {

    @TempDir
    Path temp;

    @Test void refusesChangedVaultAndPreservesExternalContent() throws Exception {
        java.nio.file.Path root=temp.resolve("conflict");
        JsonVaultStore store=new JsonVaultStore(root);String path=store.createFile("","conflict");String original=store.read(path);store.save(path,"{\"external\":true}");
        org.assertj.core.api.Assertions.assertThatThrownBy(()->store.saveIfUnchanged(path,original,"{\"mine\":true}")).isInstanceOf(IllegalStateException.class);
        org.assertj.core.api.Assertions.assertThat(store.read(path)).isEqualTo("{\"external\":true}");store.saveIfUnchanged(path,"{\"external\":true}","{\"mine\":true}");org.assertj.core.api.Assertions.assertThat(store.read(path)).isEqualTo("{\"mine\":true}");
    }

    @Test
    void createsReadsAndRejectsPathEscape() throws Exception {
        JsonVaultStore vault = new JsonVaultStore(temp.resolve("vaults/json"));
        String file = vault.createFile("", "sample");
        assertThat(file).isEqualTo("sample.json");
        vault.save(file, "{\"ok\":true}");
        assertThat(vault.read(file)).isEqualTo("{\"ok\":true}");
        assertThat(vault.list()).extracting(JsonVaultStore.Node::name).contains("sample.json");
        assertThat(Files.exists(temp.resolve("vaults/json/sample.json"))).isTrue();
        assertThatThrownBy(() -> vault.read("../secret.json"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("escapes");
        assertThatThrownBy(() -> vault.createFile("", "a/b"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void foldersStayInsideRoot() {
        JsonVaultStore vault = new JsonVaultStore(temp.resolve("vault"));
        String folder = vault.createFolder("", "notes");
        String nested = vault.createFile(folder, "one.json");
        assertThat(nested).isEqualTo("notes/one.json");
        vault.delete(nested);
        vault.delete(folder);
        assertThat(vault.list()).isEmpty();
    }
    @Test void markdownLibraryAndMoveNoOverwrite() throws Exception {
        JsonVaultStore store=JsonVaultStore.markdown(temp.resolve("markdown"));String a=store.createFile("","one");assertThat(a).isEqualTo("one.md");assertThat(store.read(a)).isEmpty();store.save(a,"# title");String copy=store.copyFile(a,"copy");assertThat(store.read(copy)).isEqualTo("# title");
        assertThatThrownBy(()->store.rename(a,"copy")).isInstanceOf(IllegalArgumentException.class);String folder=store.createFolder("","folder");store.move(a,folder+"/one.md");assertThat(store.read(folder+"/one.md")).isEqualTo("# title");
        Files.writeString(store.root().resolve("other.json"),"{}");assertThat(store.list()).extracting(JsonVaultStore.Node::name).doesNotContain("other.json");
    }
    @Test void rejectsHiddenUnsupportedOrCollidingMoves()throws Exception{
        JsonVaultStore store=new JsonVaultStore(temp.resolve("move"));String file=store.createFile("","one");store.save(file,"{}");
        store.createFolder("","folder");store.createFile("folder","one");Files.createDirectory(store.root().resolve(".git"));
        assertThatThrownBy(()->store.move(file,".git/one.json")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->store.move(file,"folder/one.txt")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->store.move(file,JsonVaultStore.moveDestination(file,"folder"))).isInstanceOf(IllegalArgumentException.class);
        assertThat(store.read(file)).isEqualTo("{}");
        assertThat(store.read("folder/one.json")).isEqualTo("{\n}\n");
    }

    @Test void sortsByNameCreatedAndModifiedWithoutFlatteningTree(){
        var old=java.time.Instant.parse("2020-01-01T00:00:00Z");var newer=old.plusSeconds(100);
        var a=new JsonVaultStore.Node("a.json","a.json",false,old,newer,java.util.List.of());
        var z=new JsonVaultStore.Node("z.json","z.json",false,newer,old,java.util.List.of());
        var children=java.util.List.of(z,a);
        var folder=new JsonVaultStore.Node("folder","folder",true,old,old,children);
        var tree=java.util.List.of(z,a,folder);
        assertThat(JsonVaultStore.sorted(tree,JsonVaultStore.Sort.NAME)).extracting(JsonVaultStore.Node::name).containsExactly("folder","a.json","z.json");
        assertThat(JsonVaultStore.sorted(tree,JsonVaultStore.Sort.MODIFIED)).extracting(JsonVaultStore.Node::name).containsExactly("folder","z.json","a.json");
        assertThat(JsonVaultStore.sorted(tree,JsonVaultStore.Sort.CREATED).getFirst().children()).extracting(JsonVaultStore.Node::name).containsExactly("a.json","z.json");
    }

}

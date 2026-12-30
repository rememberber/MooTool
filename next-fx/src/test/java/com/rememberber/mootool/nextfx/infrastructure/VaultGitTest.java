package com.rememberber.mootool.nextfx.infrastructure;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import static org.assertj.core.api.Assertions.*;
class VaultGitTest {
 @TempDir Path root;
 private void git(Path dir,String... args)throws Exception{gitExpect(dir,0,args);}
 private void gitExpect(Path dir,int code,String... args)throws Exception{
  var cmd=new java.util.ArrayList<>(java.util.List.of("git","-C",dir.toString()));cmd.addAll(java.util.Arrays.asList(args));
  var p=new ProcessBuilder(cmd).redirectErrorStream(true).start();String out=new String(p.getInputStream().readAllBytes());assertThat(p.waitFor()).withFailMessage(out).isEqualTo(code);
 }
 @Test void independentLocalRepositoryCommitDiffAndConfiguredUpstream()throws Exception{
  var local=Files.createDirectory(root.resolve("vault"));var bare=Files.createDirectory(root.resolve("remote"));var service=new VaultGit(local);
  assertThatThrownBy(()->service.perform(VaultGit.Action.STATUS,"")).isInstanceOf(java.io.IOException.class);
  assertThat(service.perform(VaultGit.Action.INIT,"").ok()).isTrue();
  git(local,"config","user.name","Fixture");git(local,"config","user.email","fixture@example.invalid");git(local,"config","commit.gpgsign","false");
  Files.writeString(local.resolve("note.md"),"initial");
  assertThat(service.perform(VaultGit.Action.STATUS,"").output()).contains("note.md");
  assertThat(service.perform(VaultGit.Action.STAGE,"").ok()).isTrue();
  assertThat(service.perform(VaultGit.Action.DIFF,"").output()).contains("+initial");
  assertThat(service.perform(VaultGit.Action.COMMIT,"fixture commit").ok()).isTrue();
  assertThat(service.perform(VaultGit.Action.HISTORY,"").output()).contains("fixture commit");
  git(bare,"init","--bare");git(local,"branch","-M","main");git(local,"remote","add","origin",bare.toString());git(local,"push","-u","origin","main");
  assertThat(service.destination()).isEqualTo("origin / refs/heads/main");
  assertThat(service.perform(VaultGit.Action.PULL,"").ok()).isTrue();
  Files.writeString(local.resolve("note.md"),"next");assertThat(service.perform(VaultGit.Action.STAGE,"").ok()).isTrue();assertThat(service.perform(VaultGit.Action.COMMIT,"next fixture").ok()).isTrue();
  assertThat(service.perform(VaultGit.Action.PUSH,"").ok()).isTrue();
  assertThatThrownBy(()->service.perform(VaultGit.Action.ABORT_MERGE,"")).isInstanceOf(java.io.IOException.class);
  var peer=Files.createDirectory(root.resolve("peer"));git(peer,"clone","--branch","main",bare.toString(),".");
  git(peer,"config","user.name","Fixture");git(peer,"config","user.email","fixture@example.invalid");git(peer,"config","commit.gpgsign","false");
  Files.writeString(peer.resolve("note.md"),"peer change");git(peer,"add",".");git(peer,"commit","-m","peer change");git(peer,"push");
  Files.writeString(local.resolve("note.md"),"local change");assertThat(service.perform(VaultGit.Action.STAGE,"").ok()).isTrue();assertThat(service.perform(VaultGit.Action.COMMIT,"local change").ok()).isTrue();
  // Diverged branches must not create an implicit merge. Preserve separate untracked user text.
  Path separate=local.resolve("local-only.txt");Files.writeString(separate,"untouched draft");
  assertThat(service.perform(VaultGit.Action.PULL,"").ok()).isFalse();
  assertThat(Files.readString(local.resolve("note.md"))).isEqualTo("local change");
  assertThat(Files.readString(separate)).isEqualTo("untouched draft");
  assertThat(local.resolve(".git/MERGE_HEAD")).doesNotExist();
  gitExpect(local,1,"merge","origin/main");
  assertThatThrownBy(()->service.perform(VaultGit.Action.CONTINUE_MERGE,"unsafe")).isInstanceOf(java.io.IOException.class);
  assertThat(service.perform(VaultGit.Action.ABORT_MERGE,"").ok()).isTrue();
  assertThat(Files.readString(local.resolve("note.md"))).isEqualTo("local change");
  assertThat(Files.readString(separate)).isEqualTo("untouched draft");
  gitExpect(local,1,"merge","origin/main");
  Files.writeString(local.resolve("note.md"),"resolved");git(local,"add","note.md");
  assertThat(service.perform(VaultGit.Action.CONTINUE_MERGE,"resolved conflict").ok()).isTrue();
  assertThat(Files.readString(separate)).isEqualTo("untouched draft");
  assertThat(local.resolve(".git/MERGE_HEAD")).doesNotExist();
  Path nested=Files.createDirectory(local.resolve("nested"));assertThatThrownBy(()->new VaultGit(nested).perform(VaultGit.Action.INIT,"")).isInstanceOf(java.io.IOException.class);
 }
 @Test void actualNestedGitIgnoreAndNegation()throws Exception{
  Path dir=Files.createDirectory(root.resolve("ignored"));var service=new VaultGit(dir);assertThat(service.perform(VaultGit.Action.INIT,"").ok()).isTrue();
  Files.writeString(dir.resolve(".gitignore"),"*.json\n!keep.json\ncache/\n");
  Files.writeString(dir.resolve("hide.json"),"{}");Files.writeString(dir.resolve("keep.json"),"{}");Files.createDirectory(dir.resolve("cache"));Files.writeString(dir.resolve("cache/a.json"),"{}");
  assertThat(service.ignoredPaths(java.util.List.of("hide.json","keep.json","cache","cache/a.json"))).containsExactlyInAnyOrder("hide.json","cache","cache/a.json");
  assertThat(service.ignoredPaths(java.util.List.of("keep.json"))).isEmpty();
 }

}

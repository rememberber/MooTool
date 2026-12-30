package com.rememberber.mootool.nextfx.infrastructure;
import com.rememberber.mootool.nextfx.app.ProductIdentity;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.zip.*;
import static org.assertj.core.api.Assertions.*;

class BackupServiceTest {
 @TempDir Path root;
 @Test void realWalSnapshotSelectedScopesAndIndependentRecovery()throws Exception{
  var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);
  var paths=AppPaths.isolated(identity,root.resolve("source"));
  try(var db=new SqliteDatabase(paths)){
   db.open();var service=new BackupService(paths,db);
   db.drafts().save("quickNote","synthetic-live-draft");
   Files.createDirectories(paths.configRoot());Files.writeString(paths.settingsFile(),"{\"language\":\"ja_JP\"}");
   Files.createDirectories(paths.quickNoteVaultRoot().resolve("attachments"));Files.writeString(paths.quickNoteVaultRoot().resolve("笔记.md"),"synthetic note");
   Files.write(paths.quickNoteVaultRoot().resolve("attachments/illustration.png"),new byte[]{1,2,3});
   Files.createDirectories(paths.quickNoteVaultRoot().resolve(".git"));Files.writeString(paths.quickNoteVaultRoot().resolve(".git/config"),"not backed up");
   Files.createDirectories(paths.dataRoot().resolve("images"));Files.write(paths.dataRoot().resolve("images/example.png"),new byte[]{4,5,6});
   Files.createDirectories(paths.cacheRoot());Files.writeString(paths.cacheRoot().resolve("secret.txt"),"not backed up");
   Path safe=root.resolve("default.zip");var defaultPreview=service.create(safe,BackupService.Selection.defaults(),()->false);
   assertThat(defaultPreview.manifest().files()).extracting(BackupService.FileRecord::name).containsExactlyInAnyOrder("config/settings.json","data/vaults/quick-note/笔记.md","data/vaults/quick-note/attachments/illustration.png","data/images/example.png");
   Path archive=root.resolve("full.zip");var preview=service.create(archive,new BackupService.Selection(true,true,true,true),()->false);
   assertThat(preview.manifest().files()).extracting(BackupService.FileRecord::name).contains("data/MooToolNextFX.db").doesNotContain("data/MooToolNextFX.db-wal");
   assertThat(BackupService.inspect(archive,identity,()->false)).isEqualTo(preview);
   db.drafts().save("quickNote","newer-source-draft"); // source continues changing after snapshot
   Path recovered=service.recover(archive,preview,root,()->false);
   assertThat(recovered).isNotEqualTo(paths.dataRoot());var recoveredPaths=AppPaths.isolated(identity,recovered);
   try(var restored=new SqliteDatabase(recoveredPaths)){restored.open();assertThat(restored.drafts().load("quickNote")).isEqualTo("synthetic-live-draft");}
   assertThat(db.drafts().load("quickNote")).isEqualTo("newer-source-draft");
   assertThat(Files.readString(recoveredPaths.quickNoteVaultRoot().resolve("笔记.md"))).isEqualTo("synthetic note");
   assertThat(recoveredPaths.quickNoteVaultRoot().resolve(".git")).doesNotExist();
   assertThatThrownBy(()->service.create(archive,BackupService.Selection.defaults(),()->false)).hasMessage("exists");
   assertThatThrownBy(()->service.create(paths.dataRoot().resolve("bad.zip"),BackupService.Selection.defaults(),()->false)).hasMessage("profile-destination");
   assertThatThrownBy(()->BackupService.inspect(archive,ProductIdentity.load(ProductIdentity.Profile.RELEASE),()->false)).hasMessage("identity-or-schema");
   assertThatThrownBy(()->service.recover(archive,preview,root,()->true)).hasMessage("cancelled");
   assertThat(Files.readString(paths.quickNoteVaultRoot().resolve("笔记.md"))).isEqualTo("synthetic note");
   try(var list=Files.list(root)){assertThat(list.map(p->p.getFileName().toString())).noneMatch(n->n.startsWith(".next-fx-"));}
  }
 }
 @Test void tamperedHashTraversalAndStalePreviewFailClosed()throws Exception{
  var identity=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(identity,root.resolve("source"));
  try(var db=new SqliteDatabase(paths)){
   db.open();Files.createDirectories(paths.configRoot());Files.writeString(paths.settingsFile(),"{}");var service=new BackupService(paths,db);
   var archive=root.resolve("good.zip");var preview=service.create(archive,new BackupService.Selection(true,false,false,false),()->false);
   var changed=root.resolve("changed.zip");write(changed,"config/settings.json","wrong",preview.manifest());
   assertThatThrownBy(()->BackupService.inspect(changed,identity,()->false)).hasMessage("entry");
   var traversal=root.resolve("traversal.zip");
   byte[] bytes="outside".getBytes(StandardCharsets.UTF_8);
   var evil=new BackupService.Manifest(1,ProductIdentity.PRODUCT_ID,identity.profile().name(),identity.version(),4,java.time.Instant.now().toString(),BackupService.Selection.defaults(),List.of(new BackupService.FileRecord("data/vaults/json/../../outside",bytes.length,HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)))));
   write(traversal,"data/vaults/json/../../outside","outside",evil);
   assertThatThrownBy(()->BackupService.inspect(traversal,identity,()->false)).hasMessage("path");
   assertThat(root.resolve("outside")).doesNotExist();
   assertThatThrownBy(()->service.recover(changed,preview,root,()->false)).hasMessage("changed");
  }
 }
 @Test void hostileZipLayoutsAndManifestLimitsNeverPublishRecovery()throws Exception{
  var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(id,root.resolve("source"));
  try(var db=new SqliteDatabase(paths)){
   db.open();Files.createDirectories(paths.configRoot());Files.writeString(paths.settingsFile(),"{}");
   var svc=new BackupService(paths,db);var good=root.resolve("good.zip");var preview=svc.create(good,BackupService.Selection.defaults(),()->false);
   var manifest=preview.manifest();var entry=manifest.files().getFirst();
   var wrongSchema=new BackupService.Manifest(1,manifest.productId(),manifest.profile(),manifest.appVersion(),999,manifest.createdAt(),manifest.selection(),manifest.files());
   var schema=root.resolve("schema.zip");write(schema,entry.name(),"{}",wrongSchema);
   assertThatThrownBy(()->BackupService.inspect(schema,id,()->false)).hasMessage("identity-or-schema");
   var huge=new BackupService.FileRecord(entry.name(),BackupService.MAX_FILE+1,entry.sha256());
   var oversized=new BackupService.Manifest(1,manifest.productId(),manifest.profile(),manifest.appVersion(),manifest.dbSchema(),manifest.createdAt(),manifest.selection(),List.of(huge));
   var large=root.resolve("huge.zip");write(large,entry.name(),"{}",oversized);
   assertThatThrownBy(()->BackupService.inspect(large,id,()->false)).hasMessage("manifest");
   var collision=new BackupService.Manifest(1,manifest.productId(),manifest.profile(),manifest.appVersion(),manifest.dbSchema(),manifest.createdAt(),manifest.selection(),List.of(
     new BackupService.FileRecord("data/vaults/json/A.json",entry.size(),entry.sha256()),new BackupService.FileRecord("data/vaults/json/a.json",entry.size(),entry.sha256())));
   var duplicate=root.resolve("duplicate.zip");write(duplicate,"data/vaults/json/A.json","{}",collision);
   assertThatThrownBy(()->BackupService.inspect(duplicate,id,()->false)).hasMessage("manifest");
   var extra=root.resolve("extra.zip");try(var zip=new ZipOutputStream(Files.newOutputStream(extra))){
    for(String name:List.of(entry.name(),"unreviewed.txt")){zip.putNextEntry(new ZipEntry(name));zip.write("{}".getBytes(StandardCharsets.UTF_8));zip.closeEntry();}
    zip.putNextEntry(new ZipEntry("manifest.json"));zip.write(new ObjectMapper().writeValueAsBytes(manifest));zip.closeEntry();
   }
   assertThatThrownBy(()->BackupService.inspect(extra,id,()->false)).hasMessage("entry");
   byte[] bytes=Files.readAllBytes(good);var truncated=root.resolve("truncated.zip");Files.write(truncated,Arrays.copyOf(bytes,bytes.length-1));
   assertThatThrownBy(()->BackupService.inspect(truncated,id,()->false)).hasMessage("archive");
   assertThatThrownBy(()->svc.recover(extra,preview,root,()->false)).hasMessage("changed");
   try(var files=Files.list(root)){assertThat(files.map(f->f.getFileName().toString())).noneMatch(n->n.startsWith(".next-fx-")||n.startsWith("MooTool-Next-FX-Recovered-"));}
   assertThat(Files.readString(paths.settingsFile())).isEqualTo("{}");
  }
 }
 @Test void linkedSourceFileNotFollowed()throws Exception{
  var id=ProductIdentity.load(ProductIdentity.Profile.DEV);var paths=AppPaths.isolated(id,root.resolve("source"));
  try(var db=new SqliteDatabase(paths)){
   db.open();Files.createDirectories(paths.quickNoteVaultRoot());
   Path outside=root.resolve("private.txt");Files.writeString(outside,"synthetic external");
   Path link=paths.quickNoteVaultRoot().resolve("linked.md");
   try{Files.createSymbolicLink(link,outside);}catch(UnsupportedOperationException|java.io.IOException e){org.junit.jupiter.api.Assumptions.abort("symbolic links unavailable on this platform");}
   var dest=root.resolve("unsafe.zip");
   assertThatThrownBy(()->new BackupService(paths,db).create(dest,BackupService.Selection.defaults(),()->false)).hasMessage("link");
   assertThat(dest).doesNotExist();assertThat(Files.readString(outside)).isEqualTo("synthetic external");
  }
 }
 private static void write(Path path,String name,String text,BackupService.Manifest manifest)throws Exception{
  try(var zip=new ZipOutputStream(Files.newOutputStream(path))){zip.putNextEntry(new ZipEntry(name));zip.write(text.getBytes(StandardCharsets.UTF_8));zip.closeEntry();zip.putNextEntry(new ZipEntry("manifest.json"));zip.write(new ObjectMapper().writeValueAsBytes(manifest));zip.closeEntry();}
 }
}

package com.rememberber.mootool.nextfx.infrastructure;
import com.rememberber.mootool.nextfx.app.ProductIdentity;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.awt.image.BufferedImage;
import static org.assertj.core.api.Assertions.*;
class LocalVaultImporterTest {
 @TempDir Path root;
 @Test void readOnlyExportedNoteImportKeepsFrontmatterAndRecognizedAttachments()throws Exception{
  var paths=AppPaths.isolated(ProductIdentity.load(ProductIdentity.Profile.DEV),root.resolve("profile"));
  Path source=Files.createDirectory(root.resolve("export"));Files.createDirectories(source.resolve("folder/.assets"));Files.createDirectories(source.resolve(".git"));
  String asset="01234567-89ab-4def-8abc-0123456789ab.png",note="---\ntitle: Synthetic\nunknown: unchanged\n---\n![image](.assets/"+asset+")";
  Files.writeString(source.resolve("folder/笔记.md"),note);Files.writeString(source.resolve("plain.txt"),"original text");
  byte[] image=BoundedRaster.png(new BufferedImage(8,8,BufferedImage.TYPE_INT_ARGB));Files.write(source.resolve("folder/.assets/"+asset),image);Files.writeString(source.resolve(".git/config"),"ignored");Files.writeString(source.resolve("unrelated.db"),"ignored");
  var importer=new LocalVaultImporter(paths);var preview=importer.preview(source,LocalVaultImporter.Kind.NOTES,()->false);
  assertThat(preview.items()).hasSize(3);assertThat(preview.skipped()).isEqualTo(2);
  var result=importer.importConfirmed(preview,()->false);assertThat(result.documents()).isEqualTo(2);assertThat(result.attachments()).isEqualTo(1);
  assertThat(Files.readString(result.directory().resolve("folder/笔记.md"))).isEqualTo(note);assertThat(Files.readAllBytes(result.directory().resolve("folder/.assets/"+asset))).isEqualTo(image);
  assertThat(Files.readString(result.directory().resolve("plain.md"))).isEqualTo("original text");assertThat(result.directory().resolve(".git")).doesNotExist();
  assertThat(Files.readString(source.resolve("plain.txt"))).isEqualTo("original text");assertThat(source.resolve("plain.md")).doesNotExist();
  var second=importer.importConfirmed(preview,()->false);assertThat(second.directory()).isNotEqualTo(result.directory());
  Files.writeString(source.resolve("plain.txt"),"changed");assertThatThrownBy(()->importer.importConfirmed(preview,()->false)).hasMessage("changed");
  assertThat(Files.readString(result.directory().resolve("plain.md"))).isEqualTo("original text");
 }
 @Test void explicitJsonImportPreservesDraftAndRejectsCurrentVault()throws Exception{
  var paths=AppPaths.isolated(ProductIdentity.load(ProductIdentity.Profile.DEV),root.resolve("profile"));var source=Files.createDirectory(root.resolve("export-json"));Files.writeString(source.resolve("draft.json"),"{broken draft");
  var importer=new LocalVaultImporter(paths);var p=importer.preview(source,LocalVaultImporter.Kind.JSON,()->false);var result=importer.importConfirmed(p,()->false);assertThat(Files.readString(result.directory().resolve("draft.json"))).isEqualTo("{broken draft");
  assertThatThrownBy(()->importer.preview(paths.jsonVaultRoot(),LocalVaultImporter.Kind.JSON,()->false)).hasMessage("profile-source");
 }
}

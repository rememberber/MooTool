package com.rememberber.mootool.nextfx.features.notes;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.nio.file.*;
import static org.assertj.core.api.Assertions.*;
class NoteAttachmentsTest {
 @TempDir Path temp;
 @Test void validatesBytesAndOnlyResolvesLocalImages() throws Exception {
  Path root=Files.createDirectory(temp.resolve("vault")); Path image=temp.resolve("fixture.png");ImageIO.write(new BufferedImage(3,4,BufferedImage.TYPE_INT_RGB),"png",image.toFile());
  NoteAttachments a=new NoteAttachments(root);String result=a.importImage("note.md",image);assertThat(result).matches("\\.assets/[a-f0-9-]{36}\\.png");assertThat(Files.readAllBytes(a.resolveImage("note.md",result))).isEqualTo(Files.readAllBytes(image));
  assertThatThrownBy(()->a.resolveImage("note.md","https://example.invalid/img.png")).isInstanceOf(IllegalArgumentException.class);
  Path bad=Files.writeString(temp.resolve("bad.png"),"not an image");assertThatThrownBy(()->a.importImage("note.md",bad)).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->a.importImage("../escape.md",image)).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void exactClipboardPixelsAndBounds()throws Exception{
  Path root=Files.createDirectory(temp.resolve("clipboard"));var a=new NoteAttachments(root);
  int[] pixels={0xffff0000,0x8000ff00,0xff0000ff,0x00000000};
  String ref=a.importPixels("note.md",2,2,pixels);var image=ImageIO.read(a.resolveImage("note.md",ref).toFile());
  assertThat(image.getRGB(0,0)).isEqualTo(pixels[0]);assertThat(image.getRGB(1,0)).isEqualTo(pixels[1]);assertThat(image.getRGB(0,1)).isEqualTo(pixels[2]);assertThat(image.getRGB(1,1)).isEqualTo(pixels[3]);
  assertThatThrownBy(()->a.importPixels("note.md",100000,100000,new int[0])).isInstanceOf(IllegalArgumentException.class);
  assertThatThrownBy(()->a.importPixels("note.md",2,2,new int[1])).isInstanceOf(IllegalArgumentException.class);
 }
 @Test void previewUsesBoundedLocalThumbnailAndInertRemoteLink()throws Exception{
  Path root=Files.createDirectory(temp.resolve("preview"));Path img=temp.resolve("large.png");
  ImageIO.write(new BufferedImage(800,600,BufferedImage.TYPE_INT_RGB),"png",img.toFile());
  var a=new NoteAttachments(root);String ref=a.importImage("note.md",img);
  var rows=MarkdownPreview.prepare("# Heading\n| a | b |\n| --- | --- |\n![]("+ref+")\n![](https://example.invalid/never.png)","note.md",a);
  assertThat(rows).hasSize(4);assertThat(rows.get(0).style()).isEqualTo("note-h1");assertThat(rows.get(1).cells()).containsExactly("a","b");
  var thumb=ImageIO.read(new java.io.ByteArrayInputStream(rows.get(2).thumbnail()));assertThat(thumb.getWidth()).isLessThanOrEqualTo(420);assertThat(thumb.getHeight()).isLessThanOrEqualTo(300);
  assertThat(rows.get(3).thumbnail()).isNull();assertThat(rows.get(3).text()).contains("https://example.invalid");
  Files.writeString(a.resolveImage("note.md",ref),"invalid");assertThat(MarkdownPreview.prepare("![]("+ref+")","note.md",a).getFirst().thumbnail()).isNull();
 }
 @Test void inlineFormattingIsInertAndPreservesVisibleLinkTarget(){
  var parts=MarkdownPreview.inline("plain **bold** *emphasis* `code` [link](https://example.invalid)");
  assertThat(parts).extracting(MarkdownPreview.Inline::style).contains("note-inline-bold","note-inline-emphasis","note-inline-code","note-inline-link");
  assertThat(parts.getLast().text()).isEqualTo("link (https://example.invalid)");
 }

 @Test void orphanReviewScansSavedAndRecoveredReferencesWithoutDeleting()throws Exception{
  Path root=Files.createDirectory(temp.resolve("audit"));var a=new NoteAttachments(root);
  String used=a.importPixels("note.md",1,1,new int[]{0xff00ff00});
  String draft=a.importPixels("note.md",1,1,new int[]{0xff0000ff});
  String orphan=a.importPixels("note.md",1,1,new int[]{0xffff0000});
  String fresh=a.importPixels("note.md",1,1,new int[]{0xffffffff});
  var old=java.nio.file.attribute.FileTime.from(java.time.Instant.now().minus(java.time.Duration.ofDays(10)));
  for(String ref:java.util.List.of(used,draft,orphan))Files.setLastModifiedTime(a.resolveImage("note.md",ref),old);
  Files.writeString(root.resolve("note.md"),"![existing]("+used+")");
  var result=a.auditOrphans(java.util.List.of("recovered ![]("+draft+")"),java.time.Instant.now().minus(java.time.Duration.ofDays(7)));
  assertThat(result).extracting(NoteAttachments.Orphan::relativePath).containsExactly(orphan);
  for(String ref:java.util.List.of(used,draft,orphan,fresh))assertThat(a.resolveImage("note.md",ref)).exists();
  try(var huge=java.nio.channels.FileChannel.open(root.resolve("large.md"),StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE)){huge.position(com.rememberber.mootool.nextfx.infrastructure.JsonVaultStore.MAX_BYTES+1L);huge.write(java.nio.ByteBuffer.wrap(new byte[]{1}));}
  assertThatThrownBy(()->a.auditOrphans(java.util.List.of(),java.time.Instant.now())).isInstanceOf(java.io.IOException.class);
 }

 @Test void movesExactAttachmentReferencesAndExportsBundleWithoutOverwrite()throws Exception{
  Path root=Files.createDirectory(temp.resolve("transfer"));Files.createDirectory(root.resolve("destination"));
  var a=new NoteAttachments(root);String ref=a.importPixels("note.md",2,1,new int[]{0xffff0000,0xff00ff00});
  byte[] original=Files.readAllBytes(a.resolveImage("note.md",ref));String body="# note\n![]("+ref+")\n![]("+ref+")";
  a.copyForMove("note.md","destination/note.md",body);
  assertThat(Files.readAllBytes(a.resolveImage("destination/note.md",ref))).isEqualTo(original);
  assertThat(a.resolveImage("note.md",ref)).exists();
  Path bundle=temp.resolve("note.zip");a.exportBundle("destination/note.md",body,bundle);
  try(var zip=new java.util.zip.ZipFile(bundle.toFile())){
   assertThat(zip.size()).isEqualTo(2);assertThat(new String(zip.getInputStream(zip.getEntry("note.md")).readAllBytes(),java.nio.charset.StandardCharsets.UTF_8)).isEqualTo(body);assertThat(zip.getInputStream(zip.getEntry(ref)).readAllBytes()).isEqualTo(original);
  }
  byte[] prior=Files.readAllBytes(bundle);assertThatThrownBy(()->a.exportBundle("destination/note.md",body,bundle)).isInstanceOf(FileAlreadyExistsException.class);assertThat(Files.readAllBytes(bundle)).isEqualTo(prior);
  Files.writeString(a.resolveImage("destination/note.md",ref),"unrelated");assertThatThrownBy(()->a.copyForMove("note.md","destination/another.md",body)).isInstanceOf(FileAlreadyExistsException.class);
  assertThat(Files.readString(a.resolveImage("destination/note.md",ref))).isEqualTo("unrelated");assertThat(Files.readAllBytes(a.resolveImage("note.md",ref))).isEqualTo(original);
  assertThatThrownBy(()->a.copyForMove("note.md","destination/another.md","![](../.assets/not-ours.png)")).isInstanceOf(IllegalArgumentException.class);
 }

 @Test void quarantineRequiresFreshReviewAndRetainsExactRecoverableBytes()throws Exception{
  Path root=Files.createDirectory(temp.resolve("quarantine"));var a=new NoteAttachments(root);
  String ref=a.importPixels("note.md",1,1,new int[]{0xff0a0b0c});Path original=a.resolveImage("note.md",ref);byte[] bytes=Files.readAllBytes(original);
  Files.setLastModifiedTime(original,java.nio.file.attribute.FileTime.from(java.time.Instant.now().minus(java.time.Duration.ofDays(10))));
  var cutoff=java.time.Instant.now().minus(java.time.Duration.ofDays(7));var candidate=a.auditOrphans(java.util.List.of(),cutoff);
  assertThat(candidate).hasSize(1);
  Files.writeString(root.resolve("new.md"),"![]("+ref+")");
  assertThatThrownBy(()->a.quarantine(candidate,java.util.List.of(),cutoff)).isInstanceOf(java.io.IOException.class);assertThat(original).exists();
  Files.delete(root.resolve("new.md"));
  assertThatThrownBy(()->a.quarantine(candidate,java.util.List.of("new draft "+ref),cutoff)).isInstanceOf(java.io.IOException.class);assertThat(original).exists();
  Path batch=a.quarantine(candidate,java.util.List.of(),cutoff);
  assertThat(original).doesNotExist();assertThat(Files.readAllBytes(batch.resolve(ref))).isEqualTo(bytes);assertThat(Files.readString(batch.resolve("manifest.json"))).contains(ref,candidate.getFirst().sha256());
  Files.move(batch.resolve(ref),original);assertThat(Files.readAllBytes(original)).isEqualTo(bytes);
 }

}

package com.rememberber.mootool.nextfx.features.notes;
import com.rememberber.mootool.nextfx.infrastructure.JsonVaultStore;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.assertj.core.api.Assertions.*;
class NoteRecoveredDraftTest{
 @TempDir Path root;
 @Test void unresolvedDraftsAreFailClosed(){
  var vault=JsonVaultStore.markdown(root);
  String path=vault.createFile("","test");
  vault.save(path,"disk");
  assertThat(QuickNoteView.hasUnresolvedDraft("{\"text\":\"draft\",\"baseline\":\"disk\"}",path,vault)).isTrue();
  assertThat(QuickNoteView.hasUnresolvedDraft("{\"text\":\"disk\",\"baseline\":\"old\"}",path,vault)).isFalse();
  assertThat(QuickNoteView.hasUnresolvedDraft("{\"text\":\"old\",\"baseline\":\"old\"}",path,vault)).isFalse();
  assertThat(QuickNoteView.hasUnresolvedDraft("not json",path,vault)).isTrue();
  assertThat(QuickNoteView.hasUnresolvedDraft("{\"text\":\"draft\",\"baseline\":\"disk\"}","missing.md",vault)).isTrue();
 }
}

package com.rememberber.mootool.nextfx.domain.hosts;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import static org.assertj.core.api.Assertions.*;
class HostsEngineTest {
 @TempDir Path root;
 @Test void actualAtomicBackupRestoreOnlySyntheticFile()throws Exception{
  Path host=root.resolve("hosts"),backups=root.resolve("backups");String original="# synthetic\r\n127.0.0.1 localhost\r\n";
  Files.writeString(host,original);
  var snapshot=HostsEngine.read(host);var preview=HostsEngine.preview(snapshot,original+"192.0.2.2 demo.invalid\r\n");
  assertThat(Files.readString(host)).isEqualTo(original);
  var applied=HostsEngine.apply(preview,backups);assertThat(Files.readString(applied.backup())).isEqualTo(original);assertThat(Files.readString(host)).contains("demo.invalid");
  var restore=HostsEngine.restore(HostsEngine.read(host),applied.backup());HostsEngine.apply(restore,backups);assertThat(Files.readString(host)).isEqualTo(original);
 }
 @Test void staleConflictAndInvalidDataNeverMutate()throws Exception{
  Path host=root.resolve("hosts"),backups=root.resolve("backups");Files.writeString(host,"127.0.0.1 localhost\n");
  var baseline=HostsEngine.read(host);
  assertThatThrownBy(()->HostsEngine.preview(baseline,"192.0.2.1 sample.invalid\n192.0.2.2 sample.invalid\n")).hasMessageContaining("conflict");
  assertThatThrownBy(()->HostsEngine.preview(baseline,"999.1.2.3 bad.invalid\n")).hasMessageContaining("line");
  assertThatThrownBy(()->HostsEngine.preview(baseline,"\0")).hasMessage("encoding");
  assertThat(HostsEngine.preview(baseline,"127.0.0.1 localhost\n::1 localhost\n").newRows()).isEqualTo(2);
  var plan=HostsEngine.preview(baseline,"192.0.2.3 demo.invalid\n");Files.writeString(host,"127.0.0.1 changed.invalid\n");
  assertThatThrownBy(()->HostsEngine.apply(plan,backups)).hasMessage("changed");assertThat(Files.readString(host)).contains("changed.invalid");assertThat(backups).doesNotExist();
 }
}

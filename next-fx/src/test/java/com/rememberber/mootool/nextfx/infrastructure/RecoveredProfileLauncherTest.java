package com.rememberber.mootool.nextfx.infrastructure;
import com.rememberber.mootool.nextfx.domain.image.DirectoryIdentity;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import static org.assertj.core.api.Assertions.*;
class RecoveredProfileLauncherTest{
 @TempDir Path root;
 @Test void exactCurrentJarAndRecoveryDirectoryIdentityWithoutExecuting()throws Exception{
  Path bin=Files.createDirectories(root.resolve("fixture/bin")),app=Files.createDirectories(root.resolve("fixture/lib/app"));
  Path launcher=Files.writeString(bin.resolve("MooTool Next FX"),"synthetic-only");launcher.toFile().setExecutable(true);
  Path jar=Files.writeString(app.resolve("mootool-next-fx.jar"),"fixture");Files.writeString(app.resolve("runtime-inventory.json"),"[]");
  if(Files.isExecutable(launcher))assertThat(RecoveredProfileLauncher.verifiedLauncher(launcher,jar)).contains(launcher);
  assertThat(RecoveredProfileLauncher.verifiedLauncher(launcher,Files.writeString(root.resolve("unrelated.jar"),"fixture"))).isEmpty();
  Path recovery=Files.createDirectory(root.resolve("恢复 profile"));var id=DirectoryIdentity.read(recovery);
  assertThat(RecoveredProfileLauncher.command(launcher,recovery,id)).containsExactly(launcher.toString(),"--data-root="+recovery);
  Files.move(recovery,root.resolve("old"));Files.createDirectory(recovery);
  assertThatThrownBy(()->RecoveredProfileLauncher.command(launcher,recovery,id)).hasMessage("changed-recovery");
 }
}

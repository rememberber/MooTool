package com.rememberber.mootool.nextfx.domain.variables;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import static org.assertj.core.api.Assertions.*;
class WindowsEnvRegistryTest {
 @TempDir Path root;
 @Test void syntheticTransportExactPreviewBackupAndOneEntryLimit()throws Exception{
  var state=new AtomicReference<List<WindowsEnvRegistry.Entry>>(List.of(new WindowsEnvRegistry.Entry("Path","%TEST%\\bin",WindowsEnvRegistry.Kind.ExpandString)));
  var registry=new WindowsEnvRegistry(req->{if(req.operation().equals("read"))return state.get();if(!req.before().equals(state.get()))throw new IllegalArgumentException("changed");state.set(req.after());return state.get();});
  var first=registry.read(WindowsEnvRegistry.Scope.USER);
  var next=List.of(new WindowsEnvRegistry.Entry("Path","literal",WindowsEnvRegistry.Kind.ExpandString));
  var saved=registry.apply(WindowsEnvRegistry.preview(first,next),root);
  assertThat(saved.current().entries()).isEqualTo(next);assertThat(saved.backup()).exists();
  assertThatThrownBy(()->registry.apply(WindowsEnvRegistry.preview(first,next),root)).hasMessage("changed");
  var restore=WindowsEnvRegistry.restore(saved.current(),saved.backup());assertThat(registry.apply(restore,root).current().entries()).isEqualTo(first.entries());
  var multi=List.of(new WindowsEnvRegistry.Entry("Path","new",WindowsEnvRegistry.Kind.ExpandString),new WindowsEnvRegistry.Entry("NEW","x",WindowsEnvRegistry.Kind.String));
  assertThatThrownBy(()->registry.apply(WindowsEnvRegistry.preview(first,multi),root)).hasMessage("one-change");
 }
 @Test @EnabledOnOs(OS.WINDOWS) void actualWindowsPrivateFixtureNeverUsesUserOrSystemScope()throws Exception{
  var registry=new WindowsEnvRegistry();String id=UUID.randomUUID().toString().replace("-","");
  try{
   var initial=registry.createFixture(id);
   assertThat(initial.entries()).containsExactly(new WindowsEnvRegistry.Entry("MT_TEST_EXPAND","%MT_LITERAL%",WindowsEnvRegistry.Kind.ExpandString));
   var changed=new ArrayList<>(initial.entries());changed.add(new WindowsEnvRegistry.Entry("MT_NEW","fixture ' $() 中文",WindowsEnvRegistry.Kind.String));
   var saved=registry.apply(WindowsEnvRegistry.preview(initial,changed),root);assertThat(registry.read(WindowsEnvRegistry.Scope.FIXTURE,id)).isEqualTo(saved.current());
   var restored=registry.apply(WindowsEnvRegistry.restore(saved.current(),saved.backup()),root);assertThat(restored.current()).isEqualTo(initial);
  }finally{registry.removeFixture(id);}
 }
}

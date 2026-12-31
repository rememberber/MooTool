package com.rememberber.mootool.next.compose.domain

import com.sun.jna.platform.win32.*
import java.nio.file.Files
import java.util.UUID
import org.junit.Assume.assumeTrue
import kotlin.test.*

class WindowsEnvironmentNativeTest {
 @Test fun actualRegistryPreservesTypesAndRefusesStaleReviewInOnlyRandomFixtureKey(){
  assumeTrue("Windows-only isolated registry fixture",System.getProperty("os.name").lowercase().contains("win"))
  val path="Software\\MooToolComposeSynthetic-${UUID.randomUUID()}"
  val hive=WinReg.HKEY_CURRENT_USER
  val root=Files.createTempDirectory("compose-registry-fixture-")
  val ref=WinReg.HKEYByReference()
  var created=false;var opened=false
  try{
   created=Advapi32Util.registryCreateKey(hive,path);assertTrue(created,"Random fixture must be new")
   Advapi32Util.registrySetExpandableStringValue(hive,path,"SYNTHETIC_PATH","%USERPROFILE%\\synthetic")
   Advapi32Util.registrySetStringValue(hive,path,"SYNTHETIC_TEXT","中文\nfixture")
   Advapi32Util.registrySetIntValue(hive,path,"NON_TEXT",42)
   assertEquals(WinError.ERROR_SUCCESS,Advapi32.INSTANCE.RegOpenKeyEx(hive,path,0,WinNT.KEY_QUERY_VALUE or WinNT.KEY_SET_VALUE,ref));opened=true
   val cfg=EnvStoreConfig(root.resolve("user"),root.resolve("sys"),root.resolve("backups"),root.resolve("profile"),false,false,false,OsFamily.Windows)
   val reviewed=WindowsEnvironment.entries(ref.value)
   assertEquals(2,reviewed.size);assertEquals(WinNT.REG_EXPAND_SZ,reviewed.first{it.key=="SYNTHETIC_PATH"}.registryType)
   assertEquals("%USERPROFILE%\\synthetic",reviewed.first{it.key=="SYNTHETIC_PATH"}.value)
   val backup=WindowsEnvironment.writeHandle(ref.value,cfg,EnvPersistScope.User,"synthetic_path","%TEMP%\\synthetic",reviewed)
   assertNotNull(backup);assertTrue(Files.isRegularFile(backup));val updated=WindowsEnvironment.entries(ref.value)
   assertEquals(WinNT.REG_EXPAND_SZ,updated.first{it.key=="SYNTHETIC_PATH"}.registryType)
   assertEquals("%TEMP%\\synthetic",updated.first{it.key=="SYNTHETIC_PATH"}.value)
   assertEquals(EnvErrorCode.CONFLICT,assertFailsWith<EnvException>{WindowsEnvironment.writeHandle(ref.value,cfg,EnvPersistScope.User,"SYNTHETIC_TEXT","stale",reviewed)}.code)
   assertEquals(EnvErrorCode.CONFLICT,assertFailsWith<EnvException>{WindowsEnvironment.writeHandle(ref.value,cfg,EnvPersistScope.User,"NON_TEXT","refused",updated)}.code)
   assertEquals(42,Advapi32Util.registryGetIntValue(hive,path,"NON_TEXT"))
   assertNotNull(WindowsEnvironment.writeHandle(ref.value,cfg,EnvPersistScope.User,"synthetic_text",null,updated))
   assertEquals(listOf("SYNTHETIC_PATH"),WindowsEnvironment.entries(ref.value).map{it.key})
  }finally{
   if(opened)Advapi32.INSTANCE.RegCloseKey(ref.value)
   if(created)Advapi32Util.registryDeleteKey(hive,path)
   root.toFile().deleteRecursively()
  }
 }
}

package com.luoboduner.moo.tool.util;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.sql.*;
import java.util.*;
import java.util.zip.*;
import static org.junit.jupiter.api.Assertions.*;

class DataBackupServiceTest {
 @TempDir Path root;
 @Test void consistentWalBackupAndStagedRestoreWithRollback()throws Exception{
  Path db=root.resolve("MooTool.db"), config=root.resolve("config/config.setting"),archive=root.resolve("archive.zip");
  Files.createDirectories(config.getParent());Files.writeString(config,"[func.advanced]\ndbFilePath=/fake/old\n");
  try(Connection c=DriverManager.getConnection("jdbc:sqlite:"+db);Statement s=c.createStatement()){
   s.execute("PRAGMA journal_mode=WAL");s.execute("CREATE TABLE t_quick_note(n TEXT)");s.execute("CREATE TABLE t_host(n TEXT)");s.execute("CREATE TABLE t_func_content(n TEXT)");s.execute("INSERT INTO t_quick_note VALUES('committed')");
   DataBackupService.create(archive,db,config,true,true);
   s.execute("UPDATE t_quick_note SET n='later'");
  }
  try(var preview=DataBackupService.inspect(archive,root)){assertEquals(Set.of("MooTool.db","config.setting"),preview.entries());DataBackupService.stage(preview,root,db,preview.entries());}
  DataBackupService.applyPendingRestore(root);
  assertEquals("committed",query(db));assertTrue(Files.readString(config).contains(root.toString()));assertFalse(Files.exists(root.resolve("pending-restore")));
  try(var files=Files.list(root)){Path rollback=files.filter(p->p.getFileName().toString().startsWith("restore-rollback-")).findFirst().orElseThrow();assertEquals("later",query(rollback.resolve("MooTool.db")));}
 }
 @Test void vaultRecoveryCreatesSeparateCopyWithoutGitOrActiveOverwrite()throws Exception{
  Path vault=root.resolve("active-vault");Files.createDirectories(vault.resolve("sub"));Files.writeString(vault.resolve("sub/note.md"),"old");Files.createDirectories(vault.resolve(".git"));Files.writeString(vault.resolve(".git/config"),"private metadata");
  Path archive=root.resolve("vault.zip");DataBackupService.create(archive,root.resolve("MooTool.db"),root.resolve("config.setting"),false,false,Map.of("quick-note-vault",vault));
  Files.writeString(vault.resolve("sub/note.md"),"new");try(var preview=DataBackupService.inspect(archive,root)){assertEquals(Set.of("quick-note-vault"),preview.entries());DataBackupService.stage(preview,root,root.resolve("MooTool.db"),preview.entries());}
  DataBackupService.applyPendingRestore(root);assertEquals("new",Files.readString(vault.resolve("sub/note.md")));
  try(var files=Files.list(root)){Path recovered=files.filter(p->p.getFileName().toString().startsWith("recovered-vaults-")).findFirst().orElseThrow();assertEquals("old",Files.readString(recovered.resolve("quick-note-vault/sub/note.md")));assertFalse(Files.exists(recovered.resolve("quick-note-vault/.git")));}
 }
 @Test void rejectsPathTraversalAndCorruptBackup()throws Exception{
  Path archive=root.resolve("bad.zip");try(ZipOutputStream out=new ZipOutputStream(Files.newOutputStream(archive))){out.putNextEntry(new ZipEntry("../escape"));out.write(1);out.closeEntry();}
  assertThrows(Exception.class,()->DataBackupService.inspect(archive,root));assertFalse(Files.exists(root.getParent().resolve("escape")));
 }
 @Test void hostsConflictAndRollbackAreIsolated()throws Exception{
  var state=new java.util.concurrent.atomic.AtomicReference<>("old");Path backup=HostFileUtil.applyReviewed("old","new",state::get,state::set,root);
  assertEquals("old",Files.readString(backup));assertEquals("new",state.get());
  assertThrows(IllegalStateException.class,()->HostFileUtil.applyReviewed("old","unexpected",state::get,state::set,root));
  assertThrows(Exception.class,()->HostFileUtil.applyReviewed("new","broken",state::get,value->{state.set(value);if(value.equals("broken"))throw new java.io.IOException("fixture");},root));assertEquals("new",state.get());
 }
 @Test void sensitiveValueDisplayAndRedactedExport(){assertEquals("••••••••",EnvironmentVariableService.display("API_TOKEN","fixture",false));assertEquals("fixture",EnvironmentVariableService.display("API_TOKEN","fixture",true));assertEquals("PATH=[REDACTED]",EnvironmentVariableService.redactedExport("PATH"));}
 private String query(Path db)throws Exception {try(Connection c=DriverManager.getConnection("jdbc:sqlite:"+db);Statement s=c.createStatement();ResultSet r=s.executeQuery("SELECT n FROM t_quick_note")){assertTrue(r.next());return r.getString(1);}}
}

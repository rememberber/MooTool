package com.rememberber.mootool.nextfx.domain.board;

import com.sun.jna.platform.win32.Kernel32;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;

/** Reference counted, fail-closed display-only inhibitor. Owner sessions never release another owner's lease. */
public final class DisplayWake implements AutoCloseable {
 @FunctionalInterface public interface Inhibitor { AutoCloseable open() throws Exception; }
 private final Inhibitor provider;
 private final Set<UUID> holders=new HashSet<>();
 private AutoCloseable active;
 public DisplayWake(Inhibitor provider){this.provider=provider;}
 public DisplayWake(){this(DisplayWake::openSystem);}
 public synchronized boolean acquire(UUID owner){
  Objects.requireNonNull(owner);if(holders.contains(owner))return true;
  if(active==null){try{active=Objects.requireNonNull(provider.open());}catch(Exception|LinkageError e){return false;}}
  holders.add(owner);return true;
 }
 public synchronized void release(UUID owner){if(!holders.remove(owner)||!holders.isEmpty())return;closeActive();}
 private void closeActive(){var old=active;active=null;if(old!=null)try{old.close();}catch(Exception ignored){}}
 @Override public synchronized void close(){holders.clear();closeActive();}
 private static AutoCloseable openSystem()throws Exception{
  String os=System.getProperty("os.name","").toLowerCase(Locale.ROOT);
  if(os.contains("win"))return windows();
  List<String> argv;
  if(os.contains("mac"))argv=List.of("/usr/bin/caffeinate","-d","-w",Long.toString(ProcessHandle.current().pid()));
  else if(os.contains("linux"))argv=List.of("/usr/bin/systemd-inhibit","--what=idle","--mode=block","--who=MooTool Next FX","--why=Local display presentation","/usr/bin/sleep","infinity");
  else throw new IllegalArgumentException("unsupported");
  if(!Files.isExecutable(Path.of(argv.getFirst())))throw new IllegalArgumentException("unsupported");
  var process=new ProcessBuilder(argv).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
  process.getOutputStream().close();
  try{
   if(process.waitFor(400,TimeUnit.MILLISECONDS))throw new IllegalArgumentException("inhibitor");
  }catch(InterruptedException e){process.destroyForcibly();Thread.currentThread().interrupt();throw e;}
  return ()->{process.descendants().forEach(ProcessHandle::destroyForcibly);process.destroy();if(!process.waitFor(1,TimeUnit.SECONDS))process.destroyForcibly();};
 }
 private static AutoCloseable windows()throws Exception{
  final int continuous=0x80000000,display=0x00000002;
  var ready=new CompletableFuture<Boolean>();var stop=new CountDownLatch(1);
  Thread worker=Thread.ofPlatform().daemon(true).name("next-fx-display-inhibitor").start(()->{
   boolean held=false;
   try{held=Kernel32.INSTANCE.SetThreadExecutionState(continuous|display)!=0;ready.complete(held);if(held)stop.await();}
   catch(Exception|LinkageError e){ready.complete(false);}
   finally{if(held)Kernel32.INSTANCE.SetThreadExecutionState(continuous);}
  });
  try{if(!ready.get(3,TimeUnit.SECONDS)){stop.countDown();throw new IllegalArgumentException("inhibitor");}}
  catch(Exception e){stop.countDown();throw e;}
  return ()->{stop.countDown();worker.join(1000);};
 }
}

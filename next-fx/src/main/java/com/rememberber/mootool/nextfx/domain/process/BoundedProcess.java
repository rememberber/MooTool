package com.rememberber.mootool.nextfx.domain.process;

import java.io.*;
import java.nio.file.Path;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.concurrent.atomic.AtomicBoolean;

/** argv-only subprocess, private input, bounded combined output, hard deadline and owned process cleanup. */
public final class BoundedProcess {
    private BoundedProcess(){}
    public record Result(byte[] output,int exitCode,boolean truncated,long elapsedMillis){}
    public static Result run(List<String> argv,Path cwd,byte[] stdin,Duration timeout,int maxBytes,BooleanSupplier cancelled)throws IOException {
        if(argv==null||argv.isEmpty()||!Path.of(argv.getFirst()).isAbsolute()||stdin.length>1024*1024||maxBytes<1||maxBytes>2*1024*1024||timeout.isNegative()||timeout.isZero()||timeout.compareTo(Duration.ofMinutes(2))>0)throw new IllegalArgumentException("invalid");
        if(cancelled.getAsBoolean())throw new IllegalArgumentException("cancelled");
        return run(argv,cwd,stdin,timeout,maxBytes,cancelled,Map.of());
    }
    public static Result run(List<String> argv,Path cwd,byte[] stdin,Duration timeout,int maxBytes,BooleanSupplier cancelled,Map<String,String> environment)throws IOException {
        return run(argv,cwd,stdin,timeout,maxBytes,cancelled,environment,chunk->{});
    }
    public static Result run(List<String> argv,Path cwd,byte[] stdin,Duration timeout,int maxBytes,BooleanSupplier cancelled,Map<String,String> environment,Consumer<byte[]> output)throws IOException {
        return execute(argv,cwd,stdin,timeout,maxBytes,cancelled,environment,output,true);
    }
    /** Machine-readable stdout only. Fixed trusted helper diagnostics are discarded, never parsed or persisted. */
    public static Result runProtocol(List<String> argv,Path cwd,byte[] stdin,Duration timeout,int maxBytes,BooleanSupplier cancelled)throws IOException {
        return execute(argv,cwd,stdin,timeout,maxBytes,cancelled,Map.of(),chunk->{},false);
    }
    private static Result execute(List<String> argv,Path cwd,byte[] stdin,Duration timeout,int maxBytes,BooleanSupplier cancelled,Map<String,String> environment,Consumer<byte[]> output,boolean mergeErrors)throws IOException {
        if(argv==null||argv.isEmpty()||!Path.of(argv.getFirst()).isAbsolute()||stdin.length>1024*1024||maxBytes<1||maxBytes>2*1024*1024||timeout.isNegative()||timeout.isZero()||timeout.compareTo(Duration.ofMinutes(2))>0)throw new IllegalArgumentException("invalid");
        if(cancelled.getAsBoolean())throw new IllegalArgumentException("cancelled");
        long start=System.nanoTime(),deadline=start+timeout.toNanos();
        var builder=new ProcessBuilder(List.copyOf(argv)).redirectErrorStream(mergeErrors);
        if(!mergeErrors)builder.redirectError(ProcessBuilder.Redirect.DISCARD);
        if(cwd!=null)builder.directory(cwd.toFile());
        builder.environment().putAll(environment);
        Process child=builder.start();
        Set<ProcessHandle> observed=ConcurrentHashMap.newKeySet();
        AtomicBoolean limit=new AtomicBoolean();
        ExecutorService io=Executors.newVirtualThreadPerTaskExecutor();
        record Captured(byte[] data,boolean truncated){}
        Future<Captured> reader=io.submit(()->{
            try(InputStream stream=child.getInputStream()){
                ByteArrayOutputStream collected=new ByteArrayOutputStream(Math.min(maxBytes,8192));byte[] buffer=new byte[8192];boolean truncated=false;
                for(;;){int n=stream.read(buffer,0,Math.min(buffer.length,maxBytes-collected.size()+1));if(n<0)break;
                    int keep=Math.min(n,maxBytes-collected.size());if(keep>0){collected.write(buffer,0,keep);output.accept(Arrays.copyOf(buffer,keep));}
                    if(keep<n){truncated=true;limit.set(true);break;}
                }
                return new Captured(collected.toByteArray(),truncated);
            }
        });
        Future<?> writer=io.submit(()->{try(OutputStream stream=child.getOutputStream()){stream.write(stdin);}catch(IOException e){if(child.isAlive())throw new UncheckedIOException(e);}});
        try{
            while(child.isAlive()){
                if(!remember(child,observed))throw new IllegalArgumentException("process-limit");
                if(limit.get()){terminate(child,observed);break;}
                if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");
                if(System.nanoTime()>deadline)throw new IllegalArgumentException("timeout");
                child.waitFor(15,TimeUnit.MILLISECONDS);
            }
            if(child.isAlive()&&!child.waitFor(500,TimeUnit.MILLISECONDS))throw new IllegalArgumentException("timeout");
            // Clean up observed descendants even if their parent exited. Best effort, not a sandbox.
            terminate(child,observed);
            if(cancelled.getAsBoolean())throw new IllegalArgumentException("cancelled");
            long left=Math.max(1,deadline-System.nanoTime());
            Captured capture=reader.get(left,TimeUnit.NANOSECONDS);
            if(!capture.truncated())writer.get(Math.max(1,deadline-System.nanoTime()),TimeUnit.NANOSECONDS);
            return new Result(capture.data(),child.exitValue(),capture.truncated(),TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start));
        }catch(InterruptedException e){Thread.currentThread().interrupt();throw new IllegalArgumentException("cancelled");}
        catch(TimeoutException e){throw new IllegalArgumentException("timeout");}
        catch(ExecutionException e){throw new IOException("process-io",e.getCause());}
        finally{terminate(child,observed);reader.cancel(true);writer.cancel(true);try{child.getInputStream().close();child.getOutputStream().close();}catch(IOException ignored){}io.shutdownNow();}
    }
    private static boolean remember(Process process,Set<ProcessHandle> observed){
        try{for(var h:process.descendants().limit(1025).toList()){if(observed.size()>=1024&&!observed.contains(h))return false;observed.add(h);}
            for(var p:List.copyOf(observed))if(p.isAlive())for(var h:p.descendants().limit(1025).toList()){if(observed.size()>=1024&&!observed.contains(h))return false;observed.add(h);}
        }catch(RuntimeException ignored){}return true;
    }
    private static void terminate(Process process,Set<ProcessHandle> observed){remember(process,observed);for(var h:observed){try{if(h.isAlive())h.destroyForcibly();}catch(RuntimeException ignored){}}if(process.isAlive())process.destroyForcibly();}
}

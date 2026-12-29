package com.rememberber.mootool.nextfx.infrastructure;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;

/** Explicit Git operations in an exact, independent vault root. No shell, automatic network or reset. */
public final class VaultGit {
    public static final int MAX_OUTPUT=512*1024;
    public enum Action { STATUS, DIFF, HISTORY, INIT, STAGE, COMMIT, PULL, PUSH, ABORT_MERGE, CONTINUE_MERGE }
    public record Result(int code,String output,boolean truncated){public boolean ok(){return code==0;}}
    private final Path root;
    public VaultGit(Path root){this.root=root.toAbsolutePath().normalize();}
    private boolean repo()throws IOException{
        Path git=root.resolve(".git");if(!Files.isDirectory(git,LinkOption.NOFOLLOW_LINKS)||Files.isSymbolicLink(git))return false;
        var check=run(Duration.ofSeconds(8),"rev-parse","--show-toplevel");
        return check.ok()&&Path.of(check.output().strip()).toRealPath().equals(root.toRealPath());
    }
    public Result perform(Action action,String argument)throws IOException{
        Files.createDirectories(root);if(Files.isSymbolicLink(root))throw new IOException("Vault root must not be a symlink");
        boolean isRepo=repo();
        if(action==Action.INIT){
            if(isRepo)return new Result(0,"Vault is already a Git repository.",false);
            if(Files.exists(root.resolve(".git"),LinkOption.NOFOLLOW_LINKS))throw new IOException("Unsupported .git entry; use an independent repository");
            if(run(Duration.ofSeconds(8),"rev-parse","--show-toplevel").ok())throw new IOException("Vault is inside another repository");
            return run(Duration.ofSeconds(12),"init");
        }
        if(!isRepo)throw new IOException("This vault is not an independent Git repository");
        return switch(action){
            case STATUS->run(Duration.ofSeconds(12),"status","--short","--branch");
            case DIFF->combinedDiff();
            case HISTORY->run(Duration.ofSeconds(12),"log","-30","--date=iso-strict","--format=%h %ad %s");
            case STAGE->run(Duration.ofSeconds(20),"add","-A","--",".");
            case COMMIT->commit(argument);
            case PULL->{var upstream=upstream();yield run(Duration.ofSeconds(60),"pull","--ff-only","--no-rebase","--",upstream[0],upstream[1]);}
            case PUSH->{var upstream=upstream();yield run(Duration.ofSeconds(60),"push","--",upstream[0],"HEAD:"+upstream[1]);}
            case ABORT_MERGE->{requireMerge();yield run(Duration.ofSeconds(20),"merge","--abort");}
            case CONTINUE_MERGE->{requireMerge();var conflicts=run(Duration.ofSeconds(10),"diff","--name-only","--diff-filter=U");if(!conflicts.ok()||!conflicts.output().isBlank())throw new IOException("Resolve and stage conflicts before continuing");yield commit(argument);}
            default->throw new IllegalArgumentException();
        };
    }
    private String[] upstream()throws IOException{
        var branch=run(Duration.ofSeconds(8),"symbolic-ref","--quiet","--short","HEAD");
        if(!branch.ok())throw new IOException("Select a local branch first");
        String name=branch.output().strip();
        var remote=run(Duration.ofSeconds(8),"config","--get","branch."+name+".remote");
        var merge=run(Duration.ofSeconds(8),"config","--get","branch."+name+".merge");
        if(!remote.ok()||!merge.ok())throw new IOException("Configure the current branch upstream first");
        String target=remote.output().strip(),ref=merge.output().strip();
        if(target.isBlank()||target.startsWith("-")||target.contains("\n")||target.equals(".")||!ref.startsWith("refs/heads/")||
            !run(Duration.ofSeconds(8),"check-ref-format",ref).ok()||
            !run(Duration.ofSeconds(8),"remote","get-url","--",target).ok())
            throw new IOException("Invalid or unsupported upstream");
        return new String[]{target,ref};
    }
    /** Local configuration only. Never shows a URL that may contain credentials. */
    public String destination()throws IOException{
        if(!repo())throw new IOException("This vault is not an independent Git repository");
        var upstream=upstream();
        return upstream[0]+" / "+upstream[1];
    }
    private void requireMerge()throws IOException{if(!Files.isRegularFile(root.resolve(".git/MERGE_HEAD"),LinkOption.NOFOLLOW_LINKS))throw new IOException("No merge is active");}
    private Result commit(String message)throws IOException{
        if(message==null||message.isBlank()||message.length()>2048||message.indexOf('\0')>=0)throw new IllegalArgumentException("Invalid commit message");
        return run(Duration.ofSeconds(30),"commit","-m",message);
    }
    private Result combinedDiff()throws IOException{
        var a=run(Duration.ofSeconds(12),"diff","--no-ext-diff","--no-textconv");
        var b=run(Duration.ofSeconds(12),"diff","--cached","--no-ext-diff","--no-textconv");
        String result="Working tree\n"+a.output()+"\nStaged\n"+b.output();boolean truncated=a.truncated()||b.truncated()||result.length()>MAX_OUTPUT;
        return new Result(a.ok()?b.code():a.code(),result.substring(0,Math.min(MAX_OUTPUT,result.length())),truncated);
    }
    /** Read-only exact Git ignore semantics, including nested rules and negation. */
    public Set<String> ignoredPaths(List<String> paths)throws IOException{
        if(paths.isEmpty())return Set.of();
        if(!repo())throw new IOException("Independent Git repository required");
        var unique=new LinkedHashSet<String>(paths);var input=new ByteArrayOutputStream();
        for(String path:unique){
            if(path.indexOf('\0')>=0||path.isBlank())throw new IOException("Invalid Git paths");
            input.write(path.getBytes(StandardCharsets.UTF_8));input.write(0);
            if(input.size()>MAX_OUTPUT)throw new IOException("Git ignore input limit");
        }
        var result=runWithInput(Duration.ofSeconds(12),input.toByteArray(),"check-ignore","--no-index","-z","--stdin");
        if(result.truncated()||(result.code()!=0&&result.code()!=1))throw new IOException("Git ignore lookup failed");
        Set<String> ignored=new HashSet<>();
        if(result.ok())for(String path:result.output().split("\u0000",-1)){
            if(path.isEmpty())continue;if(!unique.contains(path))throw new IOException("Unexpected Git ignore path");ignored.add(path);
        }
        return Set.copyOf(ignored);
    }
    private Result run(Duration timeout,String... args)throws IOException{return runWithInput(timeout,null,args);}
    private Result runWithInput(Duration timeout,byte[] data,String... args)throws IOException{
        List<String> command=new ArrayList<>(List.of("git","--no-pager","-c","core.fsmonitor=false","-c","color.ui=false","-C",root.toString()));command.addAll(Arrays.asList(args));
        ProcessBuilder pb=new ProcessBuilder(command).redirectErrorStream(true);
        // Do not inherit alternate repository/index destinations or interactive credential prompts.
        for(String name:new ArrayList<>(pb.environment().keySet()))if(name.startsWith("GIT_"))pb.environment().remove(name);
        pb.environment().put("GIT_TERMINAL_PROMPT","0");pb.environment().put("GIT_PAGER","cat");pb.environment().put("GCM_INTERACTIVE","Never");
        Process process=pb.start();
        FutureTask<Void> write=new FutureTask<>(()->{try(var stdin=process.getOutputStream()){if(data!=null)stdin.write(data);}return null;});
        Thread writer=Thread.ofVirtual().start(write);
        java.util.concurrent.atomic.AtomicBoolean truncated=new java.util.concurrent.atomic.AtomicBoolean();
        FutureTask<byte[]> read=new FutureTask<>(()->{try(var input=process.getInputStream();var out=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192];for(int n;(n=input.read(buf))!=-1;){int remaining=MAX_OUTPUT-out.size();if(remaining<n)truncated.set(true);if(remaining>0)out.write(buf,0,Math.min(remaining,n));}return out.toByteArray();}});
        Thread reader=Thread.ofVirtual().start(read);
        try{
            if(!process.waitFor(timeout.toMillis(),TimeUnit.MILLISECONDS)){stop(process);throw new IOException("Git operation timed out");}
            write.get(5,TimeUnit.SECONDS);byte[] output=read.get(5,TimeUnit.SECONDS);return new Result(process.exitValue(),new String(output,StandardCharsets.UTF_8),truncated.get());
        }catch(InterruptedException e){Thread.currentThread().interrupt();stop(process);throw new IOException("Git operation canceled",e);}
        catch(ExecutionException|TimeoutException e){stop(process);throw new IOException("Git output unavailable",e);}
        finally{if(process.isAlive())stop(process);reader.interrupt();writer.interrupt();}
    }
    private static void stop(Process p){p.descendants().forEach(ProcessHandle::destroy);p.destroy();if(p.isAlive()){p.descendants().forEach(ProcessHandle::destroyForcibly);p.destroyForcibly();}}
}

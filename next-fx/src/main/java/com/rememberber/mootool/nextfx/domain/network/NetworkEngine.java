package com.rememberber.mootool.nextfx.domain.network;

import com.rememberber.mootool.nextfx.domain.process.BoundedProcess;
import java.net.*;
import java.nio.file.*;
import java.nio.charset.*;
import java.io.*;
import java.time.Duration;
import java.util.*;
import java.util.function.BooleanSupplier;

public final class NetworkEngine {
    private NetworkEngine(){}
    public enum Kind { DNS, PING, WHOIS }
    public record Result(String text,int exitCode,boolean truncated,long millis){}
    public static long ipv4ToLong(String address){
        if(address==null||address.length()>15)throw new IllegalArgumentException("ipv4");
        String[] parts=address.split("\\.",-1);if(parts.length!=4)throw new IllegalArgumentException("ipv4");
        long value=0;for(String p:parts){if(!p.matches("0|[1-9][0-9]{0,2}"))throw new IllegalArgumentException("ipv4");int n=Integer.parseInt(p);if(n>255)throw new IllegalArgumentException("ipv4");value=(value<<8)|n;}return value;
    }
    public static String longToIpv4(String input){
        if(input==null||!input.matches("0|[1-9][0-9]{0,9}"))throw new IllegalArgumentException("ipv4");
        long value=Long.parseLong(input);if(value>0xffffffffL)throw new IllegalArgumentException("ipv4");
        return (value>>>24)+"."+((value>>>16)&255)+"."+((value>>>8)&255)+"."+(value&255);
    }
    public static String host(String raw){
        if(raw==null||raw.isBlank()||raw.length()>253||!raw.equals(raw.strip())||raw.startsWith("-"))throw new IllegalArgumentException("host");
        if(raw.indexOf(':')>=0){
            if(!raw.matches("[0-9a-fA-F:.]+"))throw new IllegalArgumentException("host");
            try{InetAddress.ofLiteral(raw);return raw;}catch(IllegalArgumentException e){throw new IllegalArgumentException("host");}
        }
        if(raw.matches("[0-9.]+")){ipv4ToLong(raw);return raw;}
        if(raw.chars().anyMatch(c->Character.isWhitespace(c)||Character.isISOControl(c)))throw new IllegalArgumentException("host");
        try{
            String ascii=IDN.toASCII(raw,IDN.USE_STD3_ASCII_RULES);if(ascii.length()>253||ascii.startsWith("-")||ascii.isBlank())throw new IllegalArgumentException("host");
            String name=ascii.endsWith(".")?ascii.substring(0,ascii.length()-1):ascii;
            for(String part:name.split("\\.",-1))if(!part.matches("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"))throw new IllegalArgumentException("host");
            return ascii;
        }catch(IllegalArgumentException e){throw new IllegalArgumentException("host");}
    }
    public static String localAddresses(){
        try{StringBuilder result=new StringBuilder();int count=0;
            var interfaces=NetworkInterface.getNetworkInterfaces();if(interfaces==null)return "";
            for(var i:Collections.list(interfaces)){
                if(++count>256)break;
                for(var addr:Collections.list(i.getInetAddresses())){
                    if(result.length()>65536)throw new IllegalArgumentException("limit");
                    result.append(i.getName()).append(i.isUp()?" [up]":" [down]").append("  ").append(addr.getHostAddress()).append('\n');
                }
            }return result.toString();
        }catch(SocketException e){throw new IllegalArgumentException("network");}
    }
    public static Result execute(Kind kind,String input,BooleanSupplier cancelled)throws IOException{return execute(kind,input,cancelled,chunk->{});}
    public static Result execute(Kind kind,String input,BooleanSupplier cancelled,java.util.function.Consumer<String> update)throws IOException{
        String host=host(input);List<String> argv;byte[] stdin=new byte[0];Charset charset=StandardCharsets.UTF_8;
        String os=System.getProperty("os.name","").toLowerCase(Locale.ROOT);
        if(kind==Kind.DNS){
            String java=Path.of(System.getProperty("java.home"),"bin",os.contains("win")?"java.exe":"java").toAbsolutePath().toString();
            argv=List.of(java,"-Xmx48m","-cp",System.getProperty("java.class.path"),NetworkDnsWorker.class.getName());var buffer=new ByteArrayOutputStream();try(var writer=new DataOutputStream(buffer)){writer.writeUTF(host);}stdin=buffer.toByteArray();
        }else if(kind==Kind.PING){
            if(os.contains("win")){String root=System.getenv("SystemRoot");if(root==null)throw new IllegalArgumentException("unavailable");Path exe=Path.of(root,"System32","ping.exe");available(exe);argv=List.of(exe.toString(),"-n","4","-w","1000",host);}
            else if(os.contains("mac")){Path exe=Path.of(host.contains(":")?"/sbin/ping6":"/sbin/ping");available(exe);argv=List.of(exe.toString(),"-c","4","-W","1000",host);}
            else{Path exe=find("/usr/bin/ping","/bin/ping");argv=host.contains(":")?List.of(exe.toString(),"-6","-c","4","-W","1",host):List.of(exe.toString(),"-c","4","-W","1",host);}
        }else{Path exe=find("/usr/bin/whois","/bin/whois");argv=List.of(exe.toString(),host);}
        if(kind!=Kind.DNS){try{charset=Charset.forName(System.getProperty("native.encoding","UTF-8"));}catch(Exception ignored){}}
        Charset decoding=charset;var preview=new ByteArrayOutputStream();
        var result=BoundedProcess.run(argv,null,stdin,Duration.ofSeconds(kind==Kind.WHOIS?15:10),256*1024,cancelled,Map.of(),chunk->{
            if(cancelled.getAsBoolean())return;
            preview.writeBytes(chunk);
            // Decode from all accumulated bytes; a split UTF-8 code point is corrected on the next chunk.
            update.accept(sanitize(new String(preview.toByteArray(),decoding)));
        });
        String text=sanitize(new String(result.output(),charset));
        return new Result(text,result.exitCode(),result.truncated(),result.elapsedMillis());
    }
    private static String sanitize(String text){return text.replaceAll("[\\p{Cntrl}&&[^\\r\\n\\t]]","");}
    private static void available(Path p){if(!p.isAbsolute()||!Files.isRegularFile(p)||!Files.isExecutable(p))throw new IllegalArgumentException("unavailable");}
    private static Path find(String... paths){for(String value:paths){Path p=Path.of(value);if(Files.isRegularFile(p)&&Files.isExecutable(p))return p;}throw new IllegalArgumentException("unavailable");}
}

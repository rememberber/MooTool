package com.rememberber.mootool.nextfx.domain.network;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
/** DNS only through the system resolver; caller bounds the child process. */
public final class NetworkDnsWorker {
    public static void main(String[] args){
        try{var in=new DataInputStream(System.in);String host=NetworkEngine.host(in.readUTF());if(in.read()!=-1)throw new IOException("input");
            var addresses=InetAddress.getAllByName(host);StringBuilder output=new StringBuilder();for(int i=0;i<Math.min(addresses.length,256);i++)output.append(addresses[i].getHostAddress()).append("\n");
            System.out.write(output.toString().getBytes(StandardCharsets.UTF_8));
        }catch(Exception e){System.out.println("DNS resolution failed");System.exit(1);}
    }
}

package com.rememberber.mootool.nextfx.domain.hardware;
import oshi.SystemInfo;
import java.util.*;
import java.util.function.BooleanSupplier;
public final class HardwareEngine {
 private HardwareEngine(){}
 public enum Section{SYSTEM,CPU,MEMORY,STORAGE,NETWORK}
 public record Row(String key,String value){}
 public record Snapshot(List<Row> rows,boolean sensitive){}
 public static Snapshot read(Section section,boolean reveal,BooleanSupplier cancelled)throws InterruptedException{
  check(cancelled);var info=new SystemInfo();List<Row> rows=new ArrayList<>();
  try{
   var hw=info.getHardware();var os=info.getOperatingSystem();
   switch(section){
    case SYSTEM->{
     var cs=hw.getComputerSystem();put(rows,"manufacturer",cs.getManufacturer());put(rows,"model",cs.getModel());
     put(rows,"os",os.getFamily()+" "+os.getVersionInfo());put(rows,"arch",System.getProperty("os.arch"));
     put(rows,"uptime",os.getSystemUptime()>0?os.getSystemUptime()+" s":null);
     put(rows,"java",System.getProperty("java.version"));put(rows,"jvmHeap",bytes(Runtime.getRuntime().maxMemory()));
     if(reveal)put(rows,"serial",cs.getSerialNumber());else put(rows,"serial","••••");
    }
    case CPU->{
     var cpu=hw.getProcessor();put(rows,"cpu",cpu.getProcessorIdentifier().getName());
     put(rows,"physical",positive(cpu.getPhysicalProcessorCount()));put(rows,"logical",positive(cpu.getLogicalProcessorCount()));
     put(rows,"frequency",cpu.getMaxFreq()>0?String.format(Locale.ROOT,"%.2f GHz",cpu.getMaxFreq()/1e9):null);
     long[] before=cpu.getSystemCpuLoadTicks();Thread.sleep(500);check(cancelled);
     long[] after=cpu.getSystemCpuLoadTicks();double value=cpu.getSystemCpuLoadBetweenTicks(before,after);
     boolean sampled=before.length==after.length&&java.util.stream.IntStream.range(0,before.length).anyMatch(i->after[i]>before[i]);
     put(rows,"cpuLoad",sampled&&Double.isFinite(value)&&value>=0&&value<=1?String.format(Locale.ROOT,"%.1f %% (500 ms)",value*100):null);
    }
    case MEMORY->{
     var memory=hw.getMemory();long total=memory.getTotal(),available=memory.getAvailable();
     put(rows,"total",positiveBytes(total));put(rows,"available",available>=0&&total>0&&available<=total?bytes(available):null);
     put(rows,"used",available>=0&&total>0&&available<=total?bytes(total-available):null);put(rows,"pageSize",positiveBytes(memory.getPageSize()));
    }
    case STORAGE->{
     int i=0;for(var disk:hw.getDiskStores()){check(cancelled);if(++i>50)break;
      put(rows,"disk",disk.getName());put(rows,"model",disk.getModel());put(rows,"capacity",positiveBytes(disk.getSize()));
      if(reveal)put(rows,"serial",disk.getSerial());else put(rows,"serial","••••");
     }
    }
    case NETWORK->{
     int i=0;for(var net:hw.getNetworkIFs()){check(cancelled);if(++i>50)break;
      put(rows,"interface",net.getName());put(rows,"speed",net.getSpeed()>0?String.format(Locale.ROOT,"%.1f Mbps",net.getSpeed()/1e6):null);
      boolean measured=net.updateAttributes();put(rows,"received",measured&&net.getBytesRecv()>=0?bytes(net.getBytesRecv()):null);
      put(rows,"sent",measured&&net.getBytesSent()>=0?bytes(net.getBytesSent()):null);
      if(reveal){put(rows,"mac",net.getMacaddr());put(rows,"ipv4",String.join(", ",net.getIPv4addr()));put(rows,"ipv6",String.join(", ",net.getIPv6addr()));}
      else{put(rows,"mac","••••");put(rows,"ipv4","••••");put(rows,"ipv6","••••");}
     }
    }
   }
  }catch(LinkageError|SecurityException e){throw new IllegalArgumentException("unavailable");}
  check(cancelled);return new Snapshot(List.copyOf(rows),reveal);
 }
 private static void put(List<Row> rows,String key,String value){if(value==null||value.isBlank()||value.equalsIgnoreCase("unknown"))value="";rows.add(new Row(key,value.length()>2048?value.substring(0,2048):value));}
 private static String positive(long x){return x>0?Long.toString(x):null;}
 private static String positiveBytes(long x){return x>0?bytes(x):null;}
 public static String bytes(long n){return String.format(Locale.ROOT,"%.2f GiB (%d B)",n/1073741824.0,n);}
 private static void check(BooleanSupplier cancelled){if(cancelled.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");}
}

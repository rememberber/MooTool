package com.rememberber.mootool.next.compose.update;
import com.sun.jna.Platform;
import com.sun.jna.platform.win32.*;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.io.IOException;
/** Actual directory identity even on Windows where a fast NIO fileKey may be null. */
public record RestartDirectoryIdentity(Path real,Object key){
 public static RestartDirectoryIdentity read(Path root)throws IOException{
  var attrs=Files.readAttributes(root,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
  if(!attrs.isDirectory()||attrs.isSymbolicLink())throw new IllegalArgumentException("directory");
  Object key=Platform.isWindows()?win(root.toAbsolutePath().normalize()):attrs.fileKey();
  if(key==null)throw new IllegalArgumentException("directory");return new RestartDirectoryIdentity(root.toRealPath(),key);
 }
 private static String win(Path path){
  var k=Kernel32.INSTANCE;
  var handle=k.CreateFile(path.toString(),WinNT.FILE_READ_ATTRIBUTES,WinNT.FILE_SHARE_READ|WinNT.FILE_SHARE_WRITE|WinNT.FILE_SHARE_DELETE,null,WinNT.OPEN_EXISTING,WinNT.FILE_FLAG_BACKUP_SEMANTICS|WinNT.FILE_FLAG_OPEN_REPARSE_POINT,null);
  if(handle==null||handle.equals(WinBase.INVALID_HANDLE_VALUE))throw new IllegalArgumentException("directory");
  try{
   var tag=new WinBase.FILE_ATTRIBUTE_TAG_INFO();if(!k.GetFileInformationByHandleEx(handle,WinBase.FileAttributeTagInfo,tag.getPointer(),new WinDef.DWORD(tag.size())))throw new IllegalArgumentException("directory");tag.read();
   if((tag.FileAttributes&WinNT.FILE_ATTRIBUTE_DIRECTORY)==0||(tag.FileAttributes&WinNT.FILE_ATTRIBUTE_REPARSE_POINT)!=0)throw new IllegalArgumentException("directory");
   var info=new WinBase.FILE_ID_INFO();if(!k.GetFileInformationByHandleEx(handle,WinBase.FileIdInfo,info.getPointer(),new WinDef.DWORD(info.size())))throw new IllegalArgumentException("directory");info.read();
   var s=new StringBuilder(Long.toUnsignedString(info.VolumeSerialNumber)).append(':');boolean nonzero=false;
   for(var b:info.FileId.Identifier){int value=b.intValue()&255;nonzero|=value!=0;s.append(String.format(java.util.Locale.ROOT,"%02x",value));}
   if(!nonzero)throw new IllegalArgumentException("directory");return s.toString();
  }finally{k.CloseHandle(handle);}
 }
}

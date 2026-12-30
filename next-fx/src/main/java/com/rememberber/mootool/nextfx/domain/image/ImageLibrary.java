package com.rememberber.mootool.nextfx.domain.image;
import com.rememberber.mootool.nextfx.domain.media.BoundedRaster;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import java.util.function.BooleanSupplier;
/** Local user-owned image library, never modifies originals on import or new output. */
public final class ImageLibrary {
 public record Entry(String name,long bytes){}
 public record Asset(String name,byte[] bytes,ImageEngine.Decoded decoded){}
 private final Path root;private DirectoryIdentity identity;
 public ImageLibrary(Path root){this.root=root.toAbsolutePath().normalize();}
 public synchronized List<Entry> list(BooleanSupplier cancel)throws IOException{
  ensure();List<Entry> rows=new ArrayList<>();
  try(var stream=Files.newDirectoryStream(root)){for(Path p:stream){check(cancel);if(!Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS)||!supported(p.getFileName().toString()))continue;if(rows.size()>=2000)throw new IllegalArgumentException("library-limit");rows.add(new Entry(p.getFileName().toString(),Files.size(p)));}}
  rows.sort(Comparator.comparing(Entry::name));return List.copyOf(rows);
 }
 public synchronized Asset read(String name)throws IOException{
  Path p=resolve(name);byte[] bytes=BoundedRaster.bytes(p);var decoded=ImageEngine.decode(bytes);if(!ImageEngine.extensionMatches(name,decoded.format()))throw new IllegalArgumentException("format");return new Asset(name,bytes,decoded);
 }
 public synchronized Entry importFile(Path path)throws IOException{
  byte[] bytes=BoundedRaster.bytes(path);String name=path.getFileName().toString();return saveEncoded(name,bytes);
 }
 public synchronized Entry saveEncoded(String requested,byte[] bytes)throws IOException{
  var decoded=ImageEngine.decode(bytes);String name=safe(requested);if(!ImageEngine.extensionMatches(name,decoded.format()))throw new IllegalArgumentException("format");
  String unique=unique(name);Path target=resolve(unique);BoundedRaster.publish(target,bytes);return new Entry(unique,bytes.length);
 }
 public synchronized Entry rename(String old,String next)throws IOException{return renameExact(old,next,read(old).bytes);}
 public synchronized Entry renameExact(String old,String next,byte[] expected)throws IOException{
  var asset=read(old);if(!Arrays.equals(asset.bytes,expected))throw new IllegalArgumentException("changed");next=safe(next);if(!ImageEngine.extensionMatches(next,asset.decoded.format()))throw new IllegalArgumentException("format");Path from=resolve(old),to=resolve(next);
  if(from.equals(to))return new Entry(old,asset.bytes.length);Files.move(from,to);return new Entry(next,asset.bytes.length);
 }
 public synchronized void deleteExact(String name,byte[] expected)throws IOException{
  var current=read(name);if(!Arrays.equals(current.bytes,expected))throw new IllegalArgumentException("changed");Files.delete(resolve(name));
 }
 public synchronized void export(String name,Path directory)throws IOException{
  var asset=read(name);BoundedRaster.publish(directory.resolve(asset.name).toAbsolutePath(),asset.bytes);
 }
 private String unique(String name)throws IOException{
  String base=name.substring(0,name.lastIndexOf('.')),ext=name.substring(name.lastIndexOf('.'));String n=name;
  for(int i=2;Files.exists(resolve(n),LinkOption.NOFOLLOW_LINKS);i++){if(i>2002)throw new IllegalArgumentException("library-limit");String suffix="-"+i+ext;n=base.substring(0,Math.min(base.length(),160-suffix.length()))+suffix;}return n;
 }
 private Path resolve(String name)throws IOException{
  ensure();if(!safe(name).equals(name))throw new IllegalArgumentException("name");Path p=root.resolve(name).normalize();
  if(!p.getParent().equals(root)||Files.isSymbolicLink(p))throw new IllegalArgumentException("name");return p;
 }
 private void ensure()throws IOException{
  if(identity==null)Files.createDirectories(root);
  var now=DirectoryIdentity.read(root);if(identity!=null&&!identity.equals(now))throw new IllegalArgumentException("changed");identity=now;
 }
 static String safe(String name){
  if(name==null||name.length()>160||name.contains("/")||name.contains("\\")||name.contains(":")||name.startsWith(".")||name.chars().anyMatch(Character::isISOControl)||!supported(name)||!name.equals(name.strip()))throw new IllegalArgumentException("name");
  String stem=name.substring(0,name.indexOf('.')).toUpperCase(Locale.ROOT);if(stem.matches("CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]")||name.chars().anyMatch(c->c==34||c==42||c==63||c==60||c==62||c==124))throw new IllegalArgumentException("name");
  return name;
 }
 private static boolean supported(String name){int dot=name.lastIndexOf('.');return dot>0&&Set.of("jpg","jpeg","png","gif","bmp").contains(name.substring(dot+1).toLowerCase(Locale.ROOT));}
 private static void check(BooleanSupplier cancel){if(cancel.getAsBoolean()||Thread.currentThread().isInterrupted())throw new IllegalArgumentException("cancelled");}
}

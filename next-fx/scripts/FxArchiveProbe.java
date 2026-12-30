// Uses the candidate's actual bundled JDK and compiled package validator. No installed application is touched.
import com.rememberber.mootool.nextfx.infrastructure.update.FxUpdateArchive;
import java.nio.file.*;
import java.util.Comparator;
class FxArchiveProbe {
 public static void main(String[] args)throws Exception {
  Path root=Files.createTempDirectory("next-fx-archive-probe-").toRealPath();
  try {
   Path copy=root.resolve(args[2].startsWith("macos")?"MooTool Next FX.app":"MooTool Next FX");
   FxUpdateArchive.extract(Path.of(args[0]),copy,args[1],args[2]);
   System.out.println("Canonical ZIP extracted; compiled identity, exact platform and embedded native executables verified.");
  } finally {
   try(var paths=Files.walk(root)){for(Path p:paths.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(p);}
  }
 }
}

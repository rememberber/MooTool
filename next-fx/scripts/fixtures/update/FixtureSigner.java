// Test-only ephemeral Ed25519 key. Never used for publication.
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.*;
import java.security.spec.PKCS8EncodedKeySpec;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
class FixtureSigner {
 public static void main(String[] args)throws Exception {
    Path root=Path.of(args[1]);
    if(args[0].equals("generate")){
        var key=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        Path privateFile=root.resolve("fixture-private.der");
        Files.write(privateFile,key.getPrivate().getEncoded(),StandardOpenOption.CREATE_NEW);
        if(Files.getFileStore(privateFile).supportsFileAttributeView("posix"))Files.setPosixFilePermissions(privateFile,PosixFilePermissions.fromString("rw-------"));
        Files.writeString(root.resolve("fixture-public.txt"),Base64.getEncoder().encodeToString(key.getPublic().getEncoded()),StandardOpenOption.CREATE_NEW);
    }else{
        var key=KeyFactory.getInstance("Ed25519").generatePrivate(new PKCS8EncodedKeySpec(Files.readAllBytes(root.resolve("fixture-private.der"))));
        Path manifest=Path.of(args[2]);
        Signature sig=Signature.getInstance("Ed25519");sig.initSign(key);sig.update("mootool-next-fx-update-v1\n".getBytes(StandardCharsets.US_ASCII));sig.update(Files.readAllBytes(manifest));
        Files.write(Path.of(manifest+".sig"),sig.sign(),StandardOpenOption.CREATE_NEW);
    }
 }
}

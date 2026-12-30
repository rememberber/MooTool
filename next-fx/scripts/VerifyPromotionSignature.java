import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;

/** Public-key-only detached Ed25519 verification for the trusted promotion job. */
class VerifyPromotionSignature {
    public static void main(String[] args) throws Exception {
        if (args.length != 3) throw new IllegalArgumentException("Expected DER key, canonical manifest, raw signature");
        byte[] key = Files.readAllBytes(Path.of(args[0]));
        byte[] body = Files.readAllBytes(Path.of(args[1]));
        byte[] signature = Files.readAllBytes(Path.of(args[2]));
        if (key.length != 44 || body.length == 0 || body.length > 8192 || signature.length != 64)
            throw new IllegalArgumentException("Invalid verification input size");
        var verifier = Signature.getInstance("Ed25519");
        verifier.initVerify(KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(key)));
        verifier.update("mootool-next-fx-update-v1\n".getBytes(StandardCharsets.US_ASCII));
        verifier.update(body);
        if (!verifier.verify(signature)) throw new SecurityException("Invalid independent FX signature");
        System.out.println("Pinned independent FX signature verified");
    }
}

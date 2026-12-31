import java.nio.file.*;import java.security.*;import java.security.spec.*;import java.util.*;import java.nio.charset.StandardCharsets;
class FixtureSigner{
 public static void main(String[] a)throws Exception{
   Path dir=Path.of(a[1]);if(a[0].equals("generate")){
     var pair=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
     Files.write(dir.resolve("private.pkcs8"),pair.getPrivate().getEncoded(),StandardOpenOption.CREATE_NEW);
     Files.writeString(dir.resolve("public.txt"),Base64.getEncoder().encodeToString(pair.getPublic().getEncoded())+"\n",StandardOpenOption.CREATE_NEW);
   }else{
     Path manifest=Path.of(a[2]);var key=KeyFactory.getInstance("Ed25519").generatePrivate(new PKCS8EncodedKeySpec(Files.readAllBytes(dir.resolve("private.pkcs8"))));
     var s=Signature.getInstance("Ed25519");s.initSign(key);s.update("mootool-next-compose-update-v1\n".getBytes(StandardCharsets.US_ASCII));s.update(Files.readAllBytes(manifest));
     Files.write(manifest.resolveSibling(manifest.getFileName()+".sig"),s.sign(),StandardOpenOption.CREATE_NEW);
   }
 }
}

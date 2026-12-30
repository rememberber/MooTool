package com.rememberber.mootool.nextfx.infrastructure.update;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.nio.file.attribute.FileTime;
import java.security.*;
import java.time.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

class FxUpdateStateTest {
 @TempDir Path temp;
 @Test void floorPersistsAcrossRestartAndNeverDecreases()throws Exception{
   Path root=temp.toRealPath();
   assertThat(FxUpdateFloor.read(root,"1.0.0")).isEqualTo("1.0.0");
   FxUpdateFloor.recordReady(root,"1.0.0","1.1.0");
   assertThat(FxUpdateFloor.read(root,"1.0.0")).isEqualTo("1.1.0");
   assertThatThrownBy(()->FxUpdateFloor.recordReady(root,"1.0.0","1.0.1")).isInstanceOf(java.io.IOException.class);
   assertThat(FxUpdateFloor.read(root,"2.0.0")).isEqualTo("2.0.0");
   Files.writeString(root.resolve("fx-update-version-floor"),"foreign\n9.0.0\n");
   assertThatThrownBy(()->FxUpdateFloor.read(root,"1.0.0")).isInstanceOf(java.io.IOException.class);
 }
 @Test void cacheReopensOnlyCorrectSignedVersionAndCleansOnlyOwnedOldFiles()throws Exception{
   Path root=temp.toRealPath(),dir=Files.createDirectory(root.resolve("verified-123"));
   Files.writeString(dir.resolve("owner"),FxUpdateCache.OWNER);
   byte[] body={1,2,3};
   String sha=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body)),sha512=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-512").digest(body));
   String version="1.1.0",platform="macos-arm64";
   StringBuilder manifest=new StringBuilder("repository=rememberber/MooTool\nproduct=next-fx\ntag=next-fx-v1.1.0\ncommit="+"a".repeat(40)+"\nkeyId=mootool-next-fx-ota-v1\ndataSchema=4\n");
   for(String p:new TreeSet<>(FxUpdateTrust.PLATFORMS))manifest.append(p).append('\t').append(FxUpdateTrust.name(version,p)).append("\t3\t").append(sha).append('\t').append(sha512).append('\n');
   var key=KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
   byte[] proof=manifest.toString().getBytes(StandardCharsets.US_ASCII);
   var signer=Signature.getInstance("Ed25519");signer.initSign(key.getPrivate());signer.update(FxUpdateTrust.DOMAIN);signer.update(proof);
   Files.write(dir.resolve(FxUpdateTrust.MANIFEST),proof);Files.write(dir.resolve(FxUpdateTrust.SIGNATURE),signer.sign());
   Path archive=Files.write(dir.resolve(FxUpdateTrust.name(version,platform)),body);
   assertThat(FxUpdateCache.reopen(root,"1.0.0","1.0.0",platform,key.getPublic())).isPresent();
   assertThat(FxUpdateCache.reopen(root,"1.0.0","1.2.0",platform,key.getPublic())).isEmpty();
   Files.write(archive,new byte[]{1,2,4});
   assertThat(FxUpdateCache.reopen(root,"1.0.0","1.0.0",platform,key.getPublic())).isEmpty();
   Path unrelated=Files.createDirectory(root.resolve("verified-456"));Files.writeString(unrelated.resolve("owner"),"foreign");
   Path extra=Files.createDirectory(root.resolve("verified-789"));Files.writeString(extra.resolve("owner"),FxUpdateCache.OWNER);Files.writeString(extra.resolve("personal.txt"),"preserve");
   Instant now=Instant.now();for(Path p:List.of(dir,unrelated,extra))Files.setLastModifiedTime(p,FileTime.from(now.minus(Duration.ofDays(8))));
   FxUpdateCache.cleanup(root,archive,now);assertThat(dir).exists();
   FxUpdateCache.cleanup(root,null,now);assertThat(dir).doesNotExist();assertThat(unrelated).exists();assertThat(extra.resolve("personal.txt")).exists();
 }
}

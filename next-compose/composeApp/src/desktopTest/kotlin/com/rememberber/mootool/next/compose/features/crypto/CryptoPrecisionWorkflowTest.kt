package com.rememberber.mootool.next.compose.features.crypto
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.sessions.*
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlinx.serialization.json.Json
import java.nio.file.Files
import java.util.Base64
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class CryptoPrecisionWorkflowTest {
 @Test fun independentNodeGcmFixtureStrictLegacyAndMetadataOnlyStorage(){
   val plain="Synthetic 跨端 MooTool";val key="fixture-only-password"
   val fixture="TVRHMQABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhvtFl1/2BpbYb9H2fbXzf5fh6FehWUrWOWnFTGbYFyqjyqfqAI+V8uD"
   assertEquals(plain,CryptoEngine.symmetricDecrypt(SymmetricAlgorithm.AES_GCM,fixture,key))
   val ciphertext=CryptoEngine.symmetricEncrypt(SymmetricAlgorithm.AES_GCM,plain,key)
   assertNotEquals(ciphertext,CryptoEngine.symmetricEncrypt(SymmetricAlgorithm.AES_GCM,plain,key))
   assertEquals(plain,CryptoEngine.symmetricDecrypt(SymmetricAlgorithm.AES_GCM,ciphertext,key))
   val bytes=Base64.getDecoder().decode(ciphertext);bytes[bytes.lastIndex]=(bytes.last().toInt() xor 1).toByte()
   assertFailsWith<CryptoException>{CryptoEngine.symmetricDecrypt(SymmetricAlgorithm.AES_GCM,Base64.getEncoder().encodeToString(bytes),key)}
   assertFailsWith<CryptoException>{CryptoEngine.symmetricDecrypt(SymmetricAlgorithm.AES_GCM,ciphertext,"wrong")}
   assertEquals("a66c2ff48c6ded0ae657017c86bc4930",CryptoEngine.symmetricEncrypt(SymmetricAlgorithm.AES_EXACT,"MooTool parity","123456789012345678901234"))
   assertFailsWith<CryptoException>{CryptoEngine.decodeBase(BaseAlgorithm.Base32,"MZ======")}
   assertFailsWith<CryptoException>{CryptoEngine.decodeBase(BaseAlgorithm.Base64,"/w==")}
   val session=CryptoSession();session.symKey=key;session.symPlain=plain;session.symCipher=ciphertext;session.privateKey="disposable-private-fixture";session.password="random-password-fixture";session.digestInput="digest-sensitive-fixture";session.basePlain="encoded-sensitive-fixture"
   val snapshot=Json.encodeToString(CryptoSessionSnapshot.serializer(),session.snapshot())
   for(secret in listOf(key,plain,ciphertext,session.privateKey,session.password,session.digestInput,session.basePlain))assertFalse(snapshot.contains(secret))
   val restored=CryptoSession();restored.restore(CryptoSessionSnapshot(symAlgorithm="AES",symKey=key,privateKey=session.privateKey,password=session.password))
   assertEquals(SymmetricAlgorithm.AES_GCM,restored.symAlgorithm);assertEquals("",restored.symKey);assertEquals("",restored.privateKey);assertEquals("",restored.password)
   val pair=CryptoEngine.generateAsymmetricKeyPair(AsymmetricAlgorithm.RSA_OAEP)
   val encrypted=CryptoEngine.asymmetricEncrypt(AsymmetricAlgorithm.RSA_OAEP,plain,pair.publicKey)
   assertEquals(plain,CryptoEngine.asymmetricDecrypt(AsymmetricAlgorithm.RSA_OAEP,encrypted,pair.privateKey))
   assertFailsWith<CryptoException>{CryptoEngine.randomPassword(3)}
   val file=Files.createTempFile("crypto-digest-test",".txt")
   try{Files.writeString(file,"abc");assertFailsWith<CryptoException>{CryptoEngine.digestFile(DigestAlgorithm.SHA256,file){true}}}finally{Files.deleteIfExists(file)}
   val request=assertNotNull(session.begin());session.invalidate();assertFalse(session.finish(request))
 }
 @OptIn(ExperimentalTestApi::class)
 @Test fun nativeGcmRoundTripAtWideAndNarrowSizesAndNoDataInStorage(){
   for(width in listOf(960,560)){
    val root=createTempDirectory("crypto-precision-test");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
    val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
    val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
    val plain="synthetic-private-plaintext-2030";val key="synthetic-secret-passphrase-2030"
    var generatedPrivate=""
    try{
      val session=container.sessionManager.cryptoSession()
      runDesktopComposeUiTest(width=width,height=730){
        setContent{AppMooTheme(container,true){CryptoScreen(container,false)}};waitForIdle()
        onNodeWithTag("crypto-symmetric-key",useUnmergedTree=true).performTextReplacement(key)
        val source=onNodeWithTag("crypto-symmetric-input",useUnmergedTree=true);source.performTextReplacement(plain)
        waitForIdle();assertEquals(key,session.symKey);assertEquals(plain,session.symPlain)
        onNodeWithTag("crypto-symmetric-encrypt").assertIsDisplayed().assertIsEnabled().performClick()
        waitUntil(timeoutMillis=10_000){!session.busy&&(session.symCipher.isNotEmpty()||session.error.isNotEmpty())};waitForIdle();assertEquals("",session.error);assertTrue(session.symCipher.isNotEmpty())
        assertEquals(plain,session.symPlain);val ciphertext=session.symCipher
        source.performTextReplacement("temporary edit")
        onNodeWithTag("crypto-symmetric-decrypt").performClick()
        waitUntil(timeoutMillis=10_000){!session.busy&&session.symPlain==plain}
        assertEquals(ciphertext,session.symCipher)
        onNodeWithTag("crypto-symmetric-encrypt").performClick()
        source.performTextReplacement("new text");waitForIdle();assertEquals("new text",session.symPlain)
        onNodeWithContentDescription("Asymmetric").performClick();waitForIdle()
        onNodeWithText("Generate key pair").performClick();waitUntil(timeoutMillis=10_000){!session.busy&&session.privateKey.isNotEmpty()};waitForIdle()
        generatedPrivate=session.privateKey;assertTrue(session.publicKey.isNotEmpty());assertEquals(AsymmetricAlgorithm.RSA_OAEP,session.asymAlgorithm)
        onNodeWithContentDescription("Base64 / Base32").performClick();runOnIdle{session.basePlain="Moo 工具"};waitForIdle()
        onNodeWithText("Encode",substring=false).performClick();waitUntil(timeoutMillis=10_000){!session.busy&&session.baseCipher=="TW9vIOW3peWFtw=="}
      }
    }finally{container.close()}
    try{Files.walk(root).use{files->files.filter{Files.isRegularFile(it)&&Files.size(it)<16_000_000}.forEach{file->val bytes=Files.readAllBytes(file).toString(Charsets.ISO_8859_1);assertFalse(bytes.contains(plain));assertFalse(bytes.contains(key));if(generatedPrivate.isNotEmpty())assertFalse(bytes.contains(generatedPrivate))}}}
    finally{root.toFile().deleteRecursively()}
   }
 }
}

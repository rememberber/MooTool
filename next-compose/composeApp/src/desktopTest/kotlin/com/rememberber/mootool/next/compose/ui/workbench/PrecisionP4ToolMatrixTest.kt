package com.rememberber.mootool.next.compose.ui.workbench

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.features.crypto.CryptoScreen
import com.rememberber.mootool.next.compose.features.qrcode.QrCodeScreen
import com.rememberber.mootool.next.compose.features.messageboard.MessageBoardScreen
import com.rememberber.mootool.next.compose.features.color.ColorBoardScreen
import com.rememberber.mootool.next.compose.features.image.ImageScreen
import com.rememberber.mootool.next.compose.features.pdf.PdfScreen
import com.rememberber.mootool.next.compose.sessions.PdfCompressionRow
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import java.awt.image.BufferedImage
import java.awt.Color
import java.io.File
import java.nio.file.Files
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.PDPage
import org.apache.pdfbox.pdmodel.PDPageContentStream
import org.apache.pdfbox.pdmodel.graphics.image.JPEGFactory
import javax.imageio.ImageIO
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class PrecisionP4ToolMatrixTest {
 @OptIn(ExperimentalTestApi::class)
 @Test fun allSixProductionScreensWithSyntheticResults(){
  val tools=listOf("crypto","qrcode","messageBoard","color","image","pdf")
  val plain="MooTool local precision fixture";val key="synthetic-only-key"
  val ciphertext=CryptoEngine.symmetricEncrypt(SymmetricAlgorithm.AES_GCM,plain,key)
  val qr=QrEngine.generatePng("https://example.invalid/local",300,QrErrorCorrection.M)
  val fixture=createTempDirectory("p4-layout-fixture-")
  try {
   val pdf=fixture.resolve("synthetic.pdf");val compressed=fixture.resolve("synthetic_compressed.pdf")
   val noisy=BufferedImage(800,600,BufferedImage.TYPE_INT_RGB);val random=java.util.Random(42)
   for(y in 0 until noisy.height)for(x in 0 until noisy.width)noisy.setRGB(x,y,random.nextInt(0x1000000))
   PDDocument().use{doc->val page=PDPage();doc.addPage(page);PDPageContentStream(doc,page).use{it.drawImage(JPEGFactory.createFromImage(doc,noisy,.95f),30f,100f,360f,270f)};doc.save(pdf.toFile())}
   val pdfResult=PdfCompressionEngine.compress(pdf,compressed,PdfCompressionEngine.Options(150,75,150000))
   assertTrue(pdfResult.afterBytes<=pdfResult.beforeBytes)
   val synthetic=BufferedImage(480,300,BufferedImage.TYPE_INT_RGB)
   synthetic.createGraphics().let{g->g.color=Color(28,42,60);g.fillRect(0,0,480,300);g.color=Color(250,199,94);g.fillOval(45,45,160,160);g.color=Color(89,156,174);g.fillRoundRect(220,80,210,150,25,25);g.dispose()}
   for(width in listOf(560,960,1440))for(language in listOf("zh-CN","en-US","ja-JP"))for(dark in listOf(true,false)){
    val root=createTempDirectory("p4-matrix-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
    val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language=language,autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme=if(dark)"dark" else "light",accentColor="yellow")))
    val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
    try{
     container.sessionManager.cryptoSession().apply{symAlgorithm=SymmetricAlgorithm.AES_GCM;symKey=key;symPlain=plain;symCipher=ciphertext}
     container.sessionManager.qrSession().apply{content="https://example.invalid/local";size=300;correction=QrErrorCorrection.M;pngBytes=qr}
     container.sessionManager.messageBoardSession().apply{message="MooTool\n静かな時間";theme=BoardTheme.Forest;alignment=BoardAlignment.Center;size=100}
     container.sessionManager.colorSession().apply{primary=RgbColor(28,42,60);secondary=RgbColor(250,199,94);code=ColorEngine.formatColor(primary,format)}
     val asset=container.imageLibrary.save("synthetic.png",synthetic,false);container.sessionManager.imageSession().apply{currentName=asset.name;selectedNames=listOf(asset.name)}
     container.sessionManager.pdfSession().apply{tab=PdfTab.Compress;compression.rows=listOf(PdfCompressionRow(pdf,Files.size(pdf)).apply{result=pdfResult});compression.targetMb="0.143"}
     val route=mutableStateOf(tools.first())
     runDesktopComposeUiTest(width=width,height=if(width==1440)900 else 650){
      setContent{AppMooTheme(container,dark){when(route.value){
       "crypto"->CryptoScreen(container,false)
       "qrcode"->QrCodeScreen(container,false)
       "messageBoard"->MessageBoardScreen(container,false)
       "color"->ColorBoardScreen(container,false)
       "image"->ImageScreen(container,false)
       else->PdfScreen(container,false)
      }}}
      for(tool in tools){
       runOnIdle{route.value=tool};waitForIdle()
       onAllNodesWithText(container.t("$tool.title")).onFirst().assertIsDisplayed()
       if(tool=="image"){waitUntil(timeoutMillis=10000){onAllNodesWithContentDescription("synthetic.png").fetchSemanticsNodes().isNotEmpty()};onNodeWithContentDescription("synthetic.png").assertIsDisplayed()}
       else{val tag=mapOf("crypto" to "crypto-symmetric-encrypt","qrcode" to "qr-generate","messageBoard" to "message-board-stage","color" to "color-contrast","pdf" to "pdf-compression-start").getValue(tool);onNodeWithTag(tag,useUnmergedTree=true).assertExists()}
       val capture=System.getenv("PRECISION_COMPOSE_P4_MATRIX_CAPTURES").orEmpty()
       if(capture.isNotBlank()&&language=="zh-CN"&&((width==960&&dark)||(width==560&&!dark))){
        val dir=File(capture).also{it.mkdirs()};assertTrue(ImageIO.write(onRoot().captureToImage().toAwtImage(),"png",File(dir,"${if(dark)"dark" else "light"}-$width-$tool.png")))
       }
      }
     }
    }finally{container.close();root.toFile().deleteRecursively()}
   }
  }finally{fixture.toFile().deleteRecursively()}
 }
}

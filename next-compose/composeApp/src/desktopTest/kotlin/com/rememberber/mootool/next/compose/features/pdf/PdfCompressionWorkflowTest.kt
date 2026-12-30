package com.rememberber.mootool.next.compose.features.pdf
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.PdfTab
import com.rememberber.mootool.next.compose.domain.PdfEngine
import com.rememberber.mootool.next.compose.sessions.PdfCompressionRow
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.PDPage
import org.apache.pdfbox.pdmodel.PDPageContentStream
import org.apache.pdfbox.pdmodel.graphics.image.JPEGFactory
import java.awt.image.BufferedImage
import java.nio.file.Files
import java.nio.file.Path
import javax.imageio.ImageIO
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class PdfCompressionWorkflowTest {
 @OptIn(ExperimentalTestApi::class)
 @Test fun actualPdfTabCompressesBatchAndShowsResultsAtTwoWidths(){
  for(width in listOf(960,560)){
   val root=createTempDirectory("compose-pdf-ui-")
   val dirs=AppPaths.resolve(root.resolve("profile").toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
   val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
   val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
   try{
    val path=root.resolve("sample.pdf")
    PDDocument().use{doc->
     val page=PDPage();doc.addPage(page)
     val image=BufferedImage(1000,800,BufferedImage.TYPE_INT_RGB);val random=java.util.Random(123)
     for(y in 0 until image.height)for(x in 0 until image.width)image.setRGB(x,y,random.nextInt(0x1000000))
     PDPageContentStream(doc,page).use{it.drawImage(JPEGFactory.createFromImage(doc,image,.95f),30f,100f,360f,270f)}
     doc.save(path.toFile())
    }
    val first=PdfCompressionRow(path,Files.size(path));val copy=root.resolve("second.pdf");Files.copy(path,copy);val second=PdfCompressionRow(copy,Files.size(copy))
    val session=container.sessionManager.pdfSession();session.tab=PdfTab.Compress;session.compression.rows=listOf(first,second)
    runDesktopComposeUiTest(width=width,height=650){
      setContent{AppMooTheme(container,true){PdfScreen(container,false)}};waitForIdle()
      onNodeWithTag("pdf-compression-start").assertIsDisplayed()
      onNodeWithTag("pdf-compression-target",useUnmergedTree=true).performTextReplacement("0.2")
      val started=System.nanoTime()
      onNodeWithTag("pdf-compression-start").performClick()
      waitUntil(timeoutMillis=45_000){!session.compression.busy&&first.result!=null&&second.result!=null}
      waitForIdle()
      for(row in listOf(first,second)){val r=assertNotNull(row.result);assertNotNull(r.output);assertTrue(r.afterBytes<r.beforeBytes);assertEquals(1,PdfEngine.inspect(assertNotNull(r.output)).pageCount)}
      onAllNodesWithText("Compressed",substring=true).onFirst().assertIsDisplayed()
      println("P7_PERFORMANCE pdfWidth=$width batchCount=2 elapsedMs=${(System.nanoTime()-started)/1e6} beforeBytes=${listOf(first,second).sumOf{it.result!!.beforeBytes}} afterBytes=${listOf(first,second).sumOf{it.result!!.afterBytes}}")
      System.getenv("MOOTOOL_P4_CAPTURE_DIR")?.takeIf{it.isNotBlank()}?.let{ directory ->
        val dest=Path.of(directory);Files.createDirectories(dest);ImageIO.write(onRoot().captureToImage().toAwtImage(),"png",dest.resolve("pdf-compression-$width.png").toFile())
      }
    }
   }finally{container.close();root.toFile().deleteRecursively()}
  }
 }
}

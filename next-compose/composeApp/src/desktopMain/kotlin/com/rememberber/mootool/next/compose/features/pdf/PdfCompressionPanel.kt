package com.rememberber.mootool.next.compose.features.pdf

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rememberber.mootool.next.compose.app.AppContainer
import com.rememberber.mootool.next.compose.domain.PdfCompressionEngine
import com.rememberber.mootool.next.compose.domain.PdfEngine
import com.rememberber.mootool.next.compose.domain.PdfException
import com.rememberber.mootool.next.compose.services.PdfCompressionWorkerClient
import com.rememberber.mootool.next.compose.sessions.PdfCompressionRow
import com.rememberber.mootool.next.compose.sessions.PdfSession
import com.rememberber.mootool.next.compose.ui.chooseFilesWithExportDirectory
import com.rememberber.mootool.next.compose.ui.components.*
import com.rememberber.mootool.next.compose.ui.theme.MooTheme
import kotlinx.coroutines.*
import kotlinx.coroutines.swing.Swing
import java.awt.Desktop
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.attribute.BasicFileAttributes

@Composable internal fun PdfCompressionPanel(container:AppContainer, session:PdfSession, modifier:Modifier=Modifier, onChanged:()->Unit){
    val state=session.compression;val colors=MooTheme.colors;val scope=rememberCoroutineScope()
    fun ingest(files:List<File>){
        if(state.busy)return
        val paths=files.map { it.toPath().toAbsolutePath().normalize() }.distinct()
        val old=state.rows.map{it.source}.toSet()
        val candidates=paths.filter{it !in old}.take((PdfEngine.MAX_TASKS-state.rows.size).coerceAtLeast(0))
        // Read only small file metadata in the IO pool; no PDF parsing on the UI thread.
        scope.launch{
            val added=withContext(Dispatchers.IO){candidates.mapNotNull{p->runCatching{
                val a=Files.readAttributes(p,BasicFileAttributes::class.java,LinkOption.NOFOLLOW_LINKS)
                if(!a.isRegularFile||a.isSymbolicLink||a.size() !in 1..PdfCompressionEngine.MAX_FILE_BYTES||!p.fileName.toString().endsWith(".pdf",true))null else PdfCompressionRow(p,a.size())
            }.getOrNull()}}
            if(!state.busy){
                val current=state.rows.map{it.source}.toSet()
                state.rows=(state.rows+added.filter{it.source !in current}).take(PdfEngine.MAX_TASKS)
                if(added.size<paths.size)state.message=container.t("pdf.compress.someSkipped")
            }
        }
    }
    fun start(){
        if(state.busy)return
        val options=state.options()?:return
        val rows=state.rows.toList(); if(rows.isEmpty())return
        state.invalidateResults();state.stop.set(false);state.busy=true;session.busy=true
        onChanged()
        scope.launch{
            try{
                for(row in rows){
                    if(state.stop.get())break
                    row.running=true
                    val output=row.source.resolveSibling(row.source.fileName.toString().dropLast(4)+"_compressed.pdf")
                    try{
                        val result=withContext(Dispatchers.IO){PdfCompressionWorkerClient().compress(row.source,output,options){state.stop.get()}}
                        row.result=result
                    }catch(e:CancellationException){state.stop.set(true);throw e}
                    catch(e:Exception){row.error=(e as? PdfException)?.code ?: if(e is java.nio.file.FileAlreadyExistsException)"output-exists" else "compression-failed"}
                    finally{row.running=false}
                }
                state.message=container.t(if(state.stop.get())"pdf.compress.cancelled" else "pdf.compress.finished")
            }finally{
                state.busy=false;session.busy=false;rows.forEach{it.running=false};onChanged()
            }
        }
    }
    BoxWithConstraints(modifier.padding(12.dp).desktopFileDropTarget(enabled=!state.busy,acceptMultiple=true){ingest(it)}){
      Column(Modifier.fillMaxSize(),verticalArrangement=Arrangement.spacedBy(10.dp)){
        Text(container.t("pdf.compress.hint"),color=colors.textSecondary,fontSize=12.sp)
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(6.dp),verticalAlignment=Alignment.CenterVertically){
            PdfCompressionEngine.Preset.entries.forEach { preset ->
                MooButton(container.t("pdf.compress."+preset.name.lowercase()),enabled=!state.busy,primary=state.dpi==preset.dpi.toString()&&state.quality==preset.quality.toString(),onClick={state.dpi=preset.dpi.toString();state.quality=preset.quality.toString();state.invalidateResults()})
            }
        }
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(8.dp)){
            Column(Modifier.weight(1f)){Text("DPI (72–600)",color=colors.textMuted,fontSize=11.sp);MooTextField(state.dpi,{state.dpi=it.take(5);state.invalidateResults()},enabled=!state.busy,modifier=Modifier.fillMaxWidth())}
            Column(Modifier.weight(1f)){Text(container.t("pdf.compress.quality"),color=colors.textMuted,fontSize=11.sp);MooTextField(state.quality,{state.quality=it.take(3);state.invalidateResults()},enabled=!state.busy,modifier=Modifier.fillMaxWidth())}
            Column(Modifier.weight(1.2f)){Text(container.t("pdf.compress.target"),color=colors.textMuted,fontSize=11.sp);MooTextField(state.targetMb,{state.targetMb=it.take(12);state.invalidateResults()},placeholder="5",enabled=!state.busy,modifier=Modifier.fillMaxWidth(),fieldModifier=Modifier.testTag("pdf-compression-target"))}
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(6.dp),verticalAlignment=Alignment.CenterVertically){
            MooButton(container.t("pdf.addFile"),enabled=!state.busy&&state.rows.size<PdfEngine.MAX_TASKS,onClick={ingest(chooseFilesWithExportDirectory(container,container.t("pdf.addFile"),"*.pdf"))})
            MooButton(container.t("pdf.compress.clear"),enabled=!state.busy&&state.rows.isNotEmpty(),onClick={state.rows=emptyList();state.message=""})
            if(state.busy)MooButton(container.t("common.cancel"),onClick={state.stop.set(true)})
            else MooButton(container.t("pdf.compress.start"),modifier=Modifier.testTag("pdf-compression-start"),prominent=true,enabled=state.rows.isNotEmpty()&&state.options()!=null,onClick=::start)
            Text("${state.rows.size}/${PdfEngine.MAX_TASKS}",color=colors.textMuted,fontSize=11.sp)
        }
        if(state.options()==null)Text(container.t("pdf.compress.invalid"),color=colors.danger,fontSize=11.sp)
        if(state.rows.isEmpty()){
            Box(Modifier.weight(1f).fillMaxWidth().background(colors.control),contentAlignment=Alignment.Center){Text(container.t("pdf.compress.empty"),color=colors.textMuted,fontSize=13.sp)}
        }else{
            LazyColumn(Modifier.weight(1f).fillMaxWidth(),verticalArrangement=Arrangement.spacedBy(6.dp)){
                items(state.rows,key={it.source.toString()}){row->
                    Column(Modifier.fillMaxWidth().background(colors.control).padding(10.dp),verticalArrangement=Arrangement.spacedBy(4.dp)){
                        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)){
                            Text(row.source.fileName.toString(),modifier=Modifier.weight(1f),fontWeight=FontWeight.SemiBold,color=colors.textStrong,maxLines=1,overflow=TextOverflow.Ellipsis)
                            if(!state.busy)MooGhostButton(container.t("common.delete"),onClick={state.rows=state.rows.filterNot{it===row}},size=28.dp){Text("×",color=colors.textMuted)}
                        }
                        val result=row.result
                        Text(if(result==null)PdfEngine.formatBytes(row.bytes) else "${PdfEngine.formatBytes(result.beforeBytes)} → ${PdfEngine.formatBytes(result.afterBytes)}",color=colors.textBody,fontSize=12.sp)
                        if(row.running)Text(container.t("pdf.status.running"),color=colors.accent,fontSize=11.sp)
                        if(row.error.isNotEmpty())Text(container.t(when(row.error){"output-exists"->"pdf.compress.exists";"cancelled"->"pdf.compress.cancelled";"compression-timeout"->"pdf.compress.timeout";else->"pdf.compress.failed"}),color=colors.danger,fontSize=11.sp)
                        if(result!=null){
                            Text(container.t("pdf.compress."+result.reason)+(if(result.targetMet==false)" · "+container.t("pdf.compress.unmet") else if(result.targetMet==true)" · "+container.t("pdf.compress.met") else ""),color=if(result.targetMet==false)colors.textSecondary else colors.success,fontSize=11.sp)
                            if(result.dpi!=null)Text("${result.dpi} DPI · JPEG ${result.jpegQuality}% · ${result.rounds} "+container.t("pdf.compress.rounds"),color=colors.textMuted,fontSize=10.sp)
                            result.output?.let{path->Text(path.fileName.toString(),color=colors.textSecondary,fontSize=10.sp);MooButton(container.t("pdf.compress.reveal"),onClick={runCatching{if(Desktop.isDesktopSupported())Desktop.getDesktop().open(path.parent.toFile())}})}
                        }
                    }
                }
            }
        }
        Text(state.message,color=colors.textMuted,fontSize=11.sp)
      }
    }
}

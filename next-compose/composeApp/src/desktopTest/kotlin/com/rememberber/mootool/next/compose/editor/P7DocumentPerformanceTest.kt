package com.rememberber.mootool.next.compose.editor

import com.rememberber.mootool.next.compose.domain.JsonEngine
import com.rememberber.mootool.next.compose.domain.JsonTranslator
import com.rememberber.mootool.next.compose.domain.JsonStatus
import org.fife.ui.rsyntaxtextarea.SyntaxConstants
import java.awt.event.ActionEvent
import javax.swing.SwingUtilities
import kotlin.system.measureNanoTime
import kotlin.test.*

/** Real editor/JSON workloads on deterministic local synthetic data. Timings are observations, not hardware-independent promises. */
class P7DocumentPerformanceTest {
    @Test fun largeNoteAndJsonLoadSelectUndoAndFormat() {
        val note = (("MooTool 中文 日本語 🚀 "+"synthetic note paragraph ".repeat(8))+"\n").repeat(20_000)
        val json = (0 until 20_000).joinToString(",", "[", "]") { n ->
            """{"id":$n,"exact":9007199254740993,"text":"中文 日本語 🚀 sample $n"}"""
        }
        assertTrue(note.toByteArray().size >= 3*1024*1024)
        assertTrue(json.toByteArray().size >= 1024*1024)
        val runtime = Runtime.getRuntime()
        val heapBefore = runtime.totalMemory()-runtime.freeMemory()
        data class Timing(val load:Double,val select:Double,val undo:Double)
        fun exercise(text:String,syntax:String):Timing {
            lateinit var result:Timing
            SwingUtilities.invokeAndWait {
                val buffer=EditorBuffer("",syntax)
                val load=measureNanoTime { buffer.setText(text,false) } /1e6
                val select=measureNanoTime {
                    buffer.area.actionMap.get(EditorBuffer.ACTION_SELECT_ALL)
                        .actionPerformed(ActionEvent(buffer.area,0,"selectAll"))
                }/1e6
                assertEquals(0,buffer.area.selectionStart);assertEquals(text.length,buffer.area.selectionEnd)
                val undo=measureNanoTime { buffer.setText("replacement",true);buffer.undo() }/1e6
                assertEquals(text,buffer.text)
                result=Timing(load,select,undo)
            }
            println("P7_WORKLOAD syntax=$syntax bytes=${text.toByteArray().size} timing=$result")
            // Wide hard ceiling to catch pathological regressions, not a latency promise.
            assertTrue(result.load<30_000 && result.select<10_000 && result.undo<30_000,"Pathological editor latency: $result")
            return result
        }
        val noteTimes=exercise(note,SyntaxConstants.SYNTAX_STYLE_MARKDOWN)
        val jsonTimes=exercise(json,SyntaxConstants.SYNTAX_STYLE_JSON)
        val translator=JsonTranslator{key,_->key}
        lateinit var formatted:String
        val format=measureNanoTime { formatted=JsonEngine.format(json,translator) }/1e6
        assertTrue(format<30_000,"Pathological JSON format latency: ${format}ms")
        assertEquals(JsonStatus.Kind.Valid,JsonEngine.validate(formatted,translator).kind)
        assertEquals(json,JsonEngine.compress(formatted,translator))
        val heapAfter=runtime.totalMemory()-runtime.freeMemory()
        println("P7_PERFORMANCE noteBytes=${note.toByteArray().size} noteLines=20000 noteLoadMs=${noteTimes.load} noteSelectMs=${noteTimes.select} noteUndoMs=${noteTimes.undo} jsonBytes=${json.toByteArray().size} jsonRecords=20000 jsonLoadMs=${jsonTimes.load} jsonSelectMs=${jsonTimes.select} jsonUndoMs=${jsonTimes.undo} jsonFormatMs=$format heapUsedBefore=$heapBefore heapUsedAfter=$heapAfter")
    }
}

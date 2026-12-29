import androidx.compose.foundation.*
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.MaterialTheme
import androidx.compose.material.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.compose.ui.window.*
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import kotlinx.serialization.json.*
import java.awt.Dimension

private data class Palette(val canvas: Color,val rail:Color,val panel:Color,val ink:Color,val muted:Color,val line:Color,val hover:Color,val accent:Color,val accentInk:Color,val success:Color,val danger:Color,val editor:Color)
private val Dark=Palette(Color(0xFF14191F),Color(0xFF1B2229),Color(0xFF202831),Color(0xFFEEF1F4),Color(0xFFA2AFBB),Color(0xFF34404C),Color(0xFF2B3642),Color(0xFFF2CD79),Color(0xFF272117),Color(0xFF88D6B0),Color(0xFFFFA4A1),Color(0xFF181E25))
private val Light=Palette(Color(0xFFF4F3EE),Color(0xFFE9EBE8),Color(0xFFFCFCF9),Color(0xFF202932),Color(0xFF566471),Color(0xFFD9DEDA),Color(0xFFE5E8E3),Color(0xFF9B681D),Color(0xFFFFFFFF),Color(0xFF26714D),Color(0xFFA13A37),Color(0xFFFAFAF7))
private val LocalPalette=staticCompositionLocalOf { Dark }
private val P:Palette @Composable get()=LocalPalette.current
private enum class Page(val title:String,val icon:String,val description:String) { Desk("工作台","desk","从这里开始"),Json("JSON 工作台","json","格式化 · 校验 · 转换"),Notes("随手记","note","写作 · 草稿 · 文档"),Settings("设置","settings","工作环境与外观") }
private data class Note(val name:String,val body:String)
private const val SampleJson = """{"project":"MooTool","edition":"Compose","localOnly":true,"workspace":{"theme":"graphite","tools":["JSON","Notes","Diff"]},"version":"0.1.0"}"""
internal fun formattedJson(input:String,compact:Boolean=false):Result<String> = runCatching {
    val parsed=Json.parseToJsonElement(input)
    if(compact) parsed.toString() else Json { prettyPrint=true }.encodeToString(JsonElement.serializer(),parsed)
}
private fun Modifier.rule(c:Color)=this.border(1.dp,c,RoundedCornerShape(12.dp))
@Composable private fun Label(s:String,size:Int=13,color:Color=P.ink,weight:FontWeight=FontWeight.Normal,modifier:Modifier=Modifier) {
    Text(s, modifier=modifier, color=color, fontSize=size.sp, fontWeight=weight, maxLines=1, overflow=TextOverflow.Ellipsis)
}
@Composable private fun Small(s:String,modifier:Modifier=Modifier){Label(s,11,P.muted,FontWeight.Medium,modifier)}
@Composable private fun Glyph(name:String,color:Color=P.muted,iconSize:Dp=19.dp) {
    Canvas(Modifier.size(iconSize)) {
        val w=size.width; val a=w/24f
        fun l(x:Float,y:Float,x2:Float,y2:Float){ drawLine(color,Offset(x*a,y*a),Offset(x2*a,y2*a),1.65f*a,StrokeCap.Round) }
        fun rect(x:Float,y:Float,ww:Float,hh:Float){drawRoundRect(color,Offset(x*a,y*a),Size(ww*a,hh*a),androidx.compose.ui.geometry.CornerRadius(2*a),style=Stroke(1.6f*a))}
        when(name){
            "desk"->{rect(3f,3f,8f,8f);rect(13f,3f,8f,8f);rect(3f,13f,8f,8f);rect(13f,13f,8f,8f)}
            "json"->{l(8f,3f,5f,6f);l(5f,6f,5f,10f);l(5f,10f,2f,12f);l(2f,12f,5f,14f);l(5f,14f,5f,18f);l(5f,18f,8f,21f);l(16f,3f,19f,6f);l(19f,6f,19f,10f);l(19f,10f,22f,12f);l(22f,12f,19f,14f);l(19f,14f,19f,18f);l(19f,18f,16f,21f)}
            "note"->{rect(4f,3f,16f,18f);l(8f,8f,16f,8f);l(8f,12f,16f,12f);l(8f,16f,13f,16f)}
            "search"->{drawCircle(color,6*a,Offset(10*a,10*a),style=Stroke(1.7f*a));l(14.5f,14.5f,20f,20f)}
            "settings"->{drawCircle(color,7*a,Offset(12*a,12*a),style=Stroke(1.7f*a));drawCircle(color,2.5f*a,Offset(12*a,12*a),style=Stroke(1.5f*a));repeat(8){val t=it*Math.PI/4;val x=kotlin.math.cos(t).toFloat();val y=kotlin.math.sin(t).toFloat();l(12+7*x,12+7*y,12+10*x,12+10*y)}}
            "arrow"->{l(5f,12f,19f,12f);l(14f,7f,19f,12f);l(14f,17f,19f,12f)}
            "plus"->{l(5f,12f,19f,12f);l(12f,5f,12f,19f)}
            "sun"->{drawCircle(color,4.5f*a,Offset(12*a,12*a),style=Stroke(1.7f*a));repeat(8){val t=it*Math.PI/4;val x=kotlin.math.cos(t).toFloat();val y=kotlin.math.sin(t).toFloat();l(12+7*x,12+7*y,12+9*x,12+9*y)}}
            "check"->{l(5f,12f,10f,17f);l(10f,17f,19f,7f)}
            "panel"->{rect(3f,4f,18f,16f);l(12f,4f,12f,20f)}
            else->{l(4f,12f,20f,12f)}
        }
    }
}
@Composable private fun Brand(){Canvas(Modifier.size(38.dp)){val s=size.width;val path=Path().apply{moveTo(s*.54f,s*.08f);cubicTo(s*.76f,s*.12f,s*.98f,s*.42f,s*.9f,s*.65f);cubicTo(s*.82f,s*.85f,s*.27f,s*.98f,s*.14f,s*.77f);cubicTo(s*.02f,s*.54f,s*.25f,s*.03f,s*.54f,s*.08f);close()};drawPath(path,Color(0xFF3A4144));drawCircle(Color(0xFFF6D77F),s*.19f,Offset(s*.50f,s*.52f))}}
@Composable private fun Action(text:String,primary:Boolean=false,icon:String?=null,onClick:()->Unit){
    val p=P;val source=remember{MutableInteractionSource()};val hovered by source.collectIsHoveredAsState()
    val bg by animateColorAsState(if(primary)p.accent else if(hovered)p.hover else p.panel,tween(130))
    Row(Modifier.height(34.dp).clip(RoundedCornerShape(8.dp)).background(bg).border(1.dp,if(primary)p.accent else p.line,RoundedCornerShape(8.dp)).hoverable(source).clickable(interactionSource=source,indication=null,onClick=onClick).padding(horizontal=12.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(7.dp)){
        val c=if(primary)p.accentInk else p.ink;if(icon!=null)Glyph(icon,c,16.dp);Label(text,12,c,FontWeight.Medium)
    }
}
@Composable private fun Tag(s:String,accent:Boolean=false){val p=P;Box(Modifier.clip(RoundedCornerShape(5.dp)).background(if(accent)p.accent.copy(alpha=.14f) else p.hover).padding(horizontal=8.dp,vertical=4.dp)){Label(s,10,if(accent)p.accent else p.muted,FontWeight.Medium)}}
@Composable private fun Tile(modifier:Modifier=Modifier,content:@Composable ColumnScope.()->Unit){
    val p=P; val shape=RoundedCornerShape(14.dp);Column(modifier.clip(shape).background(p.panel).border(1.dp,p.line,shape).padding(18.dp),content=content)
}
@Composable private fun Divider(){Box(Modifier.fillMaxWidth().height(1.dp).background(P.line))}
@Composable private fun Rail(current:Page,go:(Page)->Unit,onSearch:()->Unit,dark:Boolean,onTheme:()->Unit){
    val p=P;Column(Modifier.width(196.dp).fillMaxHeight().background(p.rail).padding(15.dp)){
        Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(9.dp)){Brand();Column{Label("MooTool",17,weight=FontWeight.SemiBold);Small("PRECISION STUDIO")}}
        Spacer(Modifier.height(25.dp));Row(Modifier.fillMaxWidth().height(37.dp).clip(RoundedCornerShape(8.dp)).background(p.canvas).border(1.dp,p.line,RoundedCornerShape(8.dp)).clickable{onSearch()}.padding(horizontal=11.dp),verticalAlignment=Alignment.CenterVertically){Glyph("search",p.muted,16.dp);Spacer(Modifier.width(7.dp));Small("查找工具",Modifier.weight(1f));Tag("⌘ K")}
        Spacer(Modifier.height(23.dp));Small("工作空间");Spacer(Modifier.height(7.dp))
        Page.entries.filter{it!=Page.Settings}.forEach{page->Nav(page,current,go)}
        Spacer(Modifier.height(26.dp));Small("此版本");Spacer(Modifier.height(8.dp));Text("本地运行、独立数据\n设计实验 · 不连接外部服务",color=p.muted,fontSize=11.sp,lineHeight=18.sp,modifier=Modifier.padding(horizontal=4.dp))
        Spacer(Modifier.weight(1f));Divider();Spacer(Modifier.height(9.dp));Nav(Page.Settings,current,go)
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable{onTheme()}.padding(horizontal=10.dp,vertical=10.dp),verticalAlignment=Alignment.CenterVertically){Glyph("sun");Spacer(Modifier.width(10.dp));Small(if(dark)"深色外观" else "浅色外观");Spacer(Modifier.weight(1f));Small("切换")}
    }
}
@Composable private fun Nav(page:Page,current:Page,go:(Page)->Unit){
    val p=P;val source=remember{MutableInteractionSource()};val hovered by source.collectIsHoveredAsState();val selected=page==current
    val bg by animateColorAsState(if(selected)p.accent.copy(alpha=.12f) else if(hovered)p.hover else Color.Transparent,tween(140))
    Row(Modifier.fillMaxWidth().height(42.dp).clip(RoundedCornerShape(8.dp)).background(bg).hoverable(source).clickable(interactionSource=source,indication=null){go(page)}.padding(horizontal=10.dp),verticalAlignment=Alignment.CenterVertically){
        Glyph(page.icon,if(selected)p.accent else p.muted);Spacer(Modifier.width(11.dp));Label(page.title,13,if(selected)p.ink else p.muted,if(selected)FontWeight.SemiBold else FontWeight.Normal,Modifier.weight(1f));if(selected)Box(Modifier.size(5.dp,17.dp).clip(RoundedCornerShape(3.dp)).background(p.accent))
    }
}
@Composable private fun Header(page:Page,trail:String,actions:@Composable RowScope.()->Unit={}){
    val p=P;Row(Modifier.fillMaxWidth().height(63.dp).padding(horizontal=24.dp),verticalAlignment=Alignment.CenterVertically){
        Column(Modifier.weight(1f)){Small(trail);Spacer(Modifier.height(3.dp));Label(page.title,18,weight=FontWeight.SemiBold)}
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp),verticalAlignment=Alignment.CenterVertically,content=actions)
    };Divider()
}
@Composable private fun Desk(go:(Page)->Unit,search:()->Unit){
    val p=P;Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal=26.dp,vertical=24.dp)){
        Row(verticalAlignment=Alignment.CenterVertically){Tag("LOCAL  /  01",true);Spacer(Modifier.width(9.dp));Small("此刻，专注于你的工作")}
        Spacer(Modifier.height(13.dp));Label("让复杂，保持简单。",31,weight=FontWeight.SemiBold)
        Spacer(Modifier.height(6.dp));Text("一个安静、精确、始终在本机的开发工具工作室。",color=p.muted,fontSize=13.sp)
        Spacer(Modifier.height(22.dp))
        Box(Modifier.fillMaxWidth().height(155.dp).clip(RoundedCornerShape(15.dp)).background(p.panel).rule(p.line)){
            Canvas(Modifier.fillMaxSize()){
                val grid=23.dp.toPx(); val from=size.width*.50f;drawRect(Brush.horizontalGradient(listOf(Color.Transparent,p.accent.copy(alpha=.065f))),topLeft=Offset(from,0f),size=Size(size.width-from,size.height))
                var x=from;while(x<size.width){drawLine(p.line.copy(alpha=.48f),Offset(x,0f),Offset(x,size.height),.7.dp.toPx());x+=grid}
                var y=0f;while(y<size.height){drawLine(p.line.copy(alpha=.48f),Offset(from,y),Offset(size.width,y),.7.dp.toPx());y+=grid}
                val center=Offset(size.width*.78f,size.height*.52f);val r=size.height*.30f
                drawCircle(p.accent.copy(alpha=.23f),r,center,style=Stroke(1.dp.toPx()));drawCircle(p.accent.copy(alpha=.13f),r*1.52f,center,style=Stroke(1.dp.toPx()));drawLine(p.accent.copy(alpha=.50f),Offset(center.x-r*1.7f,center.y),Offset(center.x+r*1.7f,center.y),1.dp.toPx());drawLine(p.accent.copy(alpha=.50f),Offset(center.x,center.y-r*1.6f),Offset(center.x,center.y+r*1.6f),1.dp.toPx());drawCircle(p.accent,4.dp.toPx(),center)
            }
            Column(Modifier.align(Alignment.CenterStart).padding(22.dp)){
                Label("随时，进入专注模式",20,weight=FontWeight.SemiBold);Spacer(Modifier.height(6.dp));Small("搜索工具，或从最近使用的工作继续。");Spacer(Modifier.height(16.dp));Action("搜索工作空间",primary=true,icon="search",onClick=search)
            }
        }
        Spacer(Modifier.height(25.dp));Row(verticalAlignment=Alignment.CenterVertically){Label("常用工作台",17,weight=FontWeight.SemiBold);Spacer(Modifier.weight(1f));Small("02  工作区")}
        Spacer(Modifier.height(12.dp))
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(14.dp)){
            WorkCard(Page.Json,"结构化数据","校验 JSON 语法，整理和压缩文本。","JSON · TEXT",Modifier.weight(1f)){go(Page.Json)}
            WorkCard(Page.Notes,"随手记录","快速记录思路，在本地保留草稿。","NOTES · LOCAL",Modifier.weight(1f)){go(Page.Notes)}
        }
        Spacer(Modifier.height(24.dp));Label("继续工作",17,weight=FontWeight.SemiBold);Spacer(Modifier.height(10.dp))
        Tile(Modifier.fillMaxWidth()){listOf(Page.Json,Page.Notes).forEachIndexed{i,page->if(i>0){Spacer(Modifier.height(10.dp));Divider();Spacer(Modifier.height(10.dp))};Row(Modifier.fillMaxWidth().clickable{go(page)},verticalAlignment=Alignment.CenterVertically){Glyph(page.icon,p.accent);Spacer(Modifier.width(12.dp));Column(Modifier.weight(1f)){Label(if(page==Page.Json)"示例 · workspace.json" else "设计实验 · 工作札记",13,weight=FontWeight.Medium);Small(page.description)};Glyph("arrow",p.muted,16.dp)}}}
    }
}
@Composable private fun WorkCard(page:Page,headline:String,desc:String,tag:String,modifier:Modifier,open:()->Unit){
    val p=P;val source=remember{MutableInteractionSource()};val hovered by source.collectIsHoveredAsState();val bg by animateColorAsState(if(hovered)p.hover else p.panel,tween(150));Column(modifier.height(160.dp).clip(RoundedCornerShape(14.dp)).background(bg).border(1.dp,p.line,RoundedCornerShape(14.dp)).hoverable(source).clickable(interactionSource=source,indication=null,onClick=open).padding(17.dp)){
        Row(verticalAlignment=Alignment.CenterVertically){Box(Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(p.accent.copy(alpha=.12f)),contentAlignment=Alignment.Center){Glyph(page.icon,p.accent,22.dp)};Spacer(Modifier.weight(1f));Glyph("arrow",p.muted,17.dp)}
        Spacer(Modifier.height(13.dp));Label(headline,18,weight=FontWeight.SemiBold);Spacer(Modifier.height(5.dp));Text(desc,color=p.muted,fontSize=12.sp,maxLines=2);Spacer(Modifier.weight(1f));Small(tag)
    }
}
private class JsonColors(private val p:Palette): VisualTransformation {
    override fun filter(text:AnnotatedString):TransformedText {
        val source=text.text
        val annotated=buildAnnotatedString {
            append(source)
            val pattern=Regex(""" "(?:[^"\\]|\\.)*"(?:\s*(?=:))?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)? """.trim())
            pattern.findAll(source).forEach { match ->
                val value=match.value.trim()
                val tint=when{
                    value.startsWith('"') && source.drop(match.range.last+1).trimStart().startsWith(':')->p.accent
                    value.startsWith('"')->p.success
                    else->if(p==Dark)Color(0xFFAEC6F4) else Color(0xFF3B5E93)
                }
                addStyle(SpanStyle(color=tint),match.range.first,match.range.last+1)
            }
        }
        return TransformedText(annotated,OffsetMapping.Identity)
    }
}
@Composable private fun Editor(text:String,change:(String)->Unit,modifier:Modifier=Modifier,readOnly:Boolean=false,mono:Boolean=true){
    val p=P;val scroll=rememberScrollState();val density=LocalDensity.current
    var textLayout by remember{mutableStateOf<TextLayoutResult?>(null)}
    val lineStarts=remember(text){listOf(0)+text.indices.filter{text[it]=='\n'}.map{it+1}}
    val actualLayout=textLayout?.takeIf{it.layoutInput.text.text==text}
    Box(modifier.clip(RoundedCornerShape(10.dp)).background(p.editor).border(1.dp,p.line,RoundedCornerShape(10.dp)).padding(13.dp)) {
        Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
            Row(Modifier.fillMaxWidth()) {
                Column(Modifier.width(30.dp)){
                    lineStarts.forEachIndexed { i,start ->
                        val height=actualLayout?.let { layout ->
                            val first=layout.getLineForOffset(start)
                            val next=lineStarts.getOrNull(i+1)?.let{layout.getLineForOffset(it)}
                            val end=if(next==null)layout.getLineBottom(layout.lineCount-1) else layout.getLineTop(next)
                            with(density) { (end-layout.getLineTop(first)).toDp().coerceAtLeast(21.dp) }
                        } ?: 21.dp
                        Text((i+1).toString(),color=p.muted.copy(alpha=.75f),fontSize=12.sp,lineHeight=21.sp,fontFamily=FontFamily.Monospace,modifier=Modifier.height(height))
                    }
                }
                BasicTextField(text,change,modifier=Modifier.weight(1f).heightIn(min=360.dp),readOnly=readOnly,onTextLayout={textLayout=it},textStyle=TextStyle(color=p.ink,fontSize=13.sp,lineHeight=21.sp,fontWeight=FontWeight.Normal,fontFamily=if(mono)FontFamily.Monospace else FontFamily.Default),cursorBrush=SolidColor(p.accent),visualTransformation=if(mono) JsonColors(p) else VisualTransformation.None)
            }
        }
    }
}
@Composable private fun JsonPage(input:String,change:(String)->Unit,result:String,previewSource:String,showOutput:(String)->Unit,inspector:Boolean,onInspector:()->Unit){
    val p=P;val clipboard=LocalClipboardManager.current;var message by remember{mutableStateOf("")};val validation=formattedJson(input);val valid=validation.isSuccess;val stale=input!=previewSource && input!=result
    fun format(compact:Boolean){val r=formattedJson(input,compact);r.onSuccess{showOutput(it);message=if(compact)"已压缩，原文未修改" else "已格式化，原文未修改"}.onFailure{message="JSON 无效，请检查输入"}}
    Header(Page.Json,"工作空间  /  结构化数据"){Action("压缩"){format(true)};Action("检查器",icon="panel",onClick=onInspector);Action("格式化",primary=true){format(false)}}
    Row(Modifier.fillMaxSize().padding(22.dp),horizontalArrangement=Arrangement.spacedBy(13.dp)){
        Column(Modifier.weight(1f).fillMaxHeight()){
            Row(Modifier.height(34.dp),verticalAlignment=Alignment.CenterVertically){Label("原始 JSON",13,weight=FontWeight.SemiBold);Spacer(Modifier.weight(1f));Tag(if(valid)"有效" else "语法错误",valid)}
            Spacer(Modifier.height(10.dp));Editor(input,change,Modifier.fillMaxWidth().weight(1f))
            Spacer(Modifier.height(9.dp));Row(Modifier.height(34.dp),verticalAlignment=Alignment.CenterVertically){Small("${input.length} 字符 · 本地处理")}
        }
        Column(Modifier.weight(1f).fillMaxHeight()){
            Row(Modifier.height(34.dp),verticalAlignment=Alignment.CenterVertically){Label("结果预览",13,weight=FontWeight.SemiBold);Spacer(Modifier.weight(1f));Action("复制"){clipboard.setText(AnnotatedString(result));message="已复制"}}
            Spacer(Modifier.height(10.dp));Editor(result,{},Modifier.fillMaxWidth().weight(1f),true)
            Spacer(Modifier.height(9.dp));Row(Modifier.height(34.dp),verticalAlignment=Alignment.CenterVertically){Small(if(stale)"原文已修改，请重新格式化" else if(message.isBlank())"预览不修改源数据" else message,Modifier.weight(1f));if(result.isNotEmpty()&&valid&&!stale)Action("应用"){change(result);message="已应用到原文"}}
        }
        if(inspector)Tile(Modifier.width(190.dp).fillMaxHeight()){Row(verticalAlignment=Alignment.CenterVertically){Glyph("json",p.accent,17.dp);Spacer(Modifier.width(8.dp));Label("检查器",14,weight=FontWeight.SemiBold)};Spacer(Modifier.height(17.dp));Small("文档状态");Spacer(Modifier.height(7.dp));Label(if(valid)"语法有效" else "无法解析",13,if(valid)p.success else p.danger,FontWeight.SemiBold);Spacer(Modifier.height(15.dp));Divider();Spacer(Modifier.height(14.dp));Small("字符数量");Label(input.length.toString(),22,weight=FontWeight.SemiBold);Spacer(Modifier.height(17.dp));Small("根节点");Label(runCatching{when(Json.parseToJsonElement(input)){is JsonObject->"Object";is JsonArray->"Array";else->"Value"}}.getOrDefault("—"),15);Spacer(Modifier.weight(1f));Text("所有格式化和校验均在本地完成。",fontSize=11.sp,color=p.muted,lineHeight=17.sp)}
    }
}
@Composable private fun NotesPage(notes:List<Note>,selected:Int,onSelect:(Int)->Unit,onEdit:(String)->Unit,onAdd:()->Unit){
    val p=P;val current=notes[selected]
    Header(Page.Notes,"工作空间  /  文档"){Action("新建笔记",primary=true,icon="plus",onClick=onAdd)}
    Row(Modifier.fillMaxSize().padding(22.dp),horizontalArrangement=Arrangement.spacedBy(15.dp)){
        Tile(Modifier.width(205.dp).fillMaxHeight()){
            Row(verticalAlignment=Alignment.CenterVertically){Label("文档库",14,weight=FontWeight.SemiBold);Spacer(Modifier.weight(1f));Tag(notes.size.toString())};Spacer(Modifier.height(16.dp))
            notes.forEachIndexed{i,n->Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(if(i==selected)p.accent.copy(alpha=.12f) else Color.Transparent).clickable{onSelect(i)}.padding(vertical=13.dp,horizontal=9.dp),verticalAlignment=Alignment.CenterVertically){Glyph("note",if(i==selected)p.accent else p.muted,16.dp);Spacer(Modifier.width(8.dp));Column{Label(n.name,12,weight=FontWeight.Medium);Small("实验草稿")}}}
            Spacer(Modifier.weight(1f));Small("此样机仅内存保存")
        }
        Column(Modifier.weight(1f).fillMaxHeight()){Label(current.name,23,weight=FontWeight.SemiBold);Spacer(Modifier.height(8.dp));Row(verticalAlignment=Alignment.CenterVertically){Tag("LOCAL NOTE",true);Spacer(Modifier.width(9.dp));Small("独立设计样机 · 不读取已有文档")};Spacer(Modifier.height(19.dp));Editor(current.body,onEdit,Modifier.fillMaxWidth().weight(1f),mono=false);Spacer(Modifier.height(10.dp));Small("${current.body.length} 字符 · ${current.body.count{it=='\n'}+1} 行")}
    }
}
@Composable private fun SettingsPage(dark:Boolean,onTheme:()->Unit,inspector:Boolean,onInspector:()->Unit){
    val p=P;Header(Page.Settings,"偏好  /  外观与工作空间")
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(26.dp),verticalArrangement=Arrangement.spacedBy(17.dp)){
        Label("为专注而设计",24,weight=FontWeight.SemiBold);Small("设计系统 · 01 Precision Studio")
        Tile(Modifier.fillMaxWidth()){
            Label("外观",16,weight=FontWeight.SemiBold);Spacer(Modifier.height(6.dp));Text("根据环境选择舒适的画布。明暗主题使用独立配色，而不是简单反色。",fontSize=12.sp,color=p.muted);Spacer(Modifier.height(16.dp))
            Row(horizontalArrangement=Arrangement.spacedBy(14.dp)){ThemeCard("石墨深色",Dark,dark,Modifier.weight(1f)){if(!dark)onTheme()};ThemeCard("纸白浅色",Light,!dark,Modifier.weight(1f)){if(dark)onTheme()}}
        }
        Tile(Modifier.fillMaxWidth()){Label("工作环境",16,weight=FontWeight.SemiBold);Spacer(Modifier.height(15.dp));SettingRow("JSON 检查器","按需显示文档信息和校验状态",inspector,onInspector);Spacer(Modifier.height(14.dp));Divider();Spacer(Modifier.height(14.dp));Row(verticalAlignment=Alignment.CenterVertically){Column(Modifier.weight(1f)){Label("数据隔离",13,weight=FontWeight.Medium);Small("不读取现有 MooTool 文档或设置")};Tag("实验模式",true)}}
    }
}
@Composable private fun SettingRow(title:String,desc:String,checked:Boolean,toggle:()->Unit){val p=P;Row(verticalAlignment=Alignment.CenterVertically){Column(Modifier.weight(1f)){Label(title,13,weight=FontWeight.Medium);Spacer(Modifier.height(4.dp));Small(desc)};Box(Modifier.width(45.dp).height(25.dp).clip(RoundedCornerShape(20.dp)).background(if(checked)p.accent else p.hover).clickable{toggle()}.padding(4.dp)){Box(Modifier.align(if(checked)Alignment.CenterEnd else Alignment.CenterStart).size(17.dp).clip(RoundedCornerShape(10.dp)).background(if(checked)p.accentInk else p.muted))}}}
@Composable private fun ThemeCard(title:String,sample:Palette,selected:Boolean,modifier:Modifier,choose:()->Unit){val p=P;Column(modifier.clip(RoundedCornerShape(11.dp)).border(if(selected)2.dp else 1.dp,if(selected)p.accent else p.line,RoundedCornerShape(11.dp)).clickable{choose()}.padding(10.dp)){
    Row(Modifier.fillMaxWidth().height(79.dp).clip(RoundedCornerShape(7.dp)).background(sample.canvas)){Column(Modifier.width(40.dp).fillMaxHeight().background(sample.rail).padding(6.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){repeat(3){Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(2.dp)).background(if(it==0)sample.accent else sample.line))}};Column(Modifier.weight(1f).padding(10.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){Box(Modifier.width(60.dp).height(7.dp).background(sample.ink));Box(Modifier.fillMaxWidth(.80f).height(7.dp).background(sample.line));Box(Modifier.fillMaxWidth().height(32.dp).clip(RoundedCornerShape(4.dp)).background(sample.panel))}}
    Spacer(Modifier.height(9.dp));Row(verticalAlignment=Alignment.CenterVertically){Label(title,12,weight=FontWeight.Medium,modifier=Modifier.weight(1f));if(selected)Glyph("check",p.accent,15.dp)}
}}
@Composable private fun SearchOverlay(dismiss:()->Unit,go:(Page)->Unit){
    val p=P;var q by remember{mutableStateOf("")};val focus=remember{FocusRequester()};LaunchedEffect(Unit){focus.requestFocus()};Box(Modifier.fillMaxSize(),contentAlignment=Alignment.Center){
        Box(Modifier.matchParentSize().background(Color.Black.copy(alpha=.47f)).clickable{dismiss()})
        Tile(Modifier.width(420.dp)){Row(verticalAlignment=Alignment.CenterVertically){Glyph("search",p.accent);Spacer(Modifier.width(10.dp));BasicTextField(q,{q=it},modifier=Modifier.weight(1f).focusRequester(focus).onPreviewKeyEvent{ e -> if(e.type==KeyEventType.KeyDown&&e.key==Key.Enter){Page.entries.firstOrNull{it.title.contains(q,true)||it.description.contains(q,true)||it.name.contains(q,true)}?.let(go);true}else false },textStyle=TextStyle(color=p.ink,fontSize=16.sp),cursorBrush=SolidColor(p.accent),singleLine=true,decorationBox={inner->Box{if(q.isEmpty())Small("输入工具名称…");inner()}});Action("关闭"){dismiss()}};Spacer(Modifier.height(17.dp));Divider();Spacer(Modifier.height(7.dp));Page.entries.filter{it.title.contains(q,true)||it.description.contains(q,true)||it.name.contains(q,true)}.forEach{Row(Modifier.fillMaxWidth().height(46.dp).clip(RoundedCornerShape(7.dp)).clickable{go(it)}.padding(horizontal=9.dp),verticalAlignment=Alignment.CenterVertically){Glyph(it.icon,p.accent);Spacer(Modifier.width(11.dp));Column(Modifier.weight(1f)){Label(it.title,13,weight=FontWeight.Medium);Small(it.description)};Glyph("arrow")}}}
    }
}
@Composable private fun Studio(){
    var dark by remember{mutableStateOf(true)};var page by remember{mutableStateOf(Page.Desk)};var search by remember{mutableStateOf(false)};var inspector by remember{mutableStateOf(false)}
    var input by remember{mutableStateOf(SampleJson)};var result by remember{mutableStateOf(formattedJson(SampleJson).getOrDefault(""))};var previewSource by remember{mutableStateOf(SampleJson)}
    var notes by remember{mutableStateOf(listOf(Note("工作札记","保持简单。\n\n• 让常用工具尽可能靠近手边。\n• 对每一个操作给出清晰的反馈。\n• 本地的数据，始终属于你。"),Note("灵感片段","深色石墨 / 暖金 / 精密网格\n\n设计应该服务于专注。")))};var selected by remember{mutableStateOf(0)}
    val go:(Page)->Unit={page=it;search=false}
    CompositionLocalProvider(LocalPalette provides if(dark)Dark else Light){
        MaterialTheme{
            val p=P;Box(Modifier.fillMaxSize().background(p.canvas).onPreviewKeyEvent{event->if(event.type==KeyEventType.KeyDown&&(event.isMetaPressed||event.isCtrlPressed)&&event.key==Key.K){search=true;true}else if(event.type==KeyEventType.KeyDown&&event.key==Key.Escape&&search){search=false;true}else false}){
                Row(Modifier.fillMaxSize()){
                    Rail(page,go,{search=true},dark,{dark=!dark});Box(Modifier.width(1.dp).fillMaxHeight().background(p.line))
                    Column(Modifier.weight(1f).fillMaxHeight()){
                        Box(Modifier.weight(1f).fillMaxWidth()){
                            Column(Modifier.fillMaxSize()){when(page){Page.Desk->{Header(Page.Desk,"PRECISION  /  START"){Action("外观",icon="sun"){dark=!dark}};Desk(go,{search=true})};Page.Json->JsonPage(input,{input=it},result,previewSource,{result=it;previewSource=input},inspector,{inspector=!inspector});Page.Notes->NotesPage(notes,selected,{selected=it},{value->notes=notes.mapIndexed{i,n->if(i==selected)n.copy(body=value) else n}},{notes=notes+Note("新笔记 ${notes.size+1}","");selected=notes.lastIndex});Page.Settings->SettingsPage(dark,{dark=!dark},inspector,{inspector=!inspector})}}
                        }
                        Box(Modifier.fillMaxWidth().height(1.dp).background(p.line));Row(Modifier.fillMaxWidth().height(28.dp).padding(horizontal=20.dp),verticalAlignment=Alignment.CenterVertically){Box(Modifier.size(6.dp).clip(RoundedCornerShape(4.dp)).background(p.success));Spacer(Modifier.width(7.dp));Small("本地设计实验");Spacer(Modifier.weight(1f));Small("COMPOSE  /  PRECISION STUDIO  /  LAB 01")}
                    }
                }
                if(search)SearchOverlay({search=false},go)
            }
        }
    }
}
fun main(args:Array<String>)=application {
    val compact="--compact" in args
    Window(onCloseRequest=::exitApplication,title="MooTool Compose · Precision Studio Lab",state=rememberWindowState(width=if(compact)960.dp else 1200.dp,height=if(compact)650.dp else 790.dp),resizable=true){
        LaunchedEffect(Unit){window.minimumSize=Dimension(960,650)}
        Studio()
    }
}

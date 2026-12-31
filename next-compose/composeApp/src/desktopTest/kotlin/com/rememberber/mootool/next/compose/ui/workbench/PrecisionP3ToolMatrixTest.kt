package com.rememberber.mootool.next.compose.ui.workbench

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.features.calculator.CalculatorScreen
import com.rememberber.mootool.next.compose.features.config.ConfigConvertScreen
import com.rememberber.mootool.next.compose.features.cron.CronScreen
import com.rememberber.mootool.next.compose.features.diff.TextDiffScreen
import com.rememberber.mootool.next.compose.features.encode.EncodeScreen
import com.rememberber.mootool.next.compose.features.protobuf.ProtobufScreen
import com.rememberber.mootool.next.compose.features.reformat.ReformatScreen
import com.rememberber.mootool.next.compose.features.regex.RegexScreen
import com.rememberber.mootool.next.compose.features.time.TimeConvertScreen
import com.rememberber.mootool.next.compose.features.ua.UaParseScreen
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import java.io.File
import java.time.Instant
import javax.imageio.ImageIO
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class PrecisionP3ToolMatrixTest {
    @OptIn(ExperimentalTestApi::class)
    @Test fun allTenProductionScreensAtThreeWidthsThemesAndLanguages() {
        val tools = listOf("diff", "reformat", "config", "protobuf", "ua", "encode", "regex", "cron", "time", "calculator")
        val proto = ProtobufEngine.SAMPLE_PROTO
        val protoBytes = ProtobufEngine.jsonToProtobuf(proto, ProtobufEngine.SAMPLE_MESSAGE, ProtobufEngine.SAMPLE_JSON, ProtobufBinaryFormat.Hex)
        val ua = UaEngine.parse(UaEngine.presets[3].second)
        val regexResult = RegexEngine.match("(moo)(\\d+)","moo1\nmoo22\nmoo333",RegexOptions())
        for(width in listOf(560,960,1440)) for(language in listOf("zh-CN","en-US","ja-JP")) for(dark in listOf(true,false)) {
            val root=createTempDirectory("p3-matrix-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
            val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language=language,autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme=if(dark)"dark" else "light",accentColor="yellow")))
            val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try{
                // Synthetic inputs are evaluated by production engines. These are result-layout captures, not claims of physical mouse/IME interaction.
                container.sessionManager.diffSession().apply { left="MooTool\noriginal text\n";right="MooTool\nupdated text 🚀\n";result=DiffEngine.compare(left,right,false);comparedIgnoreWhitespace=false }
                container.sessionManager.reformatSession().apply { type=ReformatType.Java;text="class Demo{int n=42;}";textResult=ReformatEngine.format(text,type,indent) }
                container.sessionManager.configSession().apply { tab="validate";validateSource="app: {name: MooTool, enabled: true}";formattedResult=ConfigEngine.formatYaml(validateSource);valid=true;validation=container.t("config.valid") }
                container.sessionManager.protobufSession().apply { this.proto=proto;binary=protoBytes;schemaPreview=ProtobufEngine.formatProtoDefinition(proto) }
                container.sessionManager.uaSession().apply { source=UaEngine.presets[3].second;result=ua }
                container.sessionManager.encodeSession().apply { tab=EncodeTab.Ascii;asciiFormat=AsciiFormat.Hex;setLeft("Moo 工具 🚀");setRight(EncodeEngine.textToAscii(left(),asciiFormat)) }
                container.sessionManager.regexSession().apply { pattern="(moo)(\\d+)";source="moo1\nmoo22\nmoo333";matches=regexResult }
                container.sessionManager.cronSession().apply { zone="Asia/Shanghai";expression="0 0 9 ? * MON-FRI";fields=CronEngine.split(expression);runs=CronEngine.nextRuns(expression,zone,from=Instant.parse("2026-12-29T01:00:00Z"));description=CronEngine.describe(expression,language) }
                container.sessionManager.timeSession().apply { zone="UTC";unit=TimestampUnit.Millisecond;timestamp="-1";localTime=TimeEngine.timestampToLocal(timestamp,unit,zone).localTime }
                container.sessionManager.calculatorSession().apply {expression="9007199254740993 + 1";result=CalculatorEngine.evaluateExpression(expression)}
                val route=mutableStateOf(tools.first())
                runDesktopComposeUiTest(width=width,height=if(width==1440)900 else 650){
                    setContent{AppMooTheme(container,dark){when(route.value){
                        "diff" -> TextDiffScreen(container,false)
                        "reformat" -> ReformatScreen(container,false)
                        "config" -> ConfigConvertScreen(container,false)
                        "protobuf" -> ProtobufScreen(container,false)
                        "ua" -> UaParseScreen(container,false)
                        "encode" -> EncodeScreen(container,false)
                        "regex" -> RegexScreen(container,false)
                        "cron" -> CronScreen(container,false)
                        "time" -> TimeConvertScreen(container,false,false)
                        else -> CalculatorScreen(container,false)
                    }}}
                    for(tool in tools){
                        runOnIdle{route.value=tool};waitForIdle()
                        onAllNodesWithText(container.t("$tool.title")).onFirst().assertIsDisplayed()
                        val tag=mapOf("diff" to "diff-left","reformat" to "format-source","config" to "config-validation-source","protobuf" to "proto-schema","ua" to "ua-source","encode" to "encode-left","regex" to "regex-pattern","cron" to "cron-expression","time" to "time-timestamp","calculator" to "calculator-expression").getValue(tool)
                        onNodeWithTag(tag,useUnmergedTree=true).assertExists()
                        val capture=System.getenv("PRECISION_COMPOSE_P3_MATRIX_CAPTURES").orEmpty()
                        if(capture.isNotBlank() && language=="zh-CN" && ((width==960&&dark)||(width==560&&!dark))){
                            val dir=File(capture).also{it.mkdirs()};assertTrue(ImageIO.write(onRoot().captureToImage().toAwtImage(),"png",File(dir,"${if(dark)"dark" else "light"}-$width-$tool.png")))
                        }
                    }
                }
            }finally{container.close();root.toFile().deleteRecursively()}
        }
    }
}

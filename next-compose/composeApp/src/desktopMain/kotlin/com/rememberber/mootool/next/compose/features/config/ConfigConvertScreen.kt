package com.rememberber.mootool.next.compose.features.config

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rememberber.mootool.next.compose.app.AppContainer
import com.rememberber.mootool.next.compose.domain.ConfigWiringPresentation
import com.rememberber.mootool.next.compose.domain.ConfigHistoryMetadata
import com.rememberber.mootool.next.compose.domain.ConfigHistoryRestore
import com.rememberber.mootool.next.compose.domain.ConfigException
import com.rememberber.mootool.next.compose.model.AppSettings
import com.rememberber.mootool.next.compose.model.ToolId
import com.rememberber.mootool.next.compose.sessions.ConfigSession
import com.rememberber.mootool.next.compose.sessions.ConfigSessionSnapshot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.swing.Swing
import kotlinx.coroutines.withContext
import com.rememberber.mootool.next.compose.ui.components.HistoryBrowser
import com.rememberber.mootool.next.compose.ui.components.statusPillContent
import com.rememberber.mootool.next.compose.ui.components.statusPillFill
import com.rememberber.mootool.next.compose.ui.components.MooStatusKind
import com.rememberber.mootool.next.compose.ui.components.MooButton
import com.rememberber.mootool.next.compose.ui.components.MooToolTab
import com.rememberber.mootool.next.compose.ui.components.MooToolTabsRow
import com.rememberber.mootool.next.compose.ui.components.IoThreePaneRow
import com.rememberber.mootool.next.compose.ui.components.MooPageTitle
import com.rememberber.mootool.next.compose.ui.components.mooConfigConvertActions
import com.rememberber.mootool.next.compose.ui.components.mooConfigConvertPane
import com.rememberber.mootool.next.compose.ui.components.mooConfigTabsRow
import com.rememberber.mootool.next.compose.ui.components.mooConfigValidateActions
import com.rememberber.mootool.next.compose.ui.components.mooConfigValidateLayout
import com.rememberber.mootool.next.compose.ui.components.mooToolShell
import com.rememberber.mootool.next.compose.ui.components.mooToolbarBackground
import com.rememberber.mootool.next.compose.ui.components.mooStatusBarBackground
import com.rememberber.mootool.next.compose.ui.components.MooTextField
import com.rememberber.mootool.next.compose.ui.components.OverflowAction
import com.rememberber.mootool.next.compose.ui.components.OverflowActionCluster
import com.rememberber.mootool.next.compose.ui.theme.MooTheme
import com.rememberber.mootool.next.compose.ui.workbench.LayoutPolicy
import com.rememberber.mootool.next.compose.sessions.dismissModalOverlays
import com.rememberber.mootool.next.compose.ui.workbench.DismissModalOverlaysOnDispose
import com.rememberber.mootool.next.compose.ui.chooseFileWithExportDirectory
import com.rememberber.mootool.next.compose.ui.persistToolsExportDirectory
import com.rememberber.mootool.next.compose.ui.workbench.applyUserEditClearingStatusNotice

@Composable
fun ConfigConvertScreen(container: AppContainer, detached: Boolean) {
    val session = remember { container.sessionManager.configSession() }
    DismissModalOverlaysOnDispose(container, ToolId.YmlProperties) { session.dismissModalOverlays() }
    val revision by container.sessionManager.revision.collectAsState()
    val settings by container.settings.collectAsState()
    val colors = MooTheme.colors

    fun refresh() {
        container.sessionManager.bump()
        container.sessionManager.persistConfig()
    }


    BoxWithConstraints(Modifier.fillMaxSize().background(colors.workspace)) {
        val overflow = LayoutPolicy.overflowToolbar(maxWidth.value)
        Column(Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().height(MooTheme.dimens.toolbar).mooToolbarBackground().padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            MooPageTitle(container.t("config.title"))
            Spacer(Modifier.weight(1f))
            if (session.busy) MooButton(container.t("common.cancel"), onClick = { session.invalidate(); session.notice = ""; refresh() })
            OverflowActionCluster(
                overflow = overflow,
                moreLabel = container.t("json.action.overflow"),
                actions = buildList {
                    add(OverflowAction(container.t("common.action.history")) { session.historyOpen = true; refresh() })
                    add(OverflowAction(container.t("common.action.clear")) {
                        session.invalidate()
                        if (session.tab == "validate") {
                            session.validateSource = ""
                            session.validation = ""
                            session.formattedResult = ""
                            session.valid = null
                        } else {
                            session.properties = ""
                            session.yaml = ""
                        }
                        session.error = ""
                        refresh()
                    })
                    if (!detached) add(OverflowAction(container.t("app.tool.detach")) { container.sessionManager.detach(ToolId.YmlProperties) })
                }
            )
        }
        MooToolTabsRow(modifier = Modifier.mooConfigTabsRow()) {
            MooToolTab(container.t("config.tab.convert"), selected = session.tab == "convert", onClick = {
                if (session.tab != "convert") session.invalidate()
                session.tab = "convert"
                session.error = ""
                refresh()
            })
            MooToolTab(container.t("config.tab.validate"), selected = session.tab == "validate", onClick = {
                if (session.tab != "validate") session.invalidate()
                session.tab = "validate"
                session.error = ""
                refresh()
            })
        }
        if (session.tab == "convert") {
            ConfigIoPanes(
                container = container,
                settings = settings,
                paneKey = "config-convert",
                middleRatio = 0.28f,
                minRight = 240f,
                modifier = Modifier.weight(1f).fillMaxWidth().padding(12.dp),
                left = {
                Column(Modifier.fillMaxSize().mooToolShell().padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(container.t("config.properties"), color = colors.textSecondary, fontSize = 12.sp)
                    MooTextField(
                        session.properties,
                        {
                            applyUserEditClearingStatusNotice({ session.notice }, { session.notice = it }) {
                                session.invalidate()
                                session.properties = it
                                session.error = ""
                            }
                            refresh()
                        },
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        singleLine = false
                    )
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        MooButton(container.t("config.importProperties"), p5Toolbar = true, onClick = {
                            importText(container, session, container.t("config.importProperties"), toProperties = true) { refresh() }
                        })
                        MooButton(
                            container.t("config.exportProperties"),
                            enabled = ConfigWiringPresentation.exportTextActionEnabled(session.properties),
                            p5Toolbar = true,
                            onClick = {
                                exportText(container, session, session.properties, "config.properties") { refresh() }
                            },
                        )
                    }
                }
                },
                middle = {
                Column(
                    modifier = Modifier.fillMaxSize().mooConfigConvertActions(),
                    verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    MooButton(
                        container.t("config.toYaml"),
                        prominent = true,
                        enabled = !session.busy && ConfigWiringPresentation.propertiesToYamlActionEnabled(session.properties),
                        p5Toolbar = true,
                        onClick = {
                            convert(container, session, toYaml = true) { refresh() }
                        },
                    )
                    MooButton(
                        container.t("config.toProperties"),
                        enabled = !session.busy && ConfigWiringPresentation.yamlToPropertiesActionEnabled(session.yaml),
                        p5Toolbar = true,
                        onClick = {
                            convert(container, session, toYaml = false) { refresh() }
                        },
                    )
                }
                },
                right = {
                Column(Modifier.fillMaxSize().mooToolShell().padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(container.t("config.yaml"), color = colors.textSecondary, fontSize = 12.sp)
                    MooTextField(
                        session.yaml,
                        {
                            applyUserEditClearingStatusNotice({ session.notice }, { session.notice = it }) {
                                session.invalidate()
                                session.yaml = it
                                session.error = ""
                            }
                            refresh()
                        },
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        singleLine = false
                    )
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        MooButton(container.t("config.importYaml"), p5Toolbar = true, onClick = {
                            importText(container, session, container.t("config.importYaml"), toProperties = false) { refresh() }
                        })
                        MooButton(
                            container.t("config.exportYaml"),
                            enabled = ConfigWiringPresentation.exportTextActionEnabled(session.yaml),
                            p5Toolbar = true,
                            onClick = {
                                exportText(container, session, session.yaml, "config.yaml") { refresh() }
                            },
                        )
                    }
                }
                }
            )
        } else {
            ConfigIoPanes(
                container = container,
                settings = settings,
                paneKey = "config-validate",
                middleRatio = 0.32f,
                minRight = 220f,
                modifier = Modifier.weight(1f).fillMaxWidth().mooConfigValidateLayout(),
                left = {
                Column(Modifier.fillMaxSize().mooToolShell().padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(container.t("config.yaml"), color = colors.textSecondary, fontSize = 12.sp)
                    MooTextField(
                        session.validateSource,
                        {
                            applyUserEditClearingStatusNotice({ session.notice }, { session.notice = it }) {
                                session.invalidate()
                                session.validateSource = it
                                session.formattedResult = ""
                                session.validation = ""
                                session.error = ""
                                session.valid = null
                            }
                            refresh()
                        },
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        singleLine = false, fieldModifier = Modifier.testTag("config-validation-source")
                    )
                }
                },
                middle = {
                Column(
                    modifier = Modifier.fillMaxSize().mooConfigValidateActions(),
                    verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    MooButton(
                        container.t("config.validate"),
                        prominent = true,
                        enabled = !session.busy && ConfigWiringPresentation.validateYamlActionEnabled(session.validateSource),
                        p5Toolbar = true,
                        onClick = {
                            validate(container, session) { refresh() }
                        },
                    )
                    MooButton(
                        container.t("config.format"),
                        enabled = !session.busy && ConfigWiringPresentation.formatYamlActionEnabled(session.validateSource),
                        p5Toolbar = true,
                        onClick = {
                        format(container, session) { refresh() }
                    })
                }
                },
                right = {
                Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(container.t("config.result"), color = colors.textSecondary, fontSize = 12.sp)
                    val kind = when (session.valid) {
                        true -> MooStatusKind.Valid
                        false -> MooStatusKind.Error
                        null -> MooStatusKind.Neutral
                    }
                    val dark = MooTheme.dark
                    if (session.formattedResult.isNotEmpty()) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text(container.t("reformat.result"), color = colors.textSecondary, fontSize = 12.sp)
                            Spacer(Modifier.weight(1f))
                            MooButton(container.t("common.action.copy"), p5Toolbar = true, onClick = {
                                if (container.copyText(session.formattedResult)) container.toastSuccess(container.t("common.copied"))
                            })
                        }
                        MooTextField(session.formattedResult, {}, modifier = Modifier.weight(2f).fillMaxWidth(), singleLine = false, readOnly = true, mono = true, fieldModifier = Modifier.testTag("config-formatted-result"))
                    }
                    Column(
                        Modifier.weight(1f).fillMaxWidth()
                            .clip(RoundedCornerShape(7.dp))
                            .background(
                                if (kind == MooStatusKind.Neutral) colors.surfaceSubtle
                                else statusPillFill(kind, dark)
                            )
                            .padding(18.dp)
                            .verticalScroll(rememberScrollState())
                    ) {
                        Text(
                            session.validation.ifEmpty { container.t("config.validate") },
                            color = statusPillContent(kind, dark, colors.textPrimary),
                            fontSize = 11.sp,
                            lineHeight = 18.sp
                        )
                    }
                }
                }
            )
        }
        Row(
            modifier = Modifier.fillMaxWidth().height(MooTheme.dimens.statusBar).mooConfigConvertPane().mooStatusBarBackground().padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                session.error.ifEmpty { session.notice },
                color = if (session.error.isNotEmpty()) colors.danger else colors.textSecondary,
                fontSize = 12.sp
            )
            Spacer(Modifier.weight(1f))
            if (detached) Text("detached", color = colors.textSecondary, fontSize = 12.sp)
        }
        }
    }

    if (session.historyOpen) {
        HistoryBrowser(
            container = container,
            toolId = ToolId.YmlProperties.id,
            title = container.t("common.action.history"),
            onRestore = { item ->
                ConfigHistoryRestore.apply(session, item)
                session.historyOpen = false
                refresh()
            },
            onDismiss = { session.historyOpen = false; refresh() }
        )
    }
}

@Composable
private fun ConfigIoPanes(
    container: AppContainer,
    settings: AppSettings,
    paneKey: String,
    middleRatio: Float,
    minRight: Float,
    modifier: Modifier,
    left: @Composable () -> Unit,
    middle: @Composable () -> Unit,
    right: @Composable () -> Unit
) {
    BoxWithConstraints(modifier) {
        if (maxWidth.value < 620f) {
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Column(Modifier.weight(1f).fillMaxWidth()) { left() }
                Column(Modifier.height(96.dp).fillMaxWidth()) { middle() }
                Column(Modifier.weight(1f).fillMaxWidth()) { right() }
            }
        } else IoThreePaneRow(container, settings, paneKey, middleRatio, minRight, Modifier.fillMaxSize(), left, middle, right)
    }
}

private fun <T> runConfigTask(
    container: AppContainer, session: ConfigSession, onChanged: () -> Unit,
    dispatcher: kotlinx.coroutines.CoroutineDispatcher = Dispatchers.Default,
    operation: (ConfigSessionSnapshot) -> T,
    apply: (T, ConfigSessionSnapshot) -> Unit
) {
    val request = session.begin() ?: return
    session.error = ""
    session.notice = container.t("common.processing")
    onChanged()
    container.scope.launch(dispatcher) {
        val result = runCatching { operation(request.snapshot) }
        withContext(Dispatchers.Swing) {
            if (!session.finish(request)) return@withContext
            result.fold(onSuccess = { apply(it, request.snapshot) }, onFailure = {
                session.notice = ""
                notifyConfigFailure(container, session, messageFor(container, it), it)
            })
            onChanged()
        }
    }
}

private fun convert(container: AppContainer, session: ConfigSession, toYaml: Boolean, onChanged: () -> Unit) {
    val summary = container.t(if (toYaml) "config.toYaml" else "config.toProperties")
    runConfigTask(container, session, onChanged, operation = { snapshot ->
        if (toYaml) ConfigWiringPresentation.runToYaml(snapshot.properties) else ConfigWiringPresentation.runToProperties(snapshot.yaml)
    }) { outcome, snapshot ->
        when (outcome) {
            is ConfigWiringPresentation.ConvertOutcome.Success -> {
                val output = outcome.output
                if (toYaml) session.yaml = output else session.properties = output
                session.error = ""
                session.notice = summary
                container.toastSuccess(summary)
                container.history.save(ToolId.YmlProperties.id, summary, summary,
                    if (toYaml) snapshot.properties else snapshot.yaml, output, ConfigHistoryMetadata.encodeConvert(toYaml))
            }
            is ConfigWiringPresentation.ConvertOutcome.Failure -> {
                session.notice = ""
                notifyConfigFailure(container, session, messageFor(container, outcome.error), outcome.error)
            }
        }
    }
}

private fun validate(container: AppContainer, session: ConfigSession, onChanged: () -> Unit) {
    runConfigTask(container, session, onChanged, operation = { ConfigWiringPresentation.runValidate(it.validateSource) }) { result, snapshot ->
        session.valid = result.valid
        session.validation = if (result.valid) container.t("config.valid") else container.t("config.invalid", mapOf("message" to result.message))
        session.error = if (result.valid) "" else session.validation
        session.notice = if (result.valid) container.t("config.valid") else ""
        if (result.valid) container.toastSuccess(session.notice)
        container.history.save(ToolId.YmlProperties.id, container.t("config.validate"), container.t("config.validate"),
            snapshot.validateSource, session.validation, ConfigHistoryMetadata.encodeValidation(result.valid))
    }
}

private fun format(container: AppContainer, session: ConfigSession, onChanged: () -> Unit) {
    runConfigTask(container, session, onChanged, operation = { ConfigWiringPresentation.runFormat(it.validateSource) }) { outcome, snapshot ->
        when (outcome) {
            is ConfigWiringPresentation.ConvertOutcome.Success -> {
                session.formattedResult = outcome.output
                session.valid = true
                session.validation = container.t("config.valid")
                session.error = ""
                session.notice = container.t("config.format")
                container.toastSuccess(session.notice)
                container.history.save(ToolId.YmlProperties.id, container.t("config.format"), container.t("config.format"),
                    snapshot.validateSource, outcome.output, ConfigHistoryMetadata.FORMAT)
            }
            is ConfigWiringPresentation.ConvertOutcome.Failure -> {
                session.valid = false
                session.notice = ""
                notifyConfigFailure(container, session, messageFor(container, outcome.error), outcome.error)
            }
        }
    }
}

private fun messageFor(container: AppContainer, error: Throwable): String {
    val config = error as? ConfigException
    return when (config?.code) {
        "conflict" -> container.t("config.error.conflict", mapOf("message" to (config.message ?: "")))
        "root" -> container.t("config.error.root")
        else -> container.t("config.error.generic", mapOf("message" to (error.message ?: "")))
    }
}

private fun importText(container: AppContainer, session: ConfigSession, title: String, toProperties: Boolean, onChanged: () -> Unit) {
    val file = chooseFileWithExportDirectory(container, save = false, title = title) ?: return
    session.invalidate()
    runConfigTask(container, session, onChanged, dispatcher = Dispatchers.IO, operation = { ConfigWiringPresentation.runReadImportFile(file) }) { outcome, _ ->
        when (outcome) {
            is ConfigWiringPresentation.ImportOutcome.Success -> {
                if (toProperties) session.properties = outcome.content else session.yaml = outcome.content
                persistToolsExportDirectory(container, file)
                session.notice = container.t("json.notice.imported")
                session.error = ""
                container.toastSuccess(session.notice)
            }
            is ConfigWiringPresentation.ImportOutcome.Failure -> {
                val message = container.t("reformat.error.read", mapOf("message" to (outcome.error.message ?: file.path)))
                session.notice = ""
                notifyConfigFailure(container, session, message, outcome.error, toastIo = true)
            }
        }
    }
}

private fun exportText(container: AppContainer, session: ConfigSession, content: String, kindKey: String, onChanged: () -> Unit) {
    val extension = if (kindKey == "config.yaml") "yml" else "properties"
    val file = chooseFileWithExportDirectory(container, save = true, title = container.t(kindKey), defaultFileName = "config.$extension") ?: return
    container.scope.launch(Dispatchers.IO) {
        val outcome = ConfigWiringPresentation.runWriteExportFile(file, content)
        withContext(Dispatchers.Swing) {
            when (outcome) {
                ConfigWiringPresentation.WriteExportOutcome.Success -> {
                    session.error = ""
                    session.notice = container.t("json.notice.exported")
                    persistToolsExportDirectory(container, file)
                    container.toastSuccess(session.notice)
                }
                is ConfigWiringPresentation.WriteExportOutcome.Failure -> {
                    val message = container.t("reformat.error.write", mapOf("message" to (outcome.error.message ?: file.path)))
                    notifyConfigFailure(container, session, message, outcome.error, toastIo = true)
                }
            }
            onChanged()
        }
    }
}

private fun notifyConfigFailure(
    container: AppContainer,
    session: ConfigSession,
    message: String,
    error: Throwable,
    toastIo: Boolean = false,
) {
    session.error = message
    val shouldToast = if (toastIo) {
        ConfigWiringPresentation.shouldToastIoFailure(error)
    } else {
        ConfigWiringPresentation.shouldToastConvertFailure(error)
    }
    if (shouldToast) {
        container.toastError(message)
    }
}

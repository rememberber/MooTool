package com.rememberber.mootool.next.compose.features.crypto

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rememberber.mootool.next.compose.app.AppContainer
import com.rememberber.mootool.next.compose.domain.AsymmetricAlgorithm
import com.rememberber.mootool.next.compose.domain.BaseAlgorithm
import com.rememberber.mootool.next.compose.domain.CryptoEngine
import com.rememberber.mootool.next.compose.domain.CryptoWiringPresentation
import com.rememberber.mootool.next.compose.domain.RandomWiringPresentation
import com.rememberber.mootool.next.compose.domain.CryptoException
import com.rememberber.mootool.next.compose.domain.CryptoHistoryMetadata
import com.rememberber.mootool.next.compose.domain.CryptoHistoryRestore
import com.rememberber.mootool.next.compose.domain.CryptoTab
import com.rememberber.mootool.next.compose.domain.DigestAlgorithm
import com.rememberber.mootool.next.compose.domain.RandomKind
import com.rememberber.mootool.next.compose.domain.SymmetricAlgorithm
import com.rememberber.mootool.next.compose.model.AppSettings
import com.rememberber.mootool.next.compose.model.HistoryRecord
import com.rememberber.mootool.next.compose.model.ToolId
import com.rememberber.mootool.next.compose.sessions.CryptoSession
import com.rememberber.mootool.next.compose.ui.components.HistoryBrowser
import com.rememberber.mootool.next.compose.ui.components.MooButton
import com.rememberber.mootool.next.compose.ui.components.SelectedFileName
import com.rememberber.mootool.next.compose.ui.components.desktopFileDropTarget
import com.rememberber.mootool.next.compose.ui.components.MooGhostButton
import com.rememberber.mootool.next.compose.ui.components.MooMenu
import com.rememberber.mootool.next.compose.ui.components.MooMenuItem
import com.rememberber.mootool.next.compose.ui.components.MooToolTab
import com.rememberber.mootool.next.compose.ui.components.MooToolTabsRow
import com.rememberber.mootool.next.compose.ui.components.IoThreePaneRow
import com.rememberber.mootool.next.compose.ui.components.IoTwoPaneRow
import com.rememberber.mootool.next.compose.ui.components.MooPageTitle
import com.rememberber.mootool.next.compose.ui.components.mooCryptoAsymActions
import com.rememberber.mootool.next.compose.ui.components.mooCryptoRandomRow
import com.rememberber.mootool.next.compose.ui.components.mooToolbarBackground
import com.rememberber.mootool.next.compose.ui.components.mooStatusBarBackground
import com.rememberber.mootool.next.compose.ui.components.MooTextField
import com.rememberber.mootool.next.compose.ui.theme.MooTheme
import com.rememberber.mootool.next.compose.ui.workbench.LayoutPolicy
import com.rememberber.mootool.next.compose.sessions.dismissModalOverlays
import com.rememberber.mootool.next.compose.ui.workbench.DismissModalOverlaysOnDispose
import com.rememberber.mootool.next.compose.ui.workbench.onUserInput
import com.rememberber.mootool.next.compose.ui.chooseFileWithExportDirectory
import com.rememberber.mootool.next.compose.ui.persistToolsExportDirectory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import kotlinx.coroutines.swing.Swing
import java.io.File

@Composable
fun CryptoScreen(container: AppContainer, detached: Boolean) {
    val session = remember {
        container.sessionManager.cryptoSession(container.settings.value.tools.randomStringLength)
    }
    DismissModalOverlaysOnDispose(container, ToolId.Crypto) { session.invalidate();session.dismissModalOverlays() }
    val revision by container.sessionManager.revision.collectAsState()
    val settings by container.settings.collectAsState()
    val colors = MooTheme.colors
    val scope = rememberCoroutineScope()
    var moreOpen by remember { mutableStateOf(false) }

    fun refresh() {
        container.sessionManager.bump()
        container.sessionManager.persistCrypto()
    }

    LaunchedEffect(settings.tools.randomStringLength) {
        val length = RandomWiringPresentation.sessionRandomLength(settings.tools.randomStringLength)
        if (session.randomLength != length) {
            session.randomLength = length
            refresh()
        }
    }

    BoxWithConstraints(Modifier.fillMaxSize().background(colors.workspace)) {
        val overflow = LayoutPolicy.overflowToolbar(maxWidth.value)
        Column(Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().height(MooTheme.dimens.toolbar).mooToolbarBackground().padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            MooPageTitle(container.t("crypto.title"))
            Spacer(Modifier.weight(1f))
            if (!overflow) {
                MooButton(container.t("common.action.history"), onClick = { session.historyOpen = true; refresh() })
                if (!detached) {
                    MooButton(container.t("app.tool.detach"), onClick = { container.sessionManager.detach(ToolId.Crypto) })
                }
            } else {
                Box {
                    MooButton(container.t("json.action.overflow"), primary = moreOpen, onClick = { moreOpen = true })
                    MooMenu(expanded = moreOpen, onDismissRequest = { moreOpen = false }) {
                        MooMenuItem(onClick = { moreOpen = false; session.historyOpen = true; refresh() }) {
                            Text(container.t("common.action.history"))
                        }
                        if (!detached) {
                            MooMenuItem(onClick = { moreOpen = false; container.sessionManager.detach(ToolId.Crypto) }) {
                                Text(container.t("app.tool.detach"))
                            }
                        }
                    }
                }
            }
        }
        MooToolTabsRow {
            CryptoTab.entries.forEach { tab ->
                MooToolTab(container.t(tabTitleKey(tab)), selected = session.tab == tab, onClick = {
                    session.invalidate()
                    session.tab = tab
                    session.error = ""
                    refresh()
                })
            }
        }
        when (session.tab) {
            CryptoTab.Symmetric -> SymmetricPanel(container, session, settings, scope, Modifier.weight(1f).fillMaxWidth()) { refresh() }
            CryptoTab.Asymmetric -> AsymmetricPanel(container, session, settings, scope, Modifier.weight(1f).fillMaxWidth()) { refresh() }
            CryptoTab.Digest -> DigestPanel(container, session, scope, Modifier.weight(1f).fillMaxWidth()) { refresh() }
            CryptoTab.Base -> BasePanel(container, session, settings, scope, Modifier.weight(1f).fillMaxWidth()) { refresh() }
            CryptoTab.Random -> RandomPanel(container, session, Modifier.weight(1f).fillMaxWidth()) { refresh() }
        }
        Row(
            modifier = Modifier.fillMaxWidth().height(MooTheme.dimens.statusBar).mooStatusBarBackground().padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                session.error.ifEmpty { session.notice },
                color = if (session.error.isNotEmpty()) colors.danger else colors.textSecondary,
                fontSize = 12.sp
            )
            Spacer(Modifier.weight(1f))
            if(session.busy)MooButton(container.t("common.cancel"),onClick={session.invalidate();session.notice=container.t("common.cancel");refresh()})
            if (detached) Text("detached", color = colors.textSecondary, fontSize = 12.sp)
        }
        }
    }

    if (session.historyOpen) {
        HistoryBrowser(
            container = container,
            toolId = ToolId.Crypto.id,
            title = container.t("common.action.history"),
            onRestore = { item ->
                CryptoHistoryRestore.apply(session, item)
                session.historyOpen = false
                refresh()
            },
            onDismiss = { session.historyOpen = false; refresh() }
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SymmetricPanel(
    container:AppContainer,session:CryptoSession,settings:AppSettings,scope:kotlinx.coroutines.CoroutineScope,
    modifier:Modifier,onChanged:()->Unit
){
    val colors=MooTheme.colors
    val keyLength=CryptoEngine.symmetricKeyUtf8Length(session.symAlgorithm,session.symKey)
    Column(modifier.fillMaxSize().padding(12.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
        FlowRow(horizontalArrangement=Arrangement.spacedBy(8.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
            Text(container.t("crypto.algorithm"),color=colors.textSecondary,fontSize=12.sp,modifier=Modifier.padding(top=8.dp))
            CompactChoice(current=session.symAlgorithm,options=SymmetricAlgorithm.entries,label={when(it){SymmetricAlgorithm.AES_GCM->"AES-256-GCM";SymmetricAlgorithm.AES_EXACT->"AES-ECB";SymmetricAlgorithm.AES->"AES-ECB (Classic)";SymmetricAlgorithm.DES->"DES-ECB";SymmetricAlgorithm.SM4->"SM4-ECB"}},onSelect={session.invalidate();session.symAlgorithm=it;session.symCipher="";session.error="";onChanged()})
            Text(container.t("crypto.key"),color=colors.textSecondary,fontSize=12.sp,modifier=Modifier.padding(top=8.dp))
            MooTextField(session.symKey,{if(it.length<=1024)session.onUserInput{session.symKey=it;session.error="";onChanged()}},modifier=Modifier.width(180.dp),visualTransformation=androidx.compose.ui.text.input.PasswordVisualTransformation(),fieldModifier=Modifier.testTag("crypto-symmetric-key"))
        }
        Text(container.t(when(session.symAlgorithm){SymmetricAlgorithm.AES_GCM->"crypto.gcmHint";SymmetricAlgorithm.AES_EXACT->"crypto.exactHint";else->"crypto.legacyHint"}),color=colors.textMuted,fontSize=11.sp)
        Text(container.t("crypto.privacyHint"),color=colors.textMuted,fontSize=10.sp)
        FlowRow(horizontalArrangement=Arrangement.spacedBy(7.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
            MooButton(container.t("crypto.encrypt"),modifier=Modifier.testTag("crypto-symmetric-encrypt"),prominent=true,p5Toolbar=true,enabled=keyLength.valid&&!session.busy,onClick={
                val algorithm=session.symAlgorithm;val input=session.symPlain;val key=session.symKey
                runCryptoAsync(container,session,scope,"symmetric","encrypt",algorithm.name,onChanged,{CryptoEngine.symmetricEncrypt(algorithm,input,key)}){session.symCipher=it}
            })
            MooButton(container.t("crypto.decrypt"),modifier=Modifier.testTag("crypto-symmetric-decrypt"),p5Toolbar=true,enabled=keyLength.valid&&!session.busy&&session.symCipher.isNotEmpty(),onClick={
                val algorithm=session.symAlgorithm;val input=session.symCipher;val key=session.symKey
                runCryptoAsync(container,session,scope,"symmetric","decrypt",algorithm.name,onChanged,{CryptoEngine.symmetricDecrypt(algorithm,input,key)}){session.symPlain=it}
            })
            MooButton(container.t("crypto.copy"),p5Toolbar=true,enabled=session.symCipher.isNotEmpty(),onClick={session.notice=copyText(session.symCipher,container);onChanged()})
            MooButton(container.t("common.clear"),p5Toolbar=true,onClick={session.invalidate();session.symPlain="";session.symCipher="";session.symKey="";session.error="";session.notice="";onChanged()})
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()){
            val input: @Composable ()->Unit={Column(Modifier.fillMaxSize(),verticalArrangement=Arrangement.spacedBy(6.dp)){
                Text(container.t("crypto.plainText"),color=colors.textMuted,fontSize=11.sp)
                MooTextField(session.symPlain,{if(it.length<=4*1024*1024)session.onUserInput{session.symPlain=it;session.error="";onChanged()}},modifier=Modifier.weight(1f).fillMaxWidth(),singleLine=false,mono=true,fieldModifier=Modifier.testTag("crypto-symmetric-input"))
            }}
            val output: @Composable ()->Unit={Column(Modifier.fillMaxSize(),verticalArrangement=Arrangement.spacedBy(6.dp)){
                Text(container.t("crypto.cipherText"),color=colors.textMuted,fontSize=11.sp)
                MooTextField(session.symCipher,{if(it.length<=4*1024*1024)session.onUserInput{session.symCipher=it;session.error="";onChanged()}},modifier=Modifier.weight(1f).fillMaxWidth(),singleLine=false,mono=true,fieldModifier=Modifier.testTag("crypto-symmetric-output"))
            }}
            if(maxWidth.value<620f){Column(Modifier.fillMaxSize(),verticalArrangement=Arrangement.spacedBy(6.dp)){Column(Modifier.weight(1f).fillMaxWidth()){input()};Column(Modifier.weight(1f).fillMaxWidth()){output()}}}
            else IoTwoPaneRow(container,settings,"crypto-symmetric",240f,240f,0.5f,Modifier.fillMaxSize(),input,output)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AsymmetricPanel(
    container: AppContainer,
    session: CryptoSession,
    settings: AppSettings,
    scope: kotlinx.coroutines.CoroutineScope,
    modifier: Modifier,
    onChanged: () -> Unit
) {
    val colors = MooTheme.colors
    Column(modifier.padding(12.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(container.t("crypto.algorithm"), color = colors.textSecondary, fontSize = 12.sp)
            CompactChoice(
                current = session.asymAlgorithm,
                options = AsymmetricAlgorithm.entries,
                label = { when(it){AsymmetricAlgorithm.RSA_OAEP->"RSA OAEP / SHA-256";AsymmetricAlgorithm.RSA->"RSA PKCS#1 v1.5 (legacy)";AsymmetricAlgorithm.SM2->"SM2 C1C3C2"} },
                onSelect = {
                    session.invalidate();session.asymAlgorithm = it
                    session.error = ""
                    onChanged()
                }
            )
            MooButton(
                if ((session.asymBusy||session.busy)) container.t("common.processing") else container.t("crypto.generateKeyPair"),
                prominent = true,
                p5Toolbar = true,
                enabled = CryptoWiringPresentation.canGenerateKeyPair((session.asymBusy||session.busy)),
                onClick = {
                    val algorithm=session.asymAlgorithm
                    runCryptoAsync(container,session,scope,"asymmetric","generate",algorithm.name,onChanged,{CryptoEngine.generateAsymmetricKeyPair(algorithm)}){
                        session.publicKey=it.publicKey;session.privateKey=it.privateKey;session.notice=container.t("crypto.keyGenerated")
                    }
                }
            )
            MooButton(
                container.t("crypto.restorePublicKey"),
                p5Toolbar = true,
                enabled = CryptoWiringPresentation.canRestorePublicKey(session.privateKey, (session.asymBusy||session.busy)),
                onClick = {
                    val algorithm=session.asymAlgorithm;val key=session.privateKey
                    runCryptoAsync(container,session,scope,"asymmetric","derive",algorithm.name,onChanged,{CryptoEngine.deriveAsymmetricPublicKey(algorithm,key)}){
                        session.publicKey=it;session.notice=container.t("crypto.publicKeyRestored")
                    }
                }
            )
        }
        Text(container.t("crypto.privacyHint"),color=colors.textMuted,fontSize=10.sp)
        val asymKeys = remember(session.asymAlgorithm,session.publicKey,session.privateKey){CryptoEngine.asymmetricKeyStatus(session.asymAlgorithm, session.publicKey, session.privateKey)}
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                container.t(if (asymKeys.publicReady) "crypto.asymPublicReady" else "crypto.asymPublicMissing"),
                color = if (asymKeys.publicReady) colors.textMuted else colors.warning,
                fontSize = 10.sp
            )
            Text(
                container.t(if (asymKeys.privateReady) "crypto.asymPrivateReady" else "crypto.asymPrivateMissing"),
                color = if (asymKeys.privateReady) colors.textMuted else colors.warning,
                fontSize = 10.sp
            )
            when (session.asymAlgorithm) {
                AsymmetricAlgorithm.RSA,AsymmetricAlgorithm.RSA_OAEP -> asymKeys.rsaModulusBits?.let { bits ->
                    Text(
                        container.t("crypto.rsaBits", mapOf("bits" to bits.toString())),
                        color = colors.textMuted,
                        fontSize = 10.sp
                    )
                }
                AsymmetricAlgorithm.SM2 -> {
                    if (asymKeys.sm2PublicBytes != null) {
                        Text(
                            container.t(
                                "crypto.sm2KeyBytes",
                                mapOf("label" to "pub", "current" to asymKeys.sm2PublicBytes.toString(), "required" to "64/65")
                            ),
                            color = if (asymKeys.publicReady) colors.textMuted else colors.warning,
                            fontSize = 10.sp
                        )
                    }
                    if (asymKeys.sm2PrivateBytes != null) {
                        Text(
                            container.t(
                                "crypto.sm2KeyBytes",
                                mapOf("label" to "priv", "current" to asymKeys.sm2PrivateBytes.toString(), "required" to "32")
                            ),
                            color = if (asymKeys.privateReady) colors.textMuted else colors.warning,
                            fontSize = 10.sp
                        )
                    }
                }
            }
        }
        IoTwoPaneRow(
            container = container,
            settings = settings,
            paneKey = "crypto-key-pair",
            minLeft = 260f,
            minRight = 260f,
            defaultLeftFraction = 0.5f,
            modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp),
            left = {
                LabeledField(session, container.t("crypto.publicKey"), session.publicKey, { if(it.length<=16384){session.publicKey = it; onChanged()} }, Modifier.fillMaxSize().height(140.dp))
            },
            right = {
                LabeledField(session, container.t("crypto.privateKey"), session.privateKey, { if(it.length<=16384){session.privateKey = it; onChanged()} }, Modifier.fillMaxSize().height(140.dp))
            }
        )
        Row(Modifier.fillMaxWidth().heightIn(min = 160.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LabeledField(session, container.t("crypto.plainText"), session.asymPlain, { session.asymPlain = it; onChanged() }, Modifier.weight(1f).height(160.dp))
            LabeledField(session, container.t("crypto.cipherOrSignature"), session.asymCipher, { session.asymCipher = it; onChanged() }, Modifier.weight(1f).height(160.dp))
        }
        FlowRow(
            modifier = Modifier.mooCryptoAsymActions(),
            horizontalArrangement = Arrangement.spacedBy(7.dp, Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(7.dp)
        ) {
            MooButton(
                container.t("crypto.publicEncrypt"),
                p5Toolbar = true,
                enabled = CryptoWiringPresentation.publicEncryptActionEnabled(asymKeys, (session.asymBusy||session.busy)),
                onClick = {
                val alg=session.asymAlgorithm;val input=session.asymPlain;val key=session.publicKey
                runCryptoAsync(container,session,scope,"asymmetric","publicEncrypt",alg.name,onChanged,{CryptoEngine.asymmetricEncrypt(alg,input,key)}){session.asymCipher=it}
            },
            )
            MooButton(
                container.t("crypto.privateDecrypt"),
                p5Toolbar = true,
                enabled = CryptoWiringPresentation.privateDecryptActionEnabled(asymKeys, (session.asymBusy||session.busy)),
                onClick = {
                val alg=session.asymAlgorithm;val input=session.asymCipher;val key=session.privateKey
                runCryptoAsync(container,session,scope,"asymmetric","privateDecrypt",alg.name,onChanged,{CryptoEngine.asymmetricDecrypt(alg,input,key)}){session.asymPlain=it}
            },
            )
            MooButton(
                container.t("crypto.privateEncrypt"),
                enabled = CryptoWiringPresentation.privateEncryptActionEnabled(
                    session.asymAlgorithm,
                    asymKeys,
                    (session.asymBusy||session.busy),
                ),
                p5Toolbar = true,
                onClick = {
                val input=session.asymPlain;val key=session.privateKey
                runCryptoAsync(container,session,scope,"asymmetric","privateEncrypt","RSA",onChanged,{CryptoEngine.privateEncrypt(input,key)}){session.asymCipher=it}
            })
            MooButton(
                container.t("crypto.publicDecrypt"),
                enabled = CryptoWiringPresentation.publicDecryptActionEnabled(
                    session.asymAlgorithm,
                    asymKeys,
                    (session.asymBusy||session.busy),
                ),
                p5Toolbar = true,
                onClick = {
                val input=session.asymCipher;val key=session.publicKey
                runCryptoAsync(container,session,scope,"asymmetric","publicDecrypt","RSA",onChanged,{CryptoEngine.publicDecrypt(input,key)}){session.asymPlain=it}
            })
            MooButton(
                container.t("crypto.sign"),
                p5Toolbar = true,
                enabled = CryptoWiringPresentation.signActionEnabled(asymKeys, (session.asymBusy||session.busy)),
                onClick = {
                val alg=session.asymAlgorithm;val input=session.asymPlain;val key=session.privateKey;val pub=session.publicKey
                runCryptoAsync(container,session,scope,"asymmetric","sign",alg.name,onChanged,{CryptoEngine.signContent(alg,input,key,pub)}){session.asymCipher=it}
            },
            )
            MooButton(
                container.t("crypto.verify"),
                p5Toolbar = true,
                enabled = CryptoWiringPresentation.verifyActionEnabled(
                    asymKeys,
                    session.asymPlain,
                    session.asymCipher,
                    (session.asymBusy||session.busy),
                ),
                onClick = {
                val alg=session.asymAlgorithm;val input=session.asymPlain;val sig=session.asymCipher;val key=session.publicKey
                runCryptoAsync(container,session,scope,"asymmetric","verify",alg.name,onChanged,{CryptoEngine.verifySignature(alg,input,sig,key)}){
                    val notice=container.t(if(it)"crypto.verified" else "crypto.notVerified")
                    session.notice=notice;if(it)container.toastSuccess(notice)else notifyCryptoVerifyFailure(container,session,notice)
                }
            })
            MooButton(
                container.t("crypto.copy"),
                p5Toolbar = true,
                enabled = CryptoWiringPresentation.cipherCopyActionEnabled(session.asymCipher),
                onClick = { session.notice = copyText(session.asymCipher, container); onChanged() },
            )
        }
    }
}

@Composable
private fun DigestPanel(
    container: AppContainer,
    session: CryptoSession,
    scope: kotlinx.coroutines.CoroutineScope,
    modifier: Modifier,
    onChanged: () -> Unit
) {
    val colors = MooTheme.colors
    Column(modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().desktopFileDropTarget { files ->
                digestPickedFile(container, session, scope, files.first(), onChanged)
            },
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(container.t("crypto.algorithm"), color = colors.textSecondary, fontSize = 12.sp)
            CompactChoice(
                current = session.digestAlgorithm,
                options = DigestAlgorithm.entries,
                label = { digestLabel(it) },
                onSelect = {
                    session.invalidate();session.digestAlgorithm = it
                    onChanged()
                }
            )
            MooButton(container.t("crypto.textDigest"), prominent = true, p5Toolbar = true, enabled=!session.busy, onClick = {
                val algorithm=session.digestAlgorithm;val input=session.digestInput
                runCryptoAsync(container,session,scope,"digest","text",digestLabel(algorithm),onChanged,{CryptoEngine.digestText(algorithm,input)}){session.digestOutput=it;session.digestFileName=""}
            })
            MooButton(container.t("crypto.fileDigest"), p5Toolbar = true, onClick = {
                val file = chooseFileWithExportDirectory(
                    container,
                    save = false,
                    title = container.t("crypto.fileDigest"),
                ) ?: return@MooButton
                digestPickedFile(container, session, scope, file, onChanged)
            })
            SelectedFileName(session.digestFileName, Modifier.weight(1f, fill = false))
        }
        LabeledField(session, container.t("crypto.digestInput"), session.digestInput, { session.invalidate();session.digestInput = it; onChanged() }, Modifier.weight(1f).fillMaxWidth())
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(container.t("crypto.digestResult"), color = colors.textMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
            Text(session.digestOutput.ifEmpty { "—" }, color = colors.textBody, fontSize = 11.sp, modifier = Modifier.weight(1f))
            MooGhostButton(
                container.t("crypto.copy"),
                enabled = CryptoWiringPresentation.cipherCopyActionEnabled(session.digestOutput),
                onClick = { session.notice = copyText(session.digestOutput, container); onChanged() },
                size = 24.dp,
            ) {
                Text("⎘", color = colors.textMuted, fontSize = 12.sp)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BasePanel(container:AppContainer,session:CryptoSession,settings:AppSettings,scope:kotlinx.coroutines.CoroutineScope,modifier:Modifier,onChanged:()->Unit){
    val colors=MooTheme.colors
    Column(modifier.fillMaxSize().padding(12.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
        FlowRow(horizontalArrangement=Arrangement.spacedBy(8.dp),verticalArrangement=Arrangement.spacedBy(6.dp)){
            CompactChoice(current=session.baseAlgorithm,options=BaseAlgorithm.entries,label={it.name},onSelect={session.invalidate();session.baseAlgorithm=it;onChanged()})
            MooButton(container.t("crypto.encode"),prominent=true,enabled=!session.busy&&session.basePlain.isNotEmpty(),onClick={
                val algorithm=session.baseAlgorithm;val input=session.basePlain
                runCryptoAsync(container,session,scope,"base","encode",algorithm.name,onChanged,{CryptoEngine.encodeBase(algorithm,input)}){session.baseCipher=it}
            })
            MooButton(container.t("crypto.decode"),enabled=!session.busy&&session.baseCipher.isNotEmpty(),onClick={
                val algorithm=session.baseAlgorithm;val input=session.baseCipher
                runCryptoAsync(container,session,scope,"base","decode",algorithm.name,onChanged,{CryptoEngine.decodeBase(algorithm,input)}){session.basePlain=it}
            })
            MooButton(container.t("crypto.copy"),enabled=session.baseCipher.isNotEmpty(),onClick={session.notice=copyText(session.baseCipher,container);onChanged()})
        }
        Text(container.t("crypto.privacyHint"),color=colors.textMuted,fontSize=10.sp)
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()){
            val l:@Composable ()->Unit={LabeledField(session,container.t("crypto.plainText"),session.basePlain,{session.basePlain=it;onChanged()},Modifier.fillMaxSize())}
            val r:@Composable ()->Unit={LabeledField(session,session.baseAlgorithm.name,session.baseCipher,{session.baseCipher=it;onChanged()},Modifier.fillMaxSize())}
            if(maxWidth.value<620f)Column(Modifier.fillMaxSize(),verticalArrangement=Arrangement.spacedBy(8.dp)){Column(Modifier.weight(1f).fillMaxWidth()){l()};Column(Modifier.weight(1f).fillMaxWidth()){r()}}
            else IoTwoPaneRow(container,settings,"crypto-base",240f,240f,.5f,Modifier.fillMaxSize(),l,r)
        }
    }
}

@Composable
private fun RandomPanel(container: AppContainer, session: CryptoSession, modifier: Modifier, onChanged: () -> Unit) {
    val colors = MooTheme.colors
    Column(modifier.padding(14.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(0.dp)) {
        Row(
            modifier = Modifier.padding(bottom = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(9.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(container.t("crypto.length"), color = colors.textMuted, fontSize = 11.sp)
            MooTextField(session.randomLength.toString(), { value ->
                session.randomLength = value.toIntOrNull() ?: session.randomLength
                onChanged()
            }, modifier = Modifier.width(100.dp), compact = true)
        }
        RandomRow(container, container.t("crypto.random.uuid"), session.uuid, RandomKind.Uuid, session.randomLength) {
            generateRandom(container, session, RandomKind.Uuid)
            onChanged()
        }
        RandomRow(container, container.t("crypto.random.digits"), session.digits, RandomKind.Digits, session.randomLength) {
            generateRandom(container, session, RandomKind.Digits)
            onChanged()
        }
        RandomRow(container, container.t("crypto.random.string"), session.randomText, RandomKind.String, session.randomLength) {
            generateRandom(container, session, RandomKind.String)
            onChanged()
        }
        RandomRow(container, container.t("crypto.random.password"), session.password, RandomKind.Password, session.randomLength) {
            generateRandom(container, session, RandomKind.Password)
            onChanged()
        }
    }
}

@Composable
private fun RandomRow(
    container: AppContainer,
    label: String,
    value: String,
    kind: RandomKind,
    randomLength: Int,
    onGenerate: () -> Unit,
) {
    val colors = MooTheme.colors
    Row(
        Modifier.fillMaxWidth().mooCryptoRandomRow().padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(label, color = colors.textBody, fontSize = 12.sp, modifier = Modifier.width(124.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(
            value.ifEmpty { "—" },
            color = colors.textBody,
            fontSize = 11.sp,
            fontFamily = FontFamily.Monospace,
            modifier = Modifier.weight(1f).heightIn(min = 34.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(colors.workspace)
                .border(1.dp, colors.borderControl, RoundedCornerShape(6.dp))
                .padding(horizontal = 10.dp, vertical = 8.dp)
        )
        MooGhostButton(
            container.t("crypto.copy"),
            enabled = CryptoWiringPresentation.randomCopyActionEnabled(value),
            onClick = { copyText(value, container) },
            size = 32.dp,
        ) {
            Text("⎘", color = colors.textMuted, fontSize = 13.sp)
        }
        MooButton(
            container.t("crypto.generate"),
            prominent = true,
            p5Toolbar = true,
            enabled = CryptoWiringPresentation.randomGenerateActionEnabled(kind, randomLength),
            onClick = onGenerate,
            modifier = Modifier.width(84.dp),
        )
    }
    Box(Modifier.fillMaxWidth().height(1.dp).background(colors.borderSoft))
}

@Composable
private fun <T> CompactChoice(
    current: T,
    options: Iterable<T>,
    label: (T) -> String,
    onSelect: (T) -> Unit
) {
    var open by remember { mutableStateOf(false) }
    Box {
        MooButton(label(current), onClick = { open = true }, p5Toolbar = true)
        MooMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { option ->
                MooMenuItem(onClick = {
                    open = false
                    onSelect(option)
                }) {
                    Text(label(option))
                }
            }
        }
    }
}

@Composable
private fun LabeledField(
    session: CryptoSession,
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Text(label, color = MooTheme.colors.textMuted, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
        MooTextField(
            value,
            { new -> if(new.length<=4*1024*1024)session.onUserInput { onChange(new) } },
            modifier = Modifier.weight(1f).fillMaxWidth(),
            singleLine = false
        )
    }
}

private fun tabTitleKey(tab: CryptoTab): String = when (tab) {
    CryptoTab.Symmetric -> "crypto.tab.symmetric"
    CryptoTab.Asymmetric -> "crypto.tab.asymmetric"
    CryptoTab.Digest -> "crypto.tab.digest"
    CryptoTab.Base -> "crypto.tab.base"
    CryptoTab.Random -> "crypto.tab.random"
}

private fun digestPickedFile(
    container: AppContainer,
    session: CryptoSession,
    scope: kotlinx.coroutines.CoroutineScope,
    file: java.io.File,
    onChanged: () -> Unit
) {
    val request=session.begin()?:return
    val algorithm=session.digestAlgorithm;val path=file.toPath()
    session.notice=container.t("common.processing");session.error="";onChanged()
    scope.launch{
        val result=withContext(Dispatchers.Default){runCatching{CryptoEngine.digestFile(algorithm,path){!session.current(request)}}}
        if(!session.finish(request))return@launch
        result.onSuccess{digest->
            session.digestFileName=file.name;session.digestOutput=digest;session.notice=container.t("crypto.fileDigest")
            saveHistory(container,"digest","file",digestLabel(algorithm),"","")
        }.onFailure{error->session.notice="";notifyCryptoFailure(container,session,messageFor(container,error),error)}
        onChanged()
    }
}

private fun digestLabel(algorithm: DigestAlgorithm): String = when (algorithm) {
    DigestAlgorithm.MD5 -> "MD5"
    DigestAlgorithm.SHA1 -> "SHA-1"
    DigestAlgorithm.SHA256 -> "SHA-256"
    DigestAlgorithm.SHA384 -> "SHA-384"
    DigestAlgorithm.SHA512 -> "SHA-512"
    DigestAlgorithm.SM3 -> "SM3"
}

private fun <T> runCryptoAsync(
    container:AppContainer, session:CryptoSession, scope:kotlinx.coroutines.CoroutineScope,
    tab:String, operation:String, algorithm:String, onChanged:()->Unit,
    compute:()->T, publish:(T)->Unit
){
    val request=session.begin()?:return
    session.notice=container.t("common.processing");session.error="";onChanged()
    scope.launch{
        val result=withContext(Dispatchers.Default){runCatching(compute)}
        if(!session.finish(request))return@launch
        result.onSuccess{value->session.notice=algorithm;publish(value);saveHistory(container,tab,operation,algorithm,"","")}
            .onFailure{error->session.notice="";notifyCryptoFailure(container,session,messageFor(container,error),error)}
        onChanged()
    }
}

private fun saveHistory(
    container: AppContainer,
    tab: String,
    operation: String,
    algorithm: String,
    input: String,
    output: String
) {
    val label = when (operation) {
        "encrypt" -> container.t("crypto.encrypt")
        "decrypt" -> container.t("crypto.decrypt")
        "publicEncrypt" -> container.t("crypto.publicEncrypt")
        "privateDecrypt" -> container.t("crypto.privateDecrypt")
        "privateEncrypt" -> container.t("crypto.privateEncrypt")
        "publicDecrypt" -> container.t("crypto.publicDecrypt")
        "sign" -> container.t("crypto.sign")
        "text" -> container.t("crypto.digest")
        "file" -> container.t("crypto.fileDigest")
        "encode" -> container.t("crypto.encode")
        "decode" -> container.t("crypto.decode")
        "uuid" -> container.t("crypto.random.uuid")
        "digits" -> container.t("crypto.random.digits")
        "string" -> container.t("crypto.random.string")
        "password" -> container.t("crypto.random.password")
        else -> algorithm
    }
    val options = CryptoHistoryMetadata.encode(tab, operation, algorithm)
    val payload = com.rememberber.mootool.next.compose.storage.HistoryPrivacy.crypto(operation, input, output)
    container.history.save(ToolId.Crypto.id, "$algorithm $label", label, payload.input, payload.output, options)
}

private fun generateRandom(container: AppContainer, session: CryptoSession, kind: RandomKind) {
    runCatching {
        val output = when (kind) {
            RandomKind.Uuid -> CryptoEngine.randomUuid()
            RandomKind.Digits -> CryptoEngine.randomDigits(session.randomLength)
            RandomKind.String -> CryptoEngine.randomString(session.randomLength)
            RandomKind.Password -> CryptoEngine.randomPassword(session.randomLength)
        }
        when (kind) {
            RandomKind.Uuid -> session.uuid = output
            RandomKind.Digits -> session.digits = output
            RandomKind.String -> session.randomText = output
            RandomKind.Password -> session.password = output
        }
        session.error = ""
        session.notice = container.t("crypto.generate")
        container.toastSuccess(session.notice)
        val operation = kind.name.lowercase()
        saveHistory(container, "random", operation, kind.name, if (kind == RandomKind.Uuid) "" else session.randomLength.toString(), output)
        val length = RandomWiringPresentation.persistedRandomLength(session.randomLength)
        if (container.settings.value.tools.randomStringLength != length) {
            container.updateSettings { current -> current.copy(tools = current.tools.copy(randomStringLength = length)) }
        }
    }.onFailure { error ->
        session.notice = ""
        notifyCryptoFailure(container, session, messageFor(container, error), error)
    }
}

private fun notifyCryptoFailure(
    container: AppContainer,
    session: CryptoSession,
    message: String,
    error: Throwable,
) {
    session.error = message
    if (CryptoWiringPresentation.shouldToastOperationFailure(error)) {
        container.toastError(message)
    }
}

private fun notifyCryptoVerifyFailure(container: AppContainer, session: CryptoSession, message: String) {
    session.error = message
    if (CryptoWiringPresentation.shouldToastVerifyFailure()) {
        container.toastError(message)
    }
}

private fun messageFor(container: AppContainer, error: Throwable): String {
    val code = (error as? CryptoException)?.code
    return when (code) {
        "invalid-hex" -> container.t("crypto.error.hex")
        "invalid-base64", "invalid-base32", "invalid-base" -> container.t("crypto.error.base")
        "invalid-key" -> container.t("crypto.error.key", mapOf("message" to ""))
        "decrypt","authentication","invalid-envelope" -> container.t("crypto.error.decrypt")
        "invalid-length" -> container.t("crypto.error.length")
        "too-large" -> container.t("crypto.error.large", mapOf("message" to (error.message ?: "")))
        "rsa-only" -> container.t("crypto.rsaOnly")
        "invalid-cipher" -> container.t("crypto.error.cipher")
        else -> container.t("crypto.error.generic")
    }
}

private fun copyText(value: String, container: AppContainer): String {
    if (value.isEmpty()) return container.t("crypto.nothingToCopy")
    return if (container.copyText(value)) container.t("json.notice.copied") else container.t("crypto.error.generic")
}


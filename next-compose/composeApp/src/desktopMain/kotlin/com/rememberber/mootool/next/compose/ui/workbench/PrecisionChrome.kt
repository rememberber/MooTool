package com.rememberber.mootool.next.compose.ui.workbench

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rememberber.mootool.next.compose.app.AppContainer
import com.rememberber.mootool.next.compose.app.ToolRegistry
import com.rememberber.mootool.next.compose.app.ProductIdentity
import com.rememberber.mootool.next.compose.model.ToolId
import com.rememberber.mootool.next.compose.ui.components.MooButton
import com.rememberber.mootool.next.compose.ui.icons.ToolIcon
import com.rememberber.mootool.next.compose.ui.theme.MooTheme

internal fun precisionWorkspaceTabs(active:ToolId,recent:List<String>):List<ToolId> = (listOf(ToolId.Mootool,ToolId.Json,ToolId.QuickNote,active)+recent.mapNotNull(ToolId::fromId)).distinct().take(7)

@Composable internal fun PrecisionHeader(container:AppContainer,active:ToolId,settingsOpen:Boolean,compact:Boolean){
    val c=MooTheme.colors;val settings by container.settings.collectAsState();val dark=MooTheme.dark
    Column(Modifier.fillMaxWidth().testTag("precision-chrome").background(c.surfaceCard)) {
        Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal=14.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(9.dp)) {
            if(!compact){Text("PRECISION",fontSize=11.sp,fontWeight=FontWeight.SemiBold,color=c.accent);Text("/",color=c.textMuted)}
            Text(if(settingsOpen)container.t("app.nav.settings") else container.t(ToolRegistry.byId.getValue(active).titleKey),color=c.textPrimary,fontSize=13.sp,modifier=Modifier.weight(1f),maxLines=1,overflow=TextOverflow.Ellipsis)
            MooButton(container.t("precision.search")+if(compact)"" else "   "+settings.shortcuts.search.replace("Meta+",if(System.getProperty("os.name").contains("Mac",true))"⌘" else "Ctrl+"),onClick={container.setSearchOpen(true)},modifier=Modifier.testTag("precision-command-search"),dense=true)
            MooButton(container.t(if(dark)"precision.theme.light" else "precision.theme.dark"),onClick={container.updateSettings{it.copy(appearance=it.appearance.copy(theme=if(dark)"light" else "dark"))}},dense=true)
            MooButton(container.t("app.nav.settings"),onClick={container.openSettings(!settingsOpen)},modifier=Modifier.testTag("precision-settings"),dense=true)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.borderSoft))
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal=10.dp,vertical=5.dp),horizontalArrangement=Arrangement.spacedBy(4.dp),verticalAlignment=Alignment.CenterVertically){
            precisionWorkspaceTabs(active,settings.workspace.recentToolIds).forEach{id->
                val selected=!settingsOpen&&active==id;val label=container.t(ToolRegistry.byId.getValue(id).titleKey)
                Row(Modifier.testTag("precision-tab-${id.id}").clip(RoundedCornerShape(6.dp)).background(if(selected)c.selected else c.surfaceCard).border(1.dp,if(selected)c.borderControl else c.surfaceCard,RoundedCornerShape(6.dp)).semantics{this.selected=selected}.clickable(role=Role.Tab){container.openTool(id)}.padding(horizontal=10.dp,vertical=7.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                    ToolIcon(id,if(selected)c.accent else c.textMuted,size=16.dp);Text(label,color=if(selected)c.accentAction else c.textSecondary,fontSize=12.sp,maxLines=1)
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.borderSoft))
    }
}

@Composable internal fun PrecisionStatus(container:AppContainer){val c=MooTheme.colors;val status by container.status.collectAsState();Row(Modifier.fillMaxWidth().height(25.dp).background(c.surfaceCard).padding(horizontal=12.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)){Canvas(Modifier.size(6.dp)){drawCircle(c.success)};Text(container.t("precision.local"),color=c.textSecondary,fontSize=11.sp);Text(status,color=c.textSecondary,fontSize=11.sp,modifier=Modifier.weight(1f),maxLines=1,overflow=TextOverflow.Ellipsis);Text(ProductIdentity.VERSION,color=c.textMuted,fontSize=11.sp)}}

@Composable internal fun PrecisionMark(modifier:Modifier=Modifier){val ink=MooTheme.colors.accent;Canvas(modifier){val step=10.dp.toPx();for(x in 0..(size.width/step).toInt())for(y in 0..(size.height/step).toInt())drawCircle(ink.copy(alpha=.18f),radius=.75.dp.toPx(),center=Offset(x*step+step/2,y*step+step/2));val r=size.minDimension*.36f;drawCircle(ink.copy(alpha=.30f),r,style=Stroke(1.dp.toPx()));drawCircle(ink.copy(alpha=.45f),r*.68f,style=Stroke(1.dp.toPx()));drawLine(ink.copy(alpha=.3f),Offset(center.x-r*1.2f,center.y),Offset(center.x+r*1.2f,center.y),1.dp.toPx());drawLine(ink.copy(alpha=.3f),Offset(center.x,center.y-r*1.2f),Offset(center.x,center.y+r*1.2f),1.dp.toPx());drawCircle(ink,3.dp.toPx())}}

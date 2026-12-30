package com.rememberber.mootool.next.compose.app

import com.rememberber.mootool.next.compose.domain.ColorEngine
import com.rememberber.mootool.next.compose.domain.ImageEngine
import com.rememberber.mootool.next.compose.domain.ScreenCaptureFailureMessages
import com.rememberber.mootool.next.compose.domain.ScreenColorPicker
import com.rememberber.mootool.next.compose.domain.ScreenColorSampler
import com.rememberber.mootool.next.compose.domain.ScreenPickerCopy
import com.rememberber.mootool.next.compose.domain.ScreenRegionPicker
import com.rememberber.mootool.next.compose.model.ToolId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.swing.Swing
import kotlinx.coroutines.withContext

object TrayDesktopActions {
    fun pickColor(container: AppContainer, showWindow: () -> Unit) {
        showWindow();container.openTool(ToolId.ColorBoard)
        val session=container.sessionManager.colorSession();if(session.picking)return
        val generation=++session.pickGeneration
        session.picking=true;session.error="";session.notice=container.t("common.processing");container.sessionManager.bump()
        val copy=ScreenPickerCopy(container.t("color.pickerOverlayHint"),container.t("color.pickerOverlayKeys"))
        container.scope.launch(Dispatchers.Swing) {
            try{
                val shot=withContext(Dispatchers.Default){ScreenColorSampler.captureAllScreens()}
                if(session.pickGeneration!=generation)return@launch
                ScreenColorPicker.show(shot,copy,onPicked={color->
                    if(session.pickGeneration==generation){session.picking=false;session.primary=color;session.code=ColorEngine.formatColor(color,session.format);session.notice=container.t("color.picker");session.error="";container.sessionManager.persistColor();container.sessionManager.bump()}
                },onCancel={if(session.pickGeneration==generation){session.picking=false;session.notice=container.t("color.pickerCancelled");session.error="";container.sessionManager.bump()}})
            }catch(error:Exception){if(session.pickGeneration==generation){session.picking=false;session.notice="";if(error !is kotlinx.coroutines.CancellationException)session.error=ScreenCaptureFailureMessages.trayCaptureMessage({container.t(it)},error);container.sessionManager.bump()}}
        }
    }
    fun captureScreenshot(container: AppContainer, showWindow: () -> Unit) {
        showWindow();container.openTool(ToolId.Image)
        val session=container.sessionManager.imageSession();if(session.busy)return
        val generation=++session.workGeneration;val library=container.imageLibrary
        fun current()=session.workGeneration==generation&&!session.cancelled
        session.busy=true;session.cancelled=false;session.error="";session.notice=container.t("common.processing");container.sessionManager.bump()
        container.scope.launch(Dispatchers.Swing) {
            try{
                val shot=withContext(Dispatchers.Default){ScreenColorSampler.captureAllScreens()}
                if(!current()){if(session.completeWork(generation))container.sessionManager.bump();return@launch}
                ScreenRegionPicker.show(shot,container::t,onPicked={region->
                    if(current())container.scope.launch(Dispatchers.Swing){
                        try{
                            val asset=withContext(Dispatchers.IO){if(!current())throw kotlinx.coroutines.CancellationException("Cancelled");library.save(ImageEngine.timestampName("Screenshot"),region,false)}
                            if(current()){session.currentName=asset.name;session.selectedNames=listOf(asset.name);session.libraryRevision++;session.notice=container.t("image.imported");session.error="";container.sessionManager.persistImage()}
                        }catch(error:Exception){if(current()&&error !is kotlinx.coroutines.CancellationException)session.error=ScreenCaptureFailureMessages.trayCaptureMessage({container.t(it)},error)}
                        finally{if(session.completeWork(generation))container.sessionManager.bump()}
                    } else if(session.completeWork(generation))container.sessionManager.bump()
                },onCancel={if(session.completeWork(generation)){session.notice=container.t("image.captureCancelled");session.error="";container.sessionManager.bump()}})
            }catch(error:Exception){if(session.completeWork(generation)){session.notice="";if(!session.cancelled&&error !is kotlinx.coroutines.CancellationException)session.error=ScreenCaptureFailureMessages.trayCaptureMessage({container.t(it)},error);container.sessionManager.bump()}}
        }
    }

    fun openHostProfile(container: AppContainer, id: String, showWindow: () -> Unit) {
        showWindow()
        val profile = container.hostProfiles.get(id) ?: return
        val session = container.sessionManager.hostSession()
        session.selectedId = profile.id
        session.name = profile.name
        session.content = profile.content
        session.savedName = profile.name
        session.savedContent = profile.content
        session.applyConfirm = false
        container.openTool(ToolId.Host)
        container.sessionManager.bump()
    }
}

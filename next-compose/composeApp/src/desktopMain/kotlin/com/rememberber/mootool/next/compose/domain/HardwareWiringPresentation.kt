package com.rememberber.mootool.next.compose.domain

import kotlinx.coroutines.CancellationException

/** F25 系统信息采集工具栏启用守卫（可单测）。 */
object HardwareWiringPresentation {
    fun refreshEnabled(loading: Boolean): Boolean = !loading

    fun refreshActionEnabled(loading: Boolean): Boolean = refreshEnabled(loading)

    fun copyReportEnabled(loading: Boolean, hasGroups: Boolean): Boolean = !loading && hasGroups

    fun copyReportActionEnabled(loading: Boolean, hasGroups: Boolean): Boolean =
        copyReportEnabled(loading, hasGroups)

    fun interfacesCommandEnabled(loading: Boolean, running: Boolean): Boolean = !loading && !running

    sealed interface CollectOutcome {
        data class Success(val snapshot: HardwareSnapshot) : CollectOutcome
        data class Failure(val error: Throwable) : CollectOutcome
    }

    fun runCollect(loadSampleMs: Long = 200, revealSensitive: Boolean = false): CollectOutcome =
        runCatching { HardwareEngine.collect(loadSampleMs,revealSensitive) }.fold(
            onSuccess = { CollectOutcome.Success(it) },
            onFailure = { CollectOutcome.Failure(it) },
        )

    fun shouldToastCollectFailure(error: Throwable): Boolean = error !is CancellationException

    fun shouldToastLocalFailure(): Boolean = true
}

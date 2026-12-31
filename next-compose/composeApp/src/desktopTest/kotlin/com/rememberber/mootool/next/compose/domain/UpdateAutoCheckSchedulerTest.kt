package com.rememberber.mootool.next.compose.domain

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest

/** Virtual coroutine time, not competing real sleeps on a loaded hosted runner. */
@OptIn(ExperimentalCoroutinesApi::class)
class UpdateAutoCheckSchedulerTest {
    @Test fun timingMatchesElectron() {
        assertEquals(2_500L, UpdateAutoCheckTiming.STARTUP_DELAY_MS)
        assertEquals(3_600_000L, UpdateAutoCheckTiming.INTERVAL_MS)
    }

    @Test fun runsCheckAfterStartupDelayWhenEnabled() = runTest {
        var checks=0
        val scheduler=UpdateAutoCheckScheduler(this,{true},{true},{checks++})
        try {
            scheduler.reconfigure()
            runCurrent()
            advanceTimeBy(UpdateAutoCheckTiming.STARTUP_DELAY_MS-1)
            runCurrent()
            assertEquals(0,checks)
            advanceTimeBy(1)
            runCurrent()
            assertEquals(1,checks)
            advanceTimeBy(UpdateAutoCheckTiming.INTERVAL_MS-1)
            runCurrent()
            assertEquals(1,checks)
        } finally { scheduler.stop() }
    }

    @Test fun passesLatestAutoDownloadFlagOnEachCheck() = runTest {
        var autoDownload=false
        val flags=mutableListOf<Boolean>()
        val scheduler=UpdateAutoCheckScheduler(this,{true},{autoDownload},{flags+=it})
        try {
            scheduler.reconfigure()
            advanceTimeBy(UpdateAutoCheckTiming.STARTUP_DELAY_MS)
            runCurrent()
            assertEquals(listOf(false),flags)
            autoDownload=true
            advanceTimeBy(UpdateAutoCheckTiming.INTERVAL_MS)
            runCurrent()
            assertEquals(listOf(false,true),flags)
        } finally { scheduler.stop() }
    }

    @Test fun doesNotScheduleWhenDisabled() = runTest {
        var checks=0
        val scheduler=UpdateAutoCheckScheduler(this,{false},{false},{checks++})
        try{
            scheduler.reconfigure()
            advanceTimeBy(UpdateAutoCheckTiming.STARTUP_DELAY_MS+UpdateAutoCheckTiming.INTERVAL_MS*2)
            runCurrent()
            assertEquals(0,checks)
        }finally{scheduler.stop()}
    }

    @Test fun disablingAndRestartingCancelsOldScheduleAndStopCancelsPeriodicCheck()=runTest {
        var checks=0;var enabled=true
        val scheduler=UpdateAutoCheckScheduler(this,{enabled},{true},{checks++})
        try {
            scheduler.reconfigure()
            advanceTimeBy(1_000)
            enabled=false;scheduler.reconfigure()
            advanceTimeBy(2_000);runCurrent()
            assertEquals(0,checks)
            enabled=true;scheduler.reconfigure()
            advanceTimeBy(2_499);runCurrent()
            assertEquals(0,checks)
            advanceTimeBy(1);runCurrent();assertEquals(1,checks)
            scheduler.stop()
            advanceTimeBy(UpdateAutoCheckTiming.INTERVAL_MS*2);runCurrent()
            assertEquals(1,checks)
        }finally{scheduler.stop()}
    }
}

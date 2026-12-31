package com.rememberber.mootool.next.compose.domain

import com.rememberber.mootool.next.compose.model.HistoryRecord
import com.rememberber.mootool.next.compose.sessions.HostSession

object HostHistoryRestore {
    fun apply(session: HostSession, item: HistoryRecord) {
        if(item.operation==HostHistoryMetadata.OPERATION_APPLY&&item.input.isBlank())return
        session.content = item.input
        session.error = ""
    }
}

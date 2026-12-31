package com.rememberber.mootool.next.compose.storage

import com.rememberber.mootool.next.compose.app.AppDirectories
import com.rememberber.mootool.next.compose.app.ProductIdentity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.nio.file.Files
import java.nio.file.LinkOption

/** A data root belongs to this product; never overwrite another product or a future schema. */
object ProductMarker {
    fun validate(directories: AppDirectories) {
        val marker = directories.productMarker
        if (!Files.exists(marker, LinkOption.NOFOLLOW_LINKS)) return
        check(Files.isRegularFile(marker, LinkOption.NOFOLLOW_LINKS) && Files.size(marker) in 1..4096) {
            "Invalid product data marker"
        }
        val info = runCatching { Json.parseToJsonElement(Files.readString(marker)).jsonObject }
            .getOrElse { throw IllegalStateException("Invalid product data marker", it) }
        check(info["productId"]?.jsonPrimitive?.content == ProductIdentity.PRODUCT_ID) {
            "Data root belongs to another product"
        }
        val schema = info["schemaVersion"]?.jsonPrimitive?.intOrNull
        check(schema != null && schema in 1..ProductIdentity.SCHEMA_VERSION) {
            "Unsupported product data schema"
        }
    }

    fun refresh(directories: AppDirectories) {
        validate(directories)
        val marker = """
            {
              "productId": "${ProductIdentity.PRODUCT_ID}",
              "schemaVersion": ${ProductIdentity.SCHEMA_VERSION},
              "appVersion": "${ProductIdentity.VERSION}"
            }
        """.trimIndent()
        if (!Files.exists(directories.productMarker) || Files.readString(directories.productMarker) != marker) {
            SettingsRepository.atomicWrite(directories.productMarker, marker)
        }
    }
}

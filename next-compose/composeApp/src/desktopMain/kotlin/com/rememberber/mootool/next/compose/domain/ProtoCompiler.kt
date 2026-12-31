package com.rememberber.mootool.next.compose.domain

import com.google.protobuf.DescriptorProtos
import com.google.protobuf.Descriptors
import com.google.protobuf.DynamicMessage
import com.google.protobuf.InvalidProtocolBufferException
import com.google.protobuf.util.JsonFormat
import java.nio.file.Files
import java.nio.file.Path
import java.io.ByteArrayOutputStream
import java.nio.charset.StandardCharsets
import java.util.concurrent.atomic.AtomicBoolean
import java.nio.file.attribute.PosixFilePermission
import java.util.EnumSet
import java.util.concurrent.TimeUnit

internal object ProtoCompiler {
    const val VERSION = "4.29.3"
    const val MAX_PROTO_BYTES = 1_048_576
    const val TIMEOUT_MS = 8_000L

    private const val MAX_DESCRIPTOR_BYTES = 8_388_608
    private const val MAX_DIAGNOSTIC_BYTES = 65_536

    fun descriptorFor(protoContent: String, messageName: String): Descriptors.Descriptor {
        if (protoContent.trim().isEmpty()) throw ProtobufException("empty-proto", ".proto definition is required")
        if (messageName.trim().isEmpty()) throw ProtobufException("empty-message", "Message name is required")
        if (protoContent.length > MAX_PROTO_BYTES || protoContent.toByteArray(StandardCharsets.UTF_8).size > MAX_PROTO_BYTES) {
            throw ProtobufException("too-large", "Proto definition exceeds ${MAX_PROTO_BYTES} bytes")
        }
        val set = DescriptorProtos.FileDescriptorSet.parseFrom(compile(protoContent))
        return findMessage(set, messageName.trim())
    }

    private fun compile(protoContent: String): ByteArray {
        val workDir = Files.createTempDirectory("next-compose-proto")
        try {
            val protoFile = workDir.resolve("message.proto")
            Files.writeString(protoFile, protoContent)
            val descriptorFile = workDir.resolve("descriptor.pb")
            val command = listOf(
                resolveExecutable(workDir).toAbsolutePath().toString(),
                "--proto_path=${workDir.toAbsolutePath()}",
                "--descriptor_set_out=${descriptorFile.toAbsolutePath()}",
                "--include_imports",
                protoFile.fileName.toString()
            )
            val process = ProcessBuilder(command)
                .directory(workDir.toFile())
                .redirectErrorStream(true)
                .start()
            val diagnostics = ByteArrayOutputStream()
            val exceeded = AtomicBoolean(false)
            val drainFailed = AtomicBoolean(false)
            val drain = Thread({
                try {
                    process.inputStream.use { stream ->
                        val buffer = ByteArray(4096)
                        while (true) {
                            val n = stream.read(buffer)
                            if (n < 0) break
                            if (diagnostics.size() + n > MAX_DIAGNOSTIC_BYTES) {
                                exceeded.set(true)
                                process.destroyForcibly()
                                break
                            }
                            diagnostics.write(buffer, 0, n)
                        }
                    }
                } catch (_: Exception) { drainFailed.set(true) }
            }, "mootool-protoc-diagnostics").apply { isDaemon = true; start() }
            try {
                process.outputStream.close()
                if (!process.waitFor(TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
                    throw ProtobufException("compile", "protoc timed out after ${TIMEOUT_MS}ms")
                }
                drain.join(1000)
                if (exceeded.get()) throw ProtobufException("compile", "protoc diagnostics exceeded $MAX_DIAGNOSTIC_BYTES bytes")
                if (drain.isAlive || drainFailed.get()) throw ProtobufException("compile", "Unable to read protoc diagnostics safely")
                val output = diagnostics.toString(StandardCharsets.UTF_8)
                if (process.exitValue() != 0) throw ProtobufException("compile", output.ifBlank { "protoc failed with exit ${process.exitValue()}" })
                if (!Files.isRegularFile(descriptorFile, java.nio.file.LinkOption.NOFOLLOW_LINKS))
                    throw ProtobufException("compile", "protoc produced no regular descriptor set")
                val bytes = Files.newInputStream(descriptorFile, java.nio.file.LinkOption.NOFOLLOW_LINKS).use { it.readNBytes(MAX_DESCRIPTOR_BYTES + 1) }
                if (bytes.isEmpty() || bytes.size > MAX_DESCRIPTOR_BYTES) throw ProtobufException("compile", "Descriptor set exceeds safe limits or is empty")
                return bytes
            } finally {
                if (process.isAlive) {
                    process.destroyForcibly()
                    process.waitFor(1000, TimeUnit.MILLISECONDS)
                }
                runCatching { process.inputStream.close() }
                drain.join(1000)
            }

        } finally {
            workDir.toFile().deleteRecursively()
        }
    }

    private fun findMessage(set: DescriptorProtos.FileDescriptorSet, messageName: String): Descriptors.Descriptor {
        val files = LinkedHashMap<String, Descriptors.FileDescriptor>()
        for (file in set.fileList) {
            val deps = Array(file.dependencyCount) { index ->
                files[file.getDependency(index)]
                    ?: throw ProtobufException("compile", "Missing import '${file.getDependency(index)}'")
            }
            val descriptor = Descriptors.FileDescriptor.buildFrom(file, deps)
            files[file.name] = descriptor
        }
        val requested = messageName.removePrefix(".")
        val matches = mutableListOf<Descriptors.Descriptor>()
        fun find(types: List<Descriptors.Descriptor>) {
            for (type in types) {
                if (if (requested.contains('.')) type.fullName == requested else type.name == requested) matches += type
                find(type.nestedTypes)
            }
        }
        files.values.forEach { find(it.messageTypes) }
        if (matches.size != 1) throw ProtobufException("missing-message", if (matches.isEmpty()) "Message not found: $messageName" else "Ambiguous message name; enter its fully qualified name: $messageName")
        return matches.single()
    }

    // Use a fresh private compilation directory. Never execute a reusable predictable temp path.
    private fun resolveExecutable(workDir: Path): Path {
        val resource = bundledResourceName()
        val stream = ProtoCompiler::class.java.getResourceAsStream(resource)
            ?: throw ProtobufException("compiler", "Bundled protoc not found ($resource)")
        val windows = System.getProperty("os.name").orEmpty().lowercase().contains("win")
        val exe = workDir.resolve(if (windows) "protoc.exe" else "protoc")
        stream.use { Files.copy(it, exe) }
        if (!windows) {
            Files.setPosixFilePermissions(exe, EnumSet.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OWNER_EXECUTE))
            if (!Files.isExecutable(exe)) throw ProtobufException("compiler", "Bundled protoc is not executable")
        }
        return exe
    }

    private fun bundledResourceName(): String {
        val os = System.getProperty("os.name").orEmpty().lowercase()
        val arch = System.getProperty("os.arch").orEmpty().lowercase()
        val classifier = when {
            os.contains("mac") && (arch == "aarch64" || arch == "arm64") -> "osx-aarch_64"
            os.contains("mac") -> "osx-x86_64"
            os.contains("win") -> "windows-x86_64"
            arch == "aarch64" || arch == "arm64" -> "linux-aarch_64"
            else -> "linux-x86_64"
        }
        return "/helpers/protoc-$classifier"
    }
}

internal val protobufJsonPrinter: JsonFormat.Printer =
    JsonFormat.printer().includingDefaultValueFields().preservingProtoFieldNames()

internal val protobufJsonParser: JsonFormat.Parser =
    JsonFormat.parser()

internal fun parseDynamic(descriptor: Descriptors.Descriptor, json: String): DynamicMessage {
    val builder = DynamicMessage.newBuilder(descriptor)
    try {
        protobufJsonParser.merge(json, builder)
    } catch (error: InvalidProtocolBufferException) {
        throw ProtobufException("json", error.message ?: "Invalid JSON for message")
    } catch (error: IllegalArgumentException) {
        throw ProtobufException("json", error.message ?: "Invalid JSON for message")
    }
    return builder.build()
}

@file:Suppress("INVISIBLE_MEMBER", "INVISIBLE_REFERENCE")

import java.util.concurrent.TimeUnit
import java.nio.file.Files
import java.security.MessageDigest
import java.util.zip.ZipFile
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import groovy.json.JsonOutput
import org.gradle.api.tasks.testing.Test
import org.jetbrains.compose.desktop.application.dsl.TargetFormat
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.kotlin.serialization)
}

val appVersion: String = providers.gradleProperty("appVersion").get().also {
    require(it.matches(Regex("[0-9]+[.][0-9]+[.][0-9]+"))) { "Invalid appVersion" }
}
val generatedIdentity = layout.buildDirectory.dir("generated/product-identity")
val generatedIdentityResources = layout.buildDirectory.dir("generated/product-identity-resources")
val generateProductIdentity by tasks.registering {
    inputs.property("appVersion", appVersion)
    outputs.dir(generatedIdentity)
    outputs.dir(generatedIdentityResources)
    doLast {
        val folder = generatedIdentity.get().asFile.resolve("com/rememberber/mootool/next/compose/app")
        folder.mkdirs()
        folder.resolve("BuildConfig.kt").writeText("""
            package com.rememberber.mootool.next.compose.app
            object BuildConfig {
                const val VERSION: String = "$appVersion"
                const val SCHEMA_VERSION: Int = 1
            }
        """.trimIndent() + "\n")
        val metadata = generatedIdentityResources.get().asFile
        metadata.mkdirs()
        metadata.resolve("next-compose-product.properties").writeText(
            "productId=next-compose\nbundleId=com.rememberber.mootool.next.compose\nversion=$appVersion\ndataSchema=1\ndatabaseMigration=2\n"
        )
    }
}
// macOS jpackage rejects versions whose first integer is 0 (JDK 21). Keep the
// product SemVer in gradle.properties and map only the native package field.
val nativePackageVersion: String = if (appVersion.startsWith("0.")) {
    "1${appVersion.removePrefix("0")}"
} else {
    appVersion
}

/** Locked for P7 `verifyNativePackageMetadata` (also referenced in nativeDistributions). */
val p7PackageName = "MooTool Next Compose"
val p7LinuxPackageName = "mootool-next-compose"
val p7MacBundleId = "com.rememberber.mootool.next.compose"
val p7MacMinimumOs = "12.0"
val p7WindowsUpgradeUuid = "D6574BAD-FF7C-4038-8D17-B9C7988787BA"
val p7TargetFormats = listOf(TargetFormat.Dmg, TargetFormat.Msi, TargetFormat.Deb, TargetFormat.Rpm)

val osName = System.getProperty("os.name").orEmpty().lowercase()
val osArch = System.getProperty("os.arch").orEmpty().lowercase()
// Resolve the Intel runtime inventory on a Mac without cross-building or
// running its code. The actual Intel runner must independently match it.
val auditIntelRuntime = providers.gradleProperty("composeIntelInventory").map(String::toBoolean).orElse(false).get()
if (auditIntelRuntime) require(osName.contains("mac") &&
    gradle.startParameter.taskNames == listOf(":composeApp:exportPrecisionRuntimeInventory")) {
    "Intel inventory override is permitted only for the isolated read-only runtime inventory task"
}
val desktopNative = when {
    auditIntelRuntime -> libs.compose.desktop.macos.x64
    osName.contains("mac") && (osArch == "aarch64" || osArch == "arm64") -> libs.compose.desktop.macos.arm64
    osName.contains("mac") -> error("Intel macOS is not a supported Compose 1.0.0 build target")
    osName.contains("win") && osArch in setOf("amd64", "x86_64") -> libs.compose.desktop.windows.x64
    osName.contains("linux") && osArch in setOf("amd64", "x86_64") -> libs.compose.desktop.linux.x64
    else -> error("Unsupported Compose 1.0.0 build target")
}

val runtimeLockPlatform = when {
    auditIntelRuntime -> "macos-x64"
    osName.contains("mac") && (osArch == "aarch64" || osArch == "arm64") -> "macos-arm64"
    osName.contains("mac") -> error("Intel macOS is not a supported Compose 1.0.0 build target")
    osName.contains("win") -> "windows-x64"
    else -> "linux-x64"
}
dependencyLocking {
    lockFile.set(rootProject.file("gradle/locks/runtime-$runtimeLockPlatform.lockfile"))
}

val protocVersion: String = libs.versions.protobuf.get()
val protocClassifiers = listOf("osx-x86_64", "osx-aarch_64", "linux-x86_64", "linux-aarch_64", "windows-x86_64")
val protocHelpers: Configuration = configurations.create("protocHelpers") {
    isCanBeConsumed = false
    isCanBeResolved = true
    isTransitive = false
}
dependencies {
    protocClassifiers.forEach { classifier ->
        protocHelpers("com.google.protobuf:protoc:$protocVersion:$classifier@exe")
    }
}
val protocHelperDir = layout.buildDirectory.dir("generated/protoc-helpers")
val syncProtocHelpers by tasks.registering(Copy::class) {
    from(protocHelpers)
    into(protocHelperDir.map { it.dir("helpers") })
    rename { name ->
        name.replace(Regex("^protoc-$protocVersion-"), "protoc-").removeSuffix(".exe")
    }
}

kotlin {
    jvmToolchain(21)
    jvm("desktop") {
        compilerOptions {
            jvmTarget.set(JvmTarget.JVM_21)
        }
    }

    sourceSets {
        commonMain.dependencies {
            implementation(libs.kotlinx.coroutines.core)
            implementation(libs.kotlinx.serialization.json)
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
        }
        val desktopMain by getting {
            kotlin.srcDir(generateProductIdentity)
            resources.srcDir(protocHelperDir)
            resources.srcDir(files(generatedIdentityResources).builtBy(generateProductIdentity))
            dependencies {
                implementation(libs.compose.desktop)
                implementation(desktopNative)
                implementation(libs.compose.material)
                implementation(libs.compose.ui)
                implementation(libs.compose.foundation)
                implementation(libs.compose.runtime)
                implementation(libs.kotlinx.coroutines.swing)
                implementation(libs.jackson.core)
                implementation(libs.jackson.databind)
                implementation(libs.json.path)
                implementation(libs.sqlite.jdbc)
                implementation(libs.rsyntaxtextarea)
                implementation(libs.slf4j.nop)
                implementation(libs.uap.java)
                implementation(libs.cron.utils)
                implementation(libs.java.diff.utils)
                implementation(libs.javaparser.core)
                implementation(libs.jsoup)
                implementation(libs.snakeyaml)
                implementation(libs.protobuf.java)
                implementation(libs.protobuf.java.util)
                implementation(libs.bouncy.castle)
                implementation(libs.zxing.core)
                implementation(libs.pdfbox)
                implementation(libs.oshi.core)
                implementation(libs.okhttp)
                implementation(libs.commonmark)
                implementation(libs.commonmark.ext.gfm.tables)
                implementation(libs.commonmark.ext.gfm.strikethrough)
                implementation(libs.commonmark.ext.task.list.items)
                implementation(libs.mcp)
                implementation(libs.jackson3.core)
                implementation(libs.jackson3.databind)
                // Explicit minimum versions for transitive runtime components covered by P0 OSV audit.
                implementation(libs.guava)
                implementation(libs.reactor.core)
                implementation(libs.json.smart)
                implementation(libs.tomlj)
            }
        }
        val desktopTest by getting {
            dependencies {
                implementation(libs.compose.desktop)
                implementation(desktopNative)
                implementation(libs.compose.ui.test.junit4)
                implementation(libs.kotlinx.coroutines.test)
                implementation(libs.junit)
                implementation(kotlin("test"))
            }
        }
    }
}

// The desktop runtime is architecture-specific. Keep per-platform lockfiles, not an
// ARM-only global lock that would incorrectly force native modules on Windows/Linux.
configurations.named("desktopRuntimeClasspath") {
    resolutionStrategy.activateDependencyLocking()
}

// Copy platform resources once, and make the exact resolved artifacts' legal
// notices accessible as ordinary files in every native distribution. The
// resolved SHA-256 remains separate from the transformed, packaged JAR SHA.
val nativeResourcesDir = layout.buildDirectory.dir("generated/native-app-resources")
val prepareRedistributionResources by tasks.registering(Sync::class) {
    val runtime = configurations.named("desktopRuntimeClasspath")
    from(rootProject.layout.projectDirectory.dir("resources"))
    into(nativeResourcesDir)
    inputs.files(runtime, protocHelpers)
    doLast {
        val legal = nativeResourcesDir.get().asFile.resolve("common/redistribution")
        require(legal.resolve("MOOTOOL-LICENSE.txt").isFile)
        val embedded = legal.resolve("embedded").apply { mkdirs() }
        val noticePattern = Regex("(?i)(^|/)(license|notice|copying|copyright|dependencies)([._-].*)?$")
        fun digest(bytes: ByteArray, algorithm: String = "SHA-256"): String =
            MessageDigest.getInstance(algorithm).digest(bytes).joinToString("") { "%02x".format(it.toInt() and 255) }
        val records = runtime.get().incoming.artifacts.artifacts.map { artifact ->
            val id = artifact.id.componentIdentifier as? ModuleComponentIdentifier
                ?: error("Unexpected non-Maven desktop runtime artifact: ${artifact.id}")
            val file = artifact.file
            require(file.extension == "jar") { "Unexpected desktop artifact type: ${file.name}" }
            val raw = file.readBytes()
            val suffix = MessageDigest.getInstance("MD5").digest(raw).joinToString("") { (it.toInt() and 255).toString(16) }
            val notices = ZipFile(file).use { zip ->
                zip.entries().asSequence().filter {
                    !it.isDirectory && (noticePattern.containsMatchIn(it.name) ||
                        it.name.contains("/licenses/", ignoreCase = true))
                }.map { entry ->
                    require(entry.size in 0..(1024L * 1024)) { "Invalid notice size: ${entry.name}" }
                    val bytes = zip.getInputStream(entry).use { it.readBytes() }
                    require(bytes.size.toLong() == entry.size)
                    val sha = digest(bytes)
                    val target = embedded.resolve("$sha.txt")
                    if (target.exists()) require(target.readBytes().contentEquals(bytes))
                    else target.writeBytes(bytes)
                    mapOf("entry" to entry.name, "bytes" to bytes.size, "sha256" to sha, "file" to "embedded/$sha.txt")
                }.sortedBy { it["entry"].toString() }.toList()
            }
            mapOf("id" to "${id.group}:${id.module}:${id.version}", "sourceName" to file.name,
                "sourceBytes" to raw.size, "sourceSha256" to digest(raw),
                "packagedNameHint" to "${file.nameWithoutExtension}-$suffix.jar", "notices" to notices)
        }.sortedBy { it["id"].toString() }
        legal.resolve("source-artifacts.json").writeText(JsonOutput.prettyPrint(JsonOutput.toJson(records)) + "\n")
        val helpers = protocHelpers.incoming.artifacts.artifacts.map { artifact ->
            val id = artifact.id.componentIdentifier as? ModuleComponentIdentifier
                ?: error("Unexpected protoc source key")
            val file = artifact.file
            val entry = "helpers/" + file.name.replace(Regex("^protoc-$protocVersion-"), "protoc-").removeSuffix(".exe")
            val bytes = file.readBytes()
            require(id.group == "com.google.protobuf" && id.module == "protoc" && id.version == protocVersion)
            mapOf("id" to "${id.group}:${id.module}:${id.version}", "sourceName" to file.name,
                "entry" to entry, "bytes" to bytes.size, "sha256" to digest(bytes))
        }.sortedBy { it["entry"].toString() }
        require(helpers.size == protocClassifiers.size)
        legal.resolve("native-helpers.json").writeText(JsonOutput.prettyPrint(JsonOutput.toJson(helpers)) + "\n")
    }
}
tasks.matching { it.name == "prepareAppResources" }.configureEach { dependsOn(prepareRedistributionResources) }
// Compose 1.12's createDistributable did not invalidate on changed appResources
// bytes in an actual incremental build. Bind generated legal/resource bytes to
// the native packaging tasks; never publish a stale installer or OTA.
tasks.matching { it.name in setOf("createDistributable", "packageDmg", "packageMsi", "packageDeb", "packageRpm") }
    .configureEach {
        dependsOn(prepareRedistributionResources)
        inputs.dir(nativeResourcesDir).withPathSensitivity(PathSensitivity.RELATIVE)
    }

compose.desktop {
    application {
        mainClass = "com.rememberber.mootool.next.compose.MainKt"
        nativeDistributions {
            targetFormats(*p7TargetFormats.toTypedArray())
            packageName = p7PackageName
            packageVersion = nativePackageVersion
            description = "MooTool Next Compose developer toolbox"
            vendor = "RememBerBer"
            copyright = "Copyright (c) 2017 MooTool"
            modules(
                "java.sql",
                "java.xml",
                "java.naming",
                "java.logging",
                "java.management",
                "java.net.http",
                "jdk.crypto.ec",
                "jdk.unsupported",
                "jdk.accessibility",
                "jdk.charsets"
            )
            appResourcesRootDir.set(nativeResourcesDir)
            macOS {
                bundleID = p7MacBundleId
                dockName = "MooTool Next Compose"
                appCategory = "public.app-category.developer-tools"
                minimumSystemVersion = p7MacMinimumOs
                infoPlist {
                    extraKeysRawXml = """
                        <key>NSHighResolutionCapable</key>
                        <true/>
                        <key>NSSupportsAutomaticGraphicsSwitching</key>
                        <true/>
                        <key>LSApplicationCategoryType</key>
                        <string>public.app-category.developer-tools</string>
                        <key>NSScreenCaptureUsageDescription</key>
                        <string>MooTool Next Compose needs Screen Recording permission to pick colors from the screen and capture a region.</string>
                    """.trimIndent()
                }
                val macIcon = rootProject.file("resources/macos/AppIcon.icns")
                if (macIcon.exists()) iconFile.set(macIcon)
            }
            windows {
                menuGroup = "MooTool Next Compose"
                upgradeUuid = p7WindowsUpgradeUuid
                shortcut = true
                dirChooser = true
                perUserInstall = true
                val winIcon = rootProject.file("resources/windows/AppIcon.ico")
                if (winIcon.exists()) iconFile.set(winIcon)
            }
            linux {
                shortcut = true
                packageName = p7LinuxPackageName
                debMaintainer = "rememberber@users.noreply.github.com"
                menuGroup = "Development"
                appCategory = "Development"
                rpmLicenseType = "MIT"
                val linuxIcon = rootProject.file("resources/linux/AppIcon.png")
                if (linuxIcon.exists()) iconFile.set(linuxIcon)
            }
        }
        buildTypes.release.proguard {
            isEnabled.set(false)
        }
    }
}

// Compose 1.12.0 strips native JDK commands by default. Our Regex/PDF/SVG
// workers intentionally launch the same private runtime; retaining its Java
// executable is mandatory. The pinned plugin exposes this internal task input;
// fail at build time if its contract changes instead of shipping a broken app.
tasks.withType<org.jetbrains.compose.desktop.application.tasks.AbstractJLinkTask>().configureEach {
    stripNativeCommands.set(false)
    doLast {
        val binary = destinationDir.get().asFile.resolve("bin/" + if (osName.contains("win")) "java.exe" else "java")
        check(binary.isFile && binary.canExecute()) { "Worker Java launcher is missing from the generated private runtime" }
    }
}
tasks.matching { it.name == "createDistributable" }.configureEach {
    val fixture=rootProject.file("scripts/fixtures/PackagedWorkerSmoke.java")
    inputs.file(fixture)
    doLast {
        val root=layout.buildDirectory.dir("compose/binaries/main/app").get().asFile
        if (osName.contains("mac")) {
            // Seal only this just-generated build image. Intel jpackage need not
            // apply the same default ad-hoc signature as Apple Silicon.
            val app = root.resolve("MooTool Next Compose.app")
            check(app.isDirectory && !Files.isSymbolicLink(app.toPath())) { "Missing generated macOS app" }
            fun codeSign(vararg args: String): Boolean {
                val child = ProcessBuilder(listOf("/usr/bin/codesign") + args + app.absolutePath)
                    .redirectErrorStream(true).inheritIO().start()
                try { return child.waitFor(90, TimeUnit.SECONDS) && child.exitValue() == 0 }
                finally { if (child.isAlive) child.destroyForcibly() }
            }
            // Existing valid signatures retain their exact bytes. An unsealed
            // generated image receives a local ad-hoc signature; NEVER re-sign
            // an incoming archive or externally supplied installation.
            if (!codeSign("--verify", "--deep", "--strict"))
                check(codeSign("--force", "--deep", "--sign", "-")) { "Generated macOS ad-hoc sealing failed" }
            check(codeSign("--verify", "--deep", "--strict")) { "Generated macOS signature failed strict verification" }
        }
        val name=if(osName.contains("win")) "java.exe" else "java"
        val matches=root.walkTopDown().filter{it.isFile&&it.name==name&&it.parentFile.name=="bin"&&it.invariantSeparatorsPath.contains("/runtime/")}.toList()
        check(matches.size==1 && matches.single().canExecute()) { "Expected exactly one packaged worker Java launcher: ${matches.size}" }
        val process=ProcessBuilder(matches.single().absolutePath,"-version").redirectErrorStream(true).start()
        try {
            check(process.waitFor(15,TimeUnit.SECONDS)&&process.exitValue()==0) { "Packaged Java launcher could not start" }
            println("Packaged worker Java launcher verified: "+process.inputStream.bufferedReader().readText().lineSequence().firstOrNull())
        } finally { if(process.isAlive)process.destroyForcibly() }
        // Exercise the actual sealed distribution's worker process protocol, not the Gradle JVM.
        val appDirs=root.walkTopDown().filter{it.isDirectory&&!it.invariantSeparatorsPath.contains("/runtime/")&&(it.listFiles()?.any{f->f.extension=="jar"}==true)&&(it.listFiles()?.any{f->f.extension=="cfg"&&f.name!="jvm.cfg"}==true)}.toList()
        check(appDirs.size==1) { "Expected one packaged application classpath: ${appDirs.size}" }
        val appCp=appDirs.single().absolutePath+File.separator+"*"
        val javac=File(System.getProperty("java.home"),"bin/"+if(osName.contains("win"))"javac.exe" else "javac")
        check(javac.isFile&&javac.canExecute()) { "Build JDK compiler not found for isolated worker smoke" }
        Files.createDirectories(temporaryDir.toPath())
        val probe=Files.createTempDirectory(temporaryDir.toPath(),"worker-fixture-").toFile()
        fun runProbe(command:List<String>,name:String,seconds:Long) {
            val log=probe.resolve("$name.log")
            val child=ProcessBuilder(command).redirectErrorStream(true).redirectOutput(log).start()
            try {
                check(child.waitFor(seconds,TimeUnit.SECONDS)&&child.exitValue()==0) {"$name failed: "+log.readText().takeLast(8192)}
                println(log.readText().takeLast(8192))
            }finally{if(child.isAlive)child.destroyForcibly()}
        }
        try {
            runProbe(listOf(javac.absolutePath,"--release","21","-cp",appCp,"-d",probe.absolutePath,fixture.absolutePath),"worker-compile",30)
            val home=probe.resolve("home").also{it.mkdirs()}
            runProbe(listOf(matches.single().absolutePath,"-Duser.home="+home.absolutePath,"-cp",probe.absolutePath+File.pathSeparator+appCp,"PackagedWorkerSmoke",probe.absolutePath),"packaged-workers",120)
        }finally{probe.deleteRecursively()}
    }
}

tasks.register("printTooling") {
    group = "verification"
    doLast {
        println("appVersion=$appVersion")
        println("nativePackageVersion=$nativePackageVersion")
        println("kotlin=${libs.versions.kotlin.get()}")
        println("compose=${libs.versions.composeMultiplatform.get()}")
        println("java.home=${System.getProperty("java.home")}")
        println("java.version=${System.getProperty("java.version")}")
        println("os.name=${System.getProperty("os.name")}")
        println("os.arch=${System.getProperty("os.arch")}")
        println("protobuf=$protocVersion")
    }
}

tasks.register("verifyNativePackageMetadata") {
    group = "verification"
    description = "Locks P7 jpackage/nativeDistribution identity without building installers"
    doLast {
        require(p7TargetFormats.map { it.name }.containsAll(listOf("Dmg", "Msi", "Deb", "Rpm"))) {
            "Expected DMG/MSI/DEB/RPM target formats"
        }
        require(p7PackageName == "MooTool Next Compose") { "Unexpected packageName constant" }
        require(p7LinuxPackageName == "mootool-next-compose") { "Unexpected Linux packageName" }
        require(p7MacBundleId == "com.rememberber.mootool.next.compose") { "Unexpected bundleID" }
        require(p7MacMinimumOs == "12.0") { "Unexpected macOS minimumSystemVersion" }
        require(p7WindowsUpgradeUuid == "D6574BAD-FF7C-4038-8D17-B9C7988787BA") { "Unexpected upgradeUuid" }
        if (appVersion.startsWith("0.")) {
            require(nativePackageVersion == "1${appVersion.removePrefix("0")}") {
                "nativePackageVersion must map 0.x SemVer for jpackage"
            }
        }
        println("verifyNativePackageMetadata=OK appVersion=$appVersion nativePackageVersion=$nativePackageVersion")
    }
}

tasks.matching { it.name == "desktopProcessResources" || it.name == "compileKotlinDesktop" }.configureEach {
    dependsOn(syncProtocHelpers)
}

/** Compose Desktop UI tests share AWT; serial forks reduce macOS JVM abort (exit 134) on full suite. */
val desktopTestTask = tasks.named<Test>("desktopTest")
val isolatedPerformance = providers.gradleProperty("isolatedPerformance").map(String::toBoolean).orElse(false)
val freshReleaseTests = providers.gradleProperty("freshReleaseTests").map(String::toBoolean).orElse(false)
desktopTestTask.configure {
    outputs.doNotCacheIf("Exact stable source needs fresh test execution") { freshReleaseTests.get() }
    outputs.upToDateWhen { !freshReleaseTests.get() }
    maxParallelForks = 1
    jvmArgs("-Xmx2g")
    if (isolatedPerformance.get()) exclude("**/P7DocumentPerformanceTest.class")
}
// The same real large-document regression and hard ceilings run in a fresh
// JVM in CI, not in the JVM carrying hundreds of GUI tests, fonts and windows.
val desktopPerformanceTest by tasks.registering(Test::class) {
    group = "verification"
    description = "Isolated native large-document performance and correctness gate"
    outputs.doNotCacheIf("Exact stable source needs fresh benchmark execution") { freshReleaseTests.get() }
    outputs.upToDateWhen { !freshReleaseTests.get() }
    dependsOn("desktopTestClasses")
    mustRunAfter(desktopTestTask)
    val original = desktopTestTask.get()
    testClassesDirs = original.testClassesDirs
    classpath = original.classpath
    javaLauncher.set(original.javaLauncher)
    useJUnit()
    maxParallelForks = 1
    jvmArgs("-Xmx2g")
    include("**/P7DocumentPerformanceTest.class")
}

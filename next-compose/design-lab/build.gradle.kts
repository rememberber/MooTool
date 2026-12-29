plugins {
  kotlin("jvm") version "2.2.21"
  id("org.jetbrains.compose") version "1.12.0"
  id("org.jetbrains.kotlin.plugin.compose") version "2.2.21"
}
kotlin { jvmToolchain(21) }
dependencies {
  implementation(compose.desktop.currentOs)
  implementation(compose.material)
  implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.8.1")
  testImplementation(kotlin("test"))
}
compose.desktop { application { mainClass = "PrecisionStudioKt" } }

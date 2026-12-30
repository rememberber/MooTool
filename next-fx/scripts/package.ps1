param(
  [ValidateSet("app-image")][string]$Type="app-image",
  [switch]$ReuseBuilt,
  [string]$Repository=(Join-Path $HOME ".m2/repository")
)
$ErrorActionPreference="Stop"
Set-Location (Join-Path $PSScriptRoot "..")
$root=(Get-Location).Path
function Run-Checked { param([string]$Exe,[string[]]$Arguments)
  & $Exe @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Command failed: $Exe ($LASTEXITCODE)" }
}
if (-not $env:JAVA_HOME) { throw "JAVA_HOME is required" }
if ($env:PROCESSOR_ARCHITECTURE -ne "AMD64") { throw "Windows x64 only" }
[xml]$pom=Get-Content "pom.xml"
$version=$pom.project.version
if ($version -notmatch '^\d+\.\d+\.\d+(-SNAPSHOT)?$') { throw "Invalid product version" }
$native=$version -replace '-SNAPSHOT$',''
if ($native.StartsWith("0.")) { $native="1."+$native.Substring(2) }
if (-not $ReuseBuilt) { Run-Checked ".\mvnw.cmd" @("-B","--no-transfer-progress","-Dmaven.repo.local=$Repository","clean","verify") }
$jar=Join-Path $root "target/mootool-next-fx-$version.jar"
$libs=Join-Path $root "target/app-input/lib"
foreach ($component in @("base","graphics","controls")) {
  if (-not (Test-Path (Join-Path $libs "javafx-$component-$($pom.project.properties.'javafx.version')-win.jar") -PathType Leaf)) { throw "Missing Windows JavaFX $component" }
}
Run-Checked "python" @("scripts/runtime-inventory.py","--repository",$Repository,"--lib",$libs,"--output","target/runtime-inventory.json")
$stage=Join-Path $root ("target/package-stage-"+[Guid]::NewGuid().ToString())
try {
  New-Item -ItemType Directory -Path (Join-Path $stage "input/lib"),(Join-Path $stage "out") | Out-Null
  New-Item -ItemType Directory -Path "$root/dist" -Force | Out-Null
  Copy-Item -LiteralPath $jar -Destination (Join-Path $stage "input/mootool-next-fx.jar")
  Get-ChildItem -LiteralPath $libs -Filter "*.jar" -File | Copy-Item -Destination (Join-Path $stage "input/lib")
  Copy-Item "target/runtime-inventory.json" (Join-Path $stage "input/runtime-inventory.json")
  $modules=(Get-Content "packaging/jlink-modules.txt") -join ","
  Run-Checked "$env:JAVA_HOME/bin/jlink.exe" @("--module-path","$env:JAVA_HOME/jmods","--add-modules",$modules,"--strip-debug","--no-header-files","--no-man-pages","--compress","zip-6","--output",(Join-Path $stage "runtime"))
  Run-Checked "python" @("scripts/flatten-runtime-legal.py",(Join-Path $stage "runtime"))
  Run-Checked "$env:JAVA_HOME/bin/jpackage.exe" @("--type","app-image","--name","MooTool Next FX","--app-version",$native,"--vendor","rememberber","--description","MooTool Next FX","--dest",(Join-Path $stage "out"),"--input",(Join-Path $stage "input"),"--main-jar","mootool-next-fx.jar","--main-class","com.rememberber.mootool.nextfx.Launcher","--runtime-image",(Join-Path $stage "runtime"),"--icon",(Join-Path $root "packaging/icon.ico"),"--java-options","-Dmootool.profile=release","--java-options","--enable-native-access=ALL-UNNAMED")
  $image=Join-Path $stage "out/MooTool Next FX"
  & "$PSScriptRoot/verify-package.ps1" -Path $image
  $dest=Join-Path $root "dist/MooTool Next FX"
  if (Test-Path -LiteralPath $dest) { Move-Item -LiteralPath $dest -Destination (Join-Path $stage "previous") }
  try { Move-Item -LiteralPath $image -Destination $dest } catch {
    if (-not (Test-Path -LiteralPath $dest) -and (Test-Path (Join-Path $stage "previous"))) { Move-Item -LiteralPath (Join-Path $stage "previous") -Destination $dest }
    throw
  }
  Write-Host "Verified Windows app-image: $dest (product $version, native $native)"
} finally { if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force } }

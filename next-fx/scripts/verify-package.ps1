param([Parameter(Mandatory=$true)][string]$Path)
$ErrorActionPreference="Stop"
$root=(Resolve-Path -LiteralPath $Path).Path
$bin=Join-Path $root "MooTool Next FX.exe"
$java=Join-Path $root "runtime/bin/java.exe"
$app=Join-Path $root "app"
$cfg=Join-Path $app "MooTool Next FX.cfg"
foreach($file in @($bin,$java,$cfg)) { if(-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing file: $file" } }
function Assert-X64([string]$file) {
  $stream=[IO.File]::OpenRead($file)
  try {
    $r=[IO.BinaryReader]::new($stream)
    if($r.ReadUInt16() -ne 0x5A4D) { throw "Missing MZ: $file" }
    $stream.Position=0x3c
    $offset=$r.ReadUInt32()
    if($offset -gt $stream.Length-6) { throw "Invalid PE offset" }
    $stream.Position=$offset
    if($r.ReadUInt32() -ne 0x00004550 -or $r.ReadUInt16() -ne 0x8664) { throw "Not PE x64: $file" }
  } finally { $stream.Dispose() }
}
Assert-X64 $bin
Assert-X64 $java
$text=Get-Content -LiteralPath $cfg -Raw
foreach($name in @("jackson-databind","sqlite-jdbc","richtextfx","mootool.profile=release")) { if (-not $text.Contains($name)) { throw "Missing config: $name" } }
& python "$PSScriptRoot/verify-runtime.py" $app
if($LASTEXITCODE -ne 0) { throw "Runtime inventory verification failed" }
& $java -version
if($LASTEXITCODE -ne 0) { throw "Embedded Java failed" }
Write-Host "Windows app-image identity, PE x64, launcher, bundled Java and classpath verified."

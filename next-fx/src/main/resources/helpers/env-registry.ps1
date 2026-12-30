$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$key = $null
$base = $null
try {
  $req = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
  $fixture = $false
  switch -CaseSensitive ($req.scope) {
    'USER' { $hive = [Microsoft.Win32.RegistryHive]::CurrentUser; $path = 'Environment' }
    'SYSTEM' { $hive = [Microsoft.Win32.RegistryHive]::LocalMachine; $path = 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment' }
    'FIXTURE' {
      if ([string]$req.fixture -cnotmatch '^[0-9a-f]{32}$') { throw 'invalid' }
      $hive = [Microsoft.Win32.RegistryHive]::CurrentUser
      $path = 'Software\MooToolNextFX\SyntheticEnvTest\' + [string]$req.fixture
      $fixture = $true
    }
    default { throw 'invalid' }
  }
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive,[Microsoft.Win32.RegistryView]::Registry64)
  if ($req.operation -ceq 'fixture-create' -and $fixture) {
    if ($null -ne $base.OpenSubKey($path)) { throw 'exists' }
    $key = $base.CreateSubKey($path)
    $key.SetValue('MT_TEST_EXPAND','%MT_LITERAL%',[Microsoft.Win32.RegistryValueKind]::ExpandString)
  } elseif ($req.operation -ceq 'fixture-remove' -and $fixture) {
    $base.DeleteSubKey($path,$false)
    [Console]::Write('{"ok":true,"rows":[]}')
    return
  } else {
    if ($req.operation -cnotin @('read','apply')) { throw 'invalid' }
    $key = $base.OpenSubKey($path,($req.operation -ceq 'apply'))
  }
  if ($null -eq $key) { throw 'unavailable' }

  function ReadRows {
    $names = $key.GetValueNames()
    if ($names.Count -gt 256) { throw 'size' }
    [long]$total = 0
    foreach($name in $names) {
      $kind = $key.GetValueKind($name).ToString()
      if ($kind -cnotin @('String','ExpandString')) { throw 'unsupported' }
      $value = $key.GetValue($name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      if ($value -isnot [string] -or $name.Length -lt 1 -or $name.Length -gt 128 -or $value.Length -gt 8192) { throw 'unsupported' }
      $total += $name.Length + $value.Length
      if ($total -gt 240000) { throw 'size' }
      [pscustomobject]@{name=$name;value=$value;kind=$kind}
    }
  }
  function EqualRows($left,$right) {
    if ($left.Count -ne $right.Count) { return $false }
    foreach($row in $left) {
      $other = @($right | Where-Object { $_.name -ceq $row.name })
      if ($other.Count -ne 1 -or $other[0].kind -cne $row.kind -or $other[0].value -cne $row.value) { return $false }
    }
    return $true
  }
  $rows = @(ReadRows)
  if ($req.operation -ceq 'apply') {
    $before = @($req.before | Where-Object {$null -ne $_})
    $after = @($req.after | Where-Object {$null -ne $_})
    if (-not (EqualRows $rows $before)) { throw 'changed' }
    if ($after.Count -gt 256) { throw 'size' }
    $different = @()
    foreach($row in $rows) {
      $match=@($after | Where-Object {$_.name -ieq $row.name})
      if ($match.Count -eq 0) { $different += [pscustomobject]@{name=$row.name;delete=$true;value='';kind=$row.kind} }
      elseif($match.Count -ne 1 -or $match[0].name -cne $row.name) { throw 'invalid' }
      elseif($match[0].value -cne $row.value -or $match[0].kind -cne $row.kind) {
        $different += [pscustomobject]@{name=$row.name;delete=$false;value=[string]$match[0].value;kind=[string]$match[0].kind}
      }
    }
    foreach($row in $after) {
      if (@($rows | Where-Object {$_.name -ieq $row.name}).Count -eq 0) { $different += [pscustomobject]@{name=[string]$row.name;delete=$false;value=[string]$row.value;kind=[string]$row.kind} }
    }
    # One registry entry at a time; never partially execute a multi-value plan.
    if ($different.Count -ne 1) { throw 'one-change' }
    $change=$different[0]
    if ($change.name.Length -lt 1 -or $change.name.Length -gt 128 -or $change.name.Contains('=') -or $change.name.Contains([char]0) -or $change.kind -cnotin @('String','ExpandString') -or $change.value.Length -gt 8192 -or $change.value.Contains([char]0)) { throw 'invalid' }
    if (-not (EqualRows @(ReadRows) $before)) { throw 'changed' }
    if ($change.delete) { $key.DeleteValue($change.name,$true) }
    else { $key.SetValue($change.name,$change.value,[Microsoft.Win32.RegistryValueKind]($change.kind)) }
    $key.Flush()
    $rows=@(ReadRows)
    if (-not (EqualRows $rows $after)) { throw 'verify' }
  }
  [Console]::Write((ConvertTo-Json -InputObject @{ok=$true;rows=@($rows)} -Depth 5 -Compress))
} catch {
  $code='registry'
  if ($_.Exception -is [System.UnauthorizedAccessException] -or $_.Exception -is [System.Security.SecurityException]) { $code='denied' }
  elseif ($_.Exception.Message -cin @('invalid','changed','size','unsupported','unavailable','one-change','verify','exists')) { $code=$_.Exception.Message }
  [Console]::Write((ConvertTo-Json -InputObject @{ok=$false;error=$code} -Compress))
} finally {
  if ($null -ne $key) { $key.Dispose() }
  if ($null -ne $base) { $base.Dispose() }
}

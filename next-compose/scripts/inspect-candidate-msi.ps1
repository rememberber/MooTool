param([Parameter(Mandatory=$true)][string]$MsiPath)
$ErrorActionPreference = "Stop"
$inv = [System.Reflection.BindingFlags]::InvokeMethod
$get = [System.Reflection.BindingFlags]::GetProperty
$installer = New-Object -ComObject WindowsInstaller.Installer
$database = $installer.GetType().InvokeMember("OpenDatabase",$inv,$null,$installer,@((Resolve-Path -LiteralPath $MsiPath).Path,0))
$result = @{}
foreach ($name in @("ProductName", "ProductVersion", "UpgradeCode")) {
    $sql = 'SELECT `Value` FROM `Property` WHERE `Property` = ''{0}''' -f $name
    $view = $database.GetType().InvokeMember("OpenView",$inv,$null,$database,@($sql))
    $null = $view.GetType().InvokeMember("Execute",$inv,$null,$view,$null)
    $record = $view.GetType().InvokeMember("Fetch",$inv,$null,$view,$null)
    if ($null -eq $record) { throw "Missing MSI property: $name" }
    $result[$name] = $record.GetType().InvokeMember("StringData",$get,$null,$record,@(1))
    $null = $view.GetType().InvokeMember("Close",$inv,$null,$view,$null)
    $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($record)
    $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($view)
}
$null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($database)
$null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($installer)
$result | ConvertTo-Json -Compress

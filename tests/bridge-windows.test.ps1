#requires -Version 7.4
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetDirectoryName($PSScriptRoot)
. (Join-Path $repo 'scripts/bridge/windows/BridgeBoundary.ps1')
$script:checks = 0
function Check([bool]$Passed, [string]$Name) {
    if (!$Passed) { throw "FAIL: $Name" }
    $script:checks++
    "PASS: $Name"
}
function Reject([scriptblock]$Action, [string]$Pattern, [string]$Name) {
    try { & $Action | Out-Null } catch { Check ($_.Exception.Message -match $Pattern) $Name; return }
    throw "FAIL: $Name (accepted)"
}

$sid = 'S-1-5-21-100-200-300-400'
$tight = "O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FRFX;;;$sid)"
Assert-BridgeAcl $tight $sid $BridgeRx
Check $true 'accept strict protected key ACL'
Reject { Assert-BridgeAcl ($tight + '(A;;FR;;;BU)') $sid $BridgeRx } 'ACL' 'reject all-users key ACL'
Reject { Assert-BridgeAcl ($tight.Replace('O:BA', ('O:' + $sid))) $sid $BridgeRx } 'owner' 'reject service-owned key'
Reject { Assert-BridgeAcl ($tight.Replace('D:P', 'D:')) $sid $BridgeRx } 'unprotected' 'reject ACL inheritance at key boundary'
Reject { Assert-BridgeAcl ($tight.Replace('FRFX', 'FA')) $sid $BridgeRx } 'rights' 'reject writable key for the service'
Assert-BridgeAcl ($tight.Replace('FRFX', '0x1301bf')) $sid $BridgeModify
Check $true 'allow separate writable state ACL'

$paths = Get-BridgePaths
$xml = New-BridgeTaskXml $paths $sid
Assert-BridgeTask $xml $paths $sid
Check $true 'accept disabled unattended least privilege task XML'
$inert = [xml](New-BridgeTaskXml $paths $sid -Inert)
Check ($inert.Task.Actions.Exec.Command -eq (Join-Path ([Environment]::SystemDirectory) 'whoami.exe') -and
    !$inert.Task.Actions.Exec.Arguments -and $inert.Task.Settings.Enabled -eq 'false') 'inert definition cannot launch the signer'
foreach ($entry in @(@('Password', 'InteractiveToken'), @('LeastPrivilege', 'HighestAvailable'),
        @('<Enabled>false', '<Enabled>true'), @('<AllowStartOnDemand>false', '<AllowStartOnDemand>true'),
        @('<StartWhenAvailable>false', '<StartWhenAvailable>true'), @('<DisallowStartIfOnBatteries>false', '<DisallowStartIfOnBatteries>true'),
        @('<Actions', '<Triggers><BootTrigger/></Triggers><Actions'), @('-NoProfile', '-NoProfile $(Arg0)'), @('PT5M', 'PT0S'))) {
    Reject { Assert-BridgeTask ($xml.Replace($entry[0], $entry[1])) $paths $sid } 'task definition' "reject task change $($entry[0])"
}
Assert-BridgeTaskInventory @($BridgeTaskName) 0
Check $true 'allow only designated task'
Reject { Assert-BridgeTaskInventory @($BridgeTaskName, 'IsolationProbe') 0 } 'Unexpected' 'reject residual probe task'
Reject { Assert-BridgeTaskInventory @($BridgeTaskName) 1 } 'Unexpected' 'reject an unexpected subfolder'

$nodeOptionsBefore = $env:NODE_OPTIONS
try {
    $env:NODE_OPTIONS = 'fixture only'
    $child = New-BridgeChild $paths
    $names = @($child.EnvironmentVariables.Keys | Sort-Object)
    Check (($names -join ',') -eq 'PATH,SystemRoot,WINDIR') 'Node receives only the audited environment'
    Check ($child.RedirectStandardInput -and !$child.UseShellExecute -and $child.Arguments.Contains('--no-addons --use-bundled-ca')) 'fixed child with a private stdin pipe'
    Check ($child.Arguments.Contains('"' + $paths.Config + '" "' + $paths.State + '"')) 'immutable config and writable state are separated'
} finally { $env:NODE_OPTIONS = $nodeOptionsBefore }
Reject { Assert-BridgeSafePath ($paths.Key + ':alternate') } 'canonical' 'reject alternate data streams'
Reject { Assert-BridgeReleasePin ([pscustomobject]@{status = 'pending'}) } 'pending' 'refuse activation without the patched release pin'
"$script:checks synthetic Windows checks passed."

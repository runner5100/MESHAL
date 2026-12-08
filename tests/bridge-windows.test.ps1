#requires -Version 5.1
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
$policyPin = 'a' * 64
$tight = "O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FRFX;;;$sid)"
Assert-BridgeAcl $tight $sid $BridgeRx
Check $true 'accept strict protected key ACL'
Reject { Assert-BridgeAcl ($tight + '(A;;FR;;;BU)') $sid $BridgeRx } 'ACL' 'reject all-users key ACL'
Reject { Assert-BridgeAcl ($tight.Replace('O:BA', ('O:' + $sid))) $sid $BridgeRx } 'owner' 'reject service-owned key'
Reject { Assert-BridgeAcl ($tight.Replace('D:P', 'D:')) $sid $BridgeRx } 'unprotected' 'reject ACL inheritance at key boundary'
Assert-BridgeAcl ($tight.Replace('D:P', 'D:').Replace('(A;;', '(A;ID;')) $sid $BridgeRx $false
Check $true 'allow exact inherited file ACL below a protected key directory'
Reject { Assert-BridgeAcl ($tight.Replace('FRFX', 'FA')) $sid $BridgeRx } 'rights' 'reject writable key for the service'
Assert-BridgeAcl ($tight.Replace('FRFX', '0x1301bf')) $sid $BridgeModify
Check $true 'allow separate writable state ACL'
Assert-BridgeAncestorAcl 'O:SYD:P(A;;FA;;;SY)(A;;FW;;;BU)(A;OICIIO;FA;;;AU)'
Check $true 'OS ancestor can permit creating siblings without replacing protected child'
Reject { Assert-BridgeAncestorAcl 'O:SYD:P(A;;0x40;;;BU)' } 'replace' 'refuse untrusted delete-child on ancestor'
Reject { Assert-BridgeAncestorAcl 'O:SYD:P(A;;GA;;;AU)' } 'replace' 'refuse generic-all on ancestor'
Assert-BridgeAcl 'O:BAG:SYD:P(A;;GA;;;SY)(A;;GA;;;BA)' '' 0 -TaskObject
Check $true 'accept administrative generic-all in scheduler ACL only'
Reject { Assert-BridgeAcl 'O:BAG:SYD:P(A;;GA;;;SY)(A;;GA;;;BA)' '' 0 } 'rights' 'do not reinterpret filesystem ACL generic-all'

$normalGroups = '"Users","Alias","S-1-5-32-545","Enabled group"'
$normalPrivileges = '"SeChangeNotifyPrivilege","Bypass traverse checking","Enabled"'
Assert-BridgeStandardTokenText $normalGroups $normalPrivileges
Check $true 'accept ordinary evaluated token rights'
foreach ($group in 'S-1-5-32-544', 'S-1-5-32-551', 'S-1-5-32-578') {
    Reject { Assert-BridgeStandardTokenText "$normalGroups`n$group Deny-only" $normalPrivileges } 'group' 'reject privileged effective group including deny-only'
}
foreach ($right in 'SeDebugPrivilege', 'SeBackupPrivilege', 'SeRestorePrivilege', 'SeTakeOwnershipPrivilege',
        'SeManageVolumePrivilege', 'SeRelabelPrivilege', 'SeSecurityPrivilege', 'SeSystemEnvironmentPrivilege', 'SeTrustedCredManAccessPrivilege') {
    Reject { Assert-BridgeStandardTokenText $normalGroups "$normalPrivileges`n$right Disabled" } 'Privileged right' 'reject powerful effective privilege even when disabled'
}
$other = 'S-1-5-21-100-200-300-401'
$localUsers = @($sid, $other)
Assert-BridgeForbiddenGroupMembers $sid $localUsers @($other)
Check $true 'allow an identified local maintainer in a forbidden group for another account'
Reject { Assert-BridgeForbiddenGroupMembers $sid $localUsers @($sid) } 'belongs' 'reject direct privileged membership'
foreach ($principal in 'S-1-5-3', 'S-1-5-11', 'S-1-5-4', 'S-1-1-0', 'S-1-5-21-1-2-3-1001', 'S-1-5-32-545', 'S-1-12-1-1-2-3-4') {
    Reject { Assert-BridgeForbiddenGroupMembers $sid $localUsers @($other, $principal) } 'not an identified local user' 'reject broad, nested or external privileged principal'
}

$sourceText = "# reviewed`n'fixture'`n"
$trailer = "# SIG # Begin signature block`n# AAAA`n# SIG # End signature block`n"
$encoded = [Text.Encoding]::UTF8
$sourceHash = Get-BridgeByteSha256 $encoded.GetBytes($sourceText)
Check ((Get-BridgeSignedSourceSha256 $encoded.GetBytes(($sourceText + "`n" + $trailer).Replace("`n", "`r`n"))) -eq $sourceHash) 'link a canonical signed body to the reviewed LF source'
Check ((Get-BridgeSignedSourceSha256 $encoded.GetBytes($sourceText.Replace('fixture', 'changed') + $trailer)) -ne $sourceHash) 'source digest detects body change with the same trailer'
Reject { Get-BridgeSignedSourceSha256 $encoded.GetBytes($sourceText + $trailer + "'unexpected'`n") } 'signature trailer' 'reject executable bytes after the signature trailer'
$signature = [pscustomobject]@{ Status='Valid'; SignatureType='Authenticode'; SignerCertificate=[pscustomobject]@{ RawData=[byte[]]@(1,2,3) } }
$certPin = Get-BridgeByteSha256 $signature.SignerCertificate.RawData
Assert-BridgeSigner $signature $certPin
Check $true 'check exact signer DER digest in signature metadata fixture'
Reject { Assert-BridgeSigner $signature ('d' * 64) } 'signer certificate' 'reject a different signing certificate'
$signature.SignatureType = 'Catalog'
Reject { Assert-BridgeSigner $signature $certPin } 'signer certificate' 'reject unrelated catalog signature'

$runtime = @{'node.exe' = $policyPin}
$payload = @{}
$scriptSource = @{}
foreach ($name in Get-BridgePayload) {
    $runtime[$name] = $policyPin; $payload[$name] = $policyPin
    if ($name.EndsWith('.ps1')) { $scriptSource[$name] = $policyPin; $runtime[$name] = 'e' * 64 }
}
$policy = [pscustomobject]@{runtime=[pscustomobject]$runtime; scriptSource=[pscustomobject]$scriptSource; signerCertificateSha256=$certPin; config=[pscustomobject]@{
        'config.json'=$policyPin; 'owner-public.pem'=$policyPin; 'node-release.json'=$policyPin}}
Assert-BridgePolicyReview $policy ([pscustomobject]$payload) $policyPin $policyPin $policyPin $certPin
Check $true 'match independent policy and payload review'
Reject { Assert-BridgePolicyReview $policy ([pscustomobject]$payload) ('c'*64) $policyPin $policyPin $certPin } 'external configuration' 'reject coordinated replacement of config and installed policy'
Reject { Assert-BridgePolicyReview $policy ([pscustomobject]$payload) $policyPin $policyPin $policyPin ('f'*64) } 'signer review' 'reject policy anchored to a different signer'
$policy.scriptSource.'BridgeBoundary.ps1' = 'c'*64
Reject { Assert-BridgePolicyReview $policy ([pscustomobject]$payload) $policyPin $policyPin $policyPin $certPin } 'external payload review' 'reject script source hash from untrusted installed policy'

$paths = Get-BridgePaths
$xml = New-BridgeTaskXml $paths $sid $policyPin
Assert-BridgeTask $xml $paths $sid $policyPin
Check $true 'accept disabled unattended least privilege task XML'
$inert = [xml](New-BridgeTaskXml $paths $sid -Inert)
Check ($inert.Task.Actions.Exec.Command -eq (Join-Path ([Environment]::SystemDirectory) 'whoami.exe') -and
    !$inert.Task.Actions.Exec.Arguments -and $inert.Task.Settings.Enabled -eq 'false') 'inert definition cannot launch the signer'
foreach ($entry in @(@('Password', 'InteractiveToken'), @('LeastPrivilege', 'HighestAvailable'),
        @('<Enabled>false', '<Enabled>true'), @('<AllowStartOnDemand>false', '<AllowStartOnDemand>true'),
        @('<AllowHardTerminate>true', '<AllowHardTerminate>false'),
        @('<StartWhenAvailable>false', '<StartWhenAvailable>true'), @('<DisallowStartIfOnBatteries>false', '<DisallowStartIfOnBatteries>true'),
        @('<Actions', '<Triggers><BootTrigger/></Triggers><Actions'), @('-NoProfile', '-NoProfile $(Arg0)'), @('PT5M', 'PT0S'))) {
    Reject { Assert-BridgeTask ($xml.Replace($entry[0], $entry[1])) $paths $sid $policyPin } 'task definition' "reject task change $($entry[0])"
}
Assert-BridgeTask ($xml.Replace('<Principals>', '<RegistrationInfo><URI>\fixture</URI></RegistrationInfo><Triggers/><Principals>')) $paths $sid $policyPin
Check $true 'allow benign scheduler export metadata and an empty trigger collection'
Reject { Assert-BridgeTask ($xml.Replace('version="1.2"', 'version="1.6"')) $paths $sid $policyPin } 'task definition' 'reject a different exported task schema version'
$idle = '<IdleSettings><StopOnIdleEnd>true</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>'
Assert-BridgeTask ($xml.Replace('</Settings>', "$idle</Settings>")) $paths $sid $policyPin
Check $true 'allow Windows default idle-setting subset'
foreach ($bad in $idle.Replace('>false<', '>true<'), $idle.Replace('</IdleSettings>', '<Unknown>false</Unknown></IdleSettings>'),
        $idle.Replace('</IdleSettings>', '<RestartOnIdle>false</RestartOnIdle></IdleSettings>')) {
    Reject { Assert-BridgeTask ($xml.Replace('</Settings>', "$bad</Settings>")) $paths $sid $policyPin } 'task definition' 'reject unsafe or ambiguous idle-settings shape'
}
Reject { Assert-BridgeTask ('<!DOCTYPE Task [<!ENTITY fixture "fixture">]>' + $xml) $paths $sid $policyPin } 'task definition' 'reject DTD task input'
foreach ($entry in @(@('</Settings>', '<AllowHardTerminate>false</AllowHardTerminate></Settings>'),
        @('</Settings>', '<Hidden>true</Hidden></Settings>'), @('</Settings>', '<WakeToRun>true</WakeToRun></Settings>'),
        @('</Settings>', '<Priority>0</Priority></Settings>'), @('</Settings>', '<DeleteExpiredTaskAfter>PT0S</DeleteExpiredTaskAfter></Settings>'),
        @('</Principal>', '<ProcessTokenSidType>Unrestricted</ProcessTokenSidType></Principal>'),
        @('<Principals>', '<RegistrationInfo><SecurityDescriptor>D:(A;;GA;;;WD)</SecurityDescriptor></RegistrationInfo><Principals>'),
        @('<Exec>', '<Exec id="unexpected">'), @('AllSigned', 'Bypass'), @($policyPin, ('b' * 64)))) {
    Reject { Assert-BridgeTask ($xml.Replace($entry[0], $entry[1])) $paths $sid $policyPin } 'task definition' 'reject unreviewed task XML change'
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

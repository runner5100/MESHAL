#requires -Version 7.4
[CmdletBinding()]
param(
    [ValidateSet('TaskXml', 'InertTaskXml', 'Install', 'Verify')][string]$Mode = 'TaskXml',
    [string]$ServiceSid,
    [string]$WorkerAccount,
    [string]$NodePath,
    [string]$ConfigPath,
    [string]$ConfigSha256,
    [string]$OwnerPublicKeyPath,
    [string]$OwnerPublicKeySha256,
    [string]$ReviewedManifestPath,
    [string]$ReviewedManifestSha256,
    [string]$NodeReleaseSha256,
    [string]$RunnerPolicySha256,
    [string]$SignedRuntimePath,
    [string]$SignerCertificateSha256
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'BridgeBoundary.ps1')
$paths = Get-BridgePaths
if ($Mode -in 'TaskXml', 'InertTaskXml') { New-BridgeTaskXml $paths $ServiceSid $RunnerPolicySha256 -Inert:($Mode -eq 'InertTaskXml'); return }

function Get-StandardBridgeAccount([string]$Name) {
    $account = Get-LocalUser -Name $Name
    if (!$account.Enabled -or $account.PrincipalSource -ne 'Local') { throw 'Expected an enabled local account.' }
    $localSids = @(Get-LocalUser | ForEach-Object { $_.SID.Value })
    foreach ($group in Get-LocalGroup) {
        if ($group.SID.Value -in $BridgeForbiddenGroups) {
            $members = @(Get-LocalGroupMember -Group $group | ForEach-Object { if (!$_.SID) { throw 'Cannot resolve privileged group member.' }; $_.SID.Value })
            Assert-BridgeForbiddenGroupMembers $account.SID.Value $localSids $members
        }
    }
    $account
}

function Set-BridgeMaintenanceOwner([string]$Path) {
    $acl = Get-Acl -LiteralPath $Path
    $acl.SetOwner([Security.Principal.SecurityIdentifier]::new($BridgeAdmin))
    Set-Acl -LiteralPath $Path -AclObject $acl
}

function New-BridgeDirectory([string]$Path, [int]$Mask = 0) {
    $descriptor = $null
    if ($Mask) {
        $security = [Security.AccessControl.DirectorySecurity]::new()
        $security.SetSecurityDescriptorSddlForm("O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x$($Mask.ToString('x'));;;$ServiceSid)")
        $descriptor = $security.GetSecurityDescriptorBinaryForm()
    }
    New-BridgeAtomicDirectory $Path $descriptor
    $undo.Add({ [IO.Directory]::Delete($Path, $false) }.GetNewClosure())
    Set-BridgeMaintenanceOwner $Path
}

function Copy-BridgeFile([string]$Source, [string]$Path, [string]$Hash) {
    Assert-BridgeSafePath $Source
    Assert-BridgeSafePath $Path
    if ($Hash -notmatch '^[A-Fa-f0-9]{64}$') { throw 'Expected a reviewed file hash.' }
    $inputFile = [IO.File]::Open($Source, 'Open', 'Read', 'Read')
    try {
        if ((Get-FileHash -InputStream $inputFile).Hash -ine $Hash) { throw 'Source SHA-256 mismatch.' }
        $inputFile.Position = 0
        $output = [IO.File]::Open($Path, 'CreateNew', 'Write', 'None')
        $undo.Add({ [IO.File]::Delete($Path) }.GetNewClosure())
        try { $inputFile.CopyTo($output) } finally { $output.Dispose() }
        if ((Get-FileHash -LiteralPath $Path).Hash -ine $Hash) { throw 'Destination SHA-256 mismatch.' }
        Set-BridgeMaintenanceOwner $Path
    } finally { $inputFile.Dispose() }
}

function Write-BridgeSettings([string]$Name, [string]$Text) {
    $Path = Join-Path $paths.Config $Name
    $file = [IO.File]::Open($Path, 'CreateNew', 'Write', 'None')
    $undo.Add({ [IO.File]::Delete($Path) }.GetNewClosure())
    try { $bytes = [Text.Encoding]::UTF8.GetBytes($Text); $file.Write($bytes, 0, $bytes.Length) }
    finally { $file.Dispose() }
    Set-BridgeMaintenanceOwner $Path
}

$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Owner installation or verification requires elevation.' }
$service = Get-StandardBridgeAccount 'meshal-bridge-svc'
$worker = Get-StandardBridgeAccount $WorkerAccount
if ($service.SID.Value -eq $worker.SID.Value) { throw 'Worker and service identities must be separate.' }
$ServiceSid = $service.SID.Value

Assert-BridgeSafePath $ReviewedManifestPath
foreach ($installedRoot in $paths.Install, $paths.Data) {
    if ($ReviewedManifestPath.StartsWith($installedRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'The manifest must come from an independent reviewed copy.'
    }
}
$payloadPins = Read-BridgeReviewedJson $ReviewedManifestPath $ReviewedManifestSha256

if ($Mode -eq 'Verify') {
    Assert-BridgeSafePath $paths.Config
    $policyFile = Join-Path $paths.Config 'runner-policy.json'
    $policy = Read-BridgeReviewedJson $policyFile $RunnerPolicySha256
    if ($policy.serviceSid -cne $ServiceSid -or $policy.workerSid -cne $worker.SID.Value) { throw 'Account pin mismatch.' }
    Assert-BridgePolicyReview $policy $payloadPins $ConfigSha256 $OwnerPublicKeySha256 $NodeReleaseSha256 $SignerCertificateSha256
    Assert-BridgeInstalledBoundary $paths $policy
    $pin = Read-BridgeReviewedJson (Join-Path $paths.Config 'node-release.json') $NodeReleaseSha256
    Assert-BridgePinnedNode (Join-Path $paths.Runtime 'node.exe') $pin
    if ($policy.runtime.'node.exe' -ine $pin.sha256) { throw 'Runtime release pin mismatch.' }
    $scheduler = New-Object -ComObject Schedule.Service
    $scheduler.Connect()
    $folder = $scheduler.GetFolder('\' + $BridgeTaskFolderName)
    Assert-BridgeAcl ($folder.GetSecurityDescriptor(7)) '' 0 -TaskObject
    $all = $folder.GetTasks(1)
    $names = @(for ($i = 1; $i -le $all.Count; $i++) { $all.Item($i).Name })
    Assert-BridgeTaskInventory $names $folder.GetFolders(0).Count
    $task = $folder.GetTask($BridgeTaskName)
    Assert-BridgeAcl ($task.GetSecurityDescriptor(7)) '' 0 -TaskObject
    Assert-BridgeTask $task.Xml $paths $ServiceSid $RunnerPolicySha256
    if ($task.Enabled -or $task.State -ne 1) { throw 'Task is not disabled.' }
    'VERIFIED_DISABLED_METADATA_ONLY'
    return
}

$pinSource = Join-Path $PSScriptRoot 'node-release.json'
$pin = Read-BridgeReviewedJson $pinSource $NodeReleaseSha256
Assert-BridgeReleasePin $pin
Assert-BridgePinnedNode $NodePath $pin
$payloads = @(Get-BridgePayload)
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$sourceFiles = @{}
$runtime = @{'node.exe' = $pin.sha256}
$scriptSource = @{}
Assert-BridgeSafePath $SignedRuntimePath
foreach ($name in $payloads) {
    $source = if ($name.EndsWith('.ps1')) { Join-Path $PSScriptRoot $name } else { Join-Path $repo $name }
    Assert-BridgeSha256 $source $payloadPins.$name
    if ($name.EndsWith('.ps1')) {
        $source = Join-Path $SignedRuntimePath $name
        $runtime[$name] = Get-BridgeVerifiedScriptSha256 $source $payloadPins.$name $SignerCertificateSha256
        $scriptSource[$name] = $payloadPins.$name
    } else {
        $runtime[$name] = $payloadPins.$name
    }
    $sourceFiles[$name] = $source
}
foreach ($path in $paths.Install, $paths.Data) {
    Assert-BridgeSafePath $path
    Assert-BridgeAncestors ([IO.Path]::GetDirectoryName($path))
    if (Test-Path -LiteralPath $path) { throw 'Destination already exists.' }
}
foreach ($item in @(@($ConfigPath, $ConfigSha256), @($OwnerPublicKeyPath, $OwnerPublicKeySha256))) {
    Assert-BridgeSafePath $item[0]
    if ($item[1] -notmatch '^[A-Fa-f0-9]{64}$' -or (Get-FileHash -LiteralPath $item[0]).Hash -ine $item[1]) {
        throw 'Reviewed configuration fingerprint mismatch.'
    }
}

$undo = [Collections.Generic.List[scriptblock]]::new()
try {
    New-BridgeDirectory $paths.Install $BridgeRx
    New-BridgeDirectory $paths.Data $BridgeRx
    foreach ($folder in $paths.Config, $paths.Runtime, (Join-Path $paths.Runtime 'scripts'), (Join-Path $paths.Runtime 'scripts\bridge')) {
        New-BridgeDirectory $folder
    }
    New-BridgeDirectory $paths.State $BridgeModify
    New-BridgeDirectory $paths.KeyStore $BridgeRx
    foreach ($name in $payloads) { Copy-BridgeFile $sourceFiles[$name] (Join-Path $paths.Runtime $name) $runtime[$name] }
    Copy-BridgeFile $NodePath (Join-Path $paths.Runtime 'node.exe') $pin.sha256
    Copy-BridgeFile $pinSource (Join-Path $paths.Config 'node-release.json') $NodeReleaseSha256
    Copy-BridgeFile $ConfigPath (Join-Path $paths.Config 'config.json') $ConfigSha256
    Copy-BridgeFile $OwnerPublicKeyPath (Join-Path $paths.Config 'owner-public.pem') $OwnerPublicKeySha256
    Write-BridgeSettings 'approval.json' '{}'
    $policy = [pscustomobject]@{ serviceSid = $ServiceSid; workerSid = $worker.SID.Value; runtime = [pscustomobject]$runtime;
        scriptSource = [pscustomobject]$scriptSource; signerCertificateSha256 = $SignerCertificateSha256;
        config = [pscustomobject]@{'config.json' = $ConfigSha256; 'owner-public.pem' = $OwnerPublicKeySha256; 'node-release.json' = $NodeReleaseSha256} }
    Assert-BridgePolicyReview $policy $payloadPins $ConfigSha256 $OwnerPublicKeySha256 $NodeReleaseSha256 $SignerCertificateSha256
    Write-BridgeSettings 'runner-policy.json' ($policy | ConvertTo-Json -Depth 4)
    'REVIEWED_POLICY_CANDIDATE_SHA256 ' + (Get-FileHash -LiteralPath (Join-Path $paths.Config 'runner-policy.json')).Hash
    'FILES_STAGED_TASK_AND_KEY_PENDING_OWNER_ONLY'
} catch {
    $failure = $_
    $incomplete = $false
    for ($i = $undo.Count - 1; $i -ge 0; $i--) {
        try { & $undo[$i] } catch { $incomplete = $true }
    }
    if ($incomplete) { throw 'Rollback incomplete. Review only the staging records before retrying.' }
    throw $failure
}

#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('HostSmoke', 'Prepare', 'Service', 'Worker', 'OwnerRun', 'VerifyPreviewExport', 'Cleanup')][string]$Mode = 'HostSmoke',
    [string]$LabId,
    [string]$ServiceSid,
    [string]$WorkerSid,
    [string]$SignedProbe,
    [string]$SignedBoundary,
    [string]$SignerCertificateSha256,
    [string]$RunnerPolicySha256,
    [string]$ExportedPreviewXml,
    [switch]$ApprovedDisposableVm
)
$ErrorActionPreference = 'Stop'
$source = Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts\bridge\windows'
. (Join-Path $source 'BridgeBoundary.ps1')

function Get-Scheduler {
    $scheduler = New-Object -ComObject Schedule.Service
    $scheduler.Connect()
    $scheduler
}

function Test-AccessDenied($ErrorRecord) {
    for ($exception = $ErrorRecord.Exception; $exception; $exception = $exception.InnerException) {
        if ($exception.HResult -eq [int]0x80070005) { return $true }
    }
    return $false
}

if ($Mode -eq 'HostSmoke') {
    foreach ($folder in 'CommonApplicationData', 'ProgramFiles') {
        Assert-BridgeAncestors ([Environment]::GetFolderPath($folder))
        "HOST_${folder}_ANCESTORS_OK"
    }
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $currentGroups = (& (Join-Path ([Environment]::SystemDirectory) 'whoami.exe') /groups /fo csv /nh) -join "`n"
    if ($LASTEXITCODE -ne 0) { throw 'Host token groups unavailable.' }
    $hasForbiddenGroup = @($BridgeForbiddenGroups | Where-Object { $currentGroups -match "(?<![\w-])$_(?![\w-])" }).Count -gt 0
    $groupRejected = $false
    try { Assert-BridgeStandardToken $identity.User.Value } catch {
        if ($_.Exception.Message -match 'Privileged group present') { $groupRejected = $true }
        elseif ($_.Exception.Message -notmatch 'Privileged right present') { throw }
    }
    if ($groupRejected -ne $hasForbiddenGroup) { throw 'Host token check disagrees with the native group snapshot.' }
    'HOST_RUNTIME_TOKEN_CHECK_OK'
    $temp = Join-Path ([IO.Path]::GetTempPath()) ('MESHAL-Bridge-Smoke-' + [Guid]::NewGuid())
    $fixture = Join-Path $temp 'owned-fixture'
    $file = Join-Path $fixture 'acl-fixture.txt'
    $policyFile = Join-Path $fixture 'reviewed-policy.json'
    $signedFile = Join-Path $fixture 'signature-fixture.ps1'
    $stub = Join-Path $temp 'Microsoft.PowerShell.Management'
    $stubManifest = Join-Path $stub 'Microsoft.PowerShell.Management.psd1'
    New-BridgeAtomicDirectory $temp $null
    try {
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $security = [Security.AccessControl.DirectorySecurity]::new()
        $security.SetSecurityDescriptorSddlForm("D:P(A;OICI;FA;;;$($sid.Value))(A;OICI;FA;;;SY)")
        New-BridgeAtomicDirectory $fixture $security.GetSecurityDescriptorBinaryForm()
        $duplicateRejected = $false
        try { New-BridgeAtomicDirectory $fixture $null } catch {
            for ($e = $_.Exception; $e; $e = $e.InnerException) {
                if ($e -is [ComponentModel.Win32Exception] -and $e.NativeErrorCode -eq 183) { $duplicateRejected = $true }
            }
        }
        if (!$duplicateRejected) { throw 'Atomic staging accepted an existing directory.' }
        [IO.File]::WriteAllText($file, 'offline fixture')
        if (!(Get-Acl -LiteralPath $fixture).AreAccessRulesProtected -or
            !(Get-Acl -LiteralPath $file).GetAccessRules($false, $true, [Security.Principal.SecurityIdentifier]).Count) {
            throw 'Native directory DACL inheritance did not apply.'
        }
        $acl = Get-Acl -LiteralPath $file
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'WriteData', 'Deny'))
        Set-Acl -LiteralPath $file -AclObject $acl
        Assert-BridgeHandleDenied $file 2
        'HOST_REAL_NTFS_ACL_OK'
        [IO.File]::WriteAllText($policyFile, '{"fixture":1}')
        $reviewedHash = (Get-FileHash -LiteralPath $policyFile).Hash
        if ((Read-BridgeReviewedJson $policyFile $reviewedHash).fixture -ne 1) { throw 'Reviewed fixture could not be read.' }
        [IO.File]::WriteAllText($policyFile, '{"fixture":2}')
        $rejected = $false
        try { $null = Read-BridgeReviewedJson $policyFile $reviewedHash } catch { $rejected = $_.Exception.Message -match 'SHA-256 mismatch' }
        if (!$rejected) { throw 'Rewritten policy was accepted with prior review hash.' }
        'HOST_EXTERNAL_POLICY_DIGEST_OK'
        $signatureSource = "'inert fixture'`n"
        [IO.File]::WriteAllText($signedFile, ($signatureSource + "# SIG # Begin signature block`n# AAAA`n# SIG # End signature block`n"))
        $rejected = $false
        try { $null = Get-BridgeVerifiedScriptSha256 $signedFile (Get-BridgeByteSha256 ([Text.Encoding]::UTF8.GetBytes($signatureSource))) ('a' * 64) }
        catch { $rejected = $_.Exception.Message -match 'signer certificate' }
        if (!$rejected) { throw 'Native Authenticode did not reject the inert signature trailer.' }
        'HOST_NATIVE_AUTHENTICODE_REJECTS_INVALID_SIGNATURE'

        New-BridgeAtomicDirectory $stub $null
        [IO.File]::WriteAllText($stubManifest, "@{ ModuleVersion = '999.0.0'; FunctionsToExport = @(); CmdletsToExport = @(); AliasesToExport = @() }")
        $oldModules = $env:PSModulePath
        try {
            $env:PSModulePath = $temp + ';' + $oldModules
            $host51 = (Get-BridgePaths).PowerShell
            $launcher = Join-Path $source 'Invoke-BridgePreview.ps1'
            $result = & $host51 -NoLogo -NoProfile -NonInteractive -File $launcher -CheckHost
            if ($LASTEXITCODE -ne 0 -or $result -cne 'WINDOWS_HOST_CHECK_OK') { throw 'Windows PowerShell host fixture did not pass.' }
            'HOST_POWERSHELL_51_MODULE_ALLOWLIST_OK'
        } finally { $env:PSModulePath = $oldModules }

        $scheduler = Get-Scheduler
        $folder = $scheduler.GetFolder('\')
        $xml = New-BridgeLabTaskXml (Get-BridgePaths) $sid.Value $fixture ('a' * 64) ('b' * 64) ('c' * 64)
        Assert-BridgeTaskDocument $xml (New-BridgeLabTaskXml (Get-BridgePaths) $sid.Value $fixture ('a' * 64) ('b' * 64) ('c' * 64))
        [void]$folder.RegisterTask(('MESHAL-XML-' + [Guid]::NewGuid()), $xml, 1, $null, $null, 0, $null)
        'HOST_NATIVE_XML_VALIDATION_ONLY_OK'
        $previewPaths = Get-BridgePaths
        $previewPaths.Runtime = $fixture
        $xml = New-BridgeTaskXml $previewPaths $sid.Value ('a' * 64)
        [void]$folder.RegisterTask(('MESHAL-XML-' + [Guid]::NewGuid()), $xml, 1, $null, $null, 0, $null)
        'HOST_PREVIEW_XML_VALIDATION_ONLY_OK'
        $definition = $scheduler.NewTask(0)
        $definition.XmlText = $xml
        Assert-BridgeTaskDocument $definition.XmlText $xml
        'HOST_NATIVE_TASK_XML_ROUNDTRIP_OK'
        $factoryTask = $scheduler.GetFolder('\Microsoft\Windows\Defrag').GetTask('ScheduledDefrag')
        $exported = [xml]$factoryTask.Xml
        $idle = $exported.Task.Settings.IdleSettings
        if (!$idle) { throw 'No default IdleSettings found in the read-only Windows task export.' }
        [xml]$candidate = $xml
        [void]$candidate.Task.Settings.AppendChild($candidate.ImportNode($idle, $true))
        Assert-BridgeTaskDocument $candidate.OuterXml $xml
        'HOST_REGISTERED_TASK_IDLE_FRAGMENT_OK'
    } finally {
        [IO.File]::Delete($stubManifest)
        if ([IO.Directory]::Exists($stub)) { [IO.Directory]::Delete($stub) }
        [IO.File]::Delete($file)
        [IO.File]::Delete($policyFile)
        [IO.File]::Delete($signedFile)
        if ([IO.Directory]::Exists($fixture)) { [IO.Directory]::Delete($fixture) }
        [IO.Directory]::Delete($temp)
    }
    return
}

if ($PSVersionTable.PSVersion -lt [version]'7.4') { throw 'Disposable VM owner modes require PowerShell 7.4 or later.' }

if (!$ApprovedDisposableVm -or $LabId -notmatch '^[0-9a-f]{32}$' -or
    $ServiceSid -notmatch '^S-1-5-21-(\d+-){3}\d+$' -or $WorkerSid -notmatch '^S-1-5-21-(\d+-){3}\d+$' -or $ServiceSid -eq $WorkerSid -or
    (Get-CimInstance Win32_ComputerSystem).Model -notmatch 'Virtual|VMware|KVM|VirtualBox|HVM|QEMU') {
    throw 'This mode requires an explicitly approved disposable VM and two distinct fixture SIDs.'
}

$name = 'MESHAL-Bridge-Lab-' + $LabId
$root = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) $name
$probe = Join-Path $root 'bridge-windows-fixture-task.ps1'
$helper = Join-Path $root 'BridgeBoundary.ps1'
$inertFile = Join-Path $root 'acl-fixture.txt'
$data = Join-Path $root 'state'
$marker = Join-Path $data 'batch.ok'
$xmlFile = Join-Path $root 'fixture-task.xml'
$taskName = 'InertBatchProbe'
$taskFolder = '\' + $name
$paths = Get-BridgePaths

function Get-FixtureXml {
    $probeHash = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'bridge-windows-fixture-task.ps1')).Hash
    $boundaryHash = (Get-FileHash -LiteralPath (Join-Path $source 'BridgeBoundary.ps1')).Hash
    New-BridgeLabTaskXml $paths $ServiceSid $root $probeHash $boundaryHash $SignerCertificateSha256
}

function Assert-Lab {
    Assert-BridgeSafePath $root
    Assert-BridgeAcl (Get-Acl -LiteralPath $root).Sddl $ServiceSid $BridgeRx
}

function Set-LabOwner([string]$Path) {
    $acl = Get-Acl -LiteralPath $Path
    $acl.SetOwner([Security.Principal.SecurityIdentifier]::new($BridgeAdmin))
    Set-Acl -LiteralPath $Path -AclObject $acl
}

function Assert-SignedFixture([string]$File, [string]$Reference) {
    $null = Get-BridgeVerifiedScriptSha256 $File (Get-FileHash -LiteralPath $Reference).Hash $SignerCertificateSha256
}

if ($Mode -in 'Prepare', 'OwnerRun', 'VerifyPreviewExport', 'Cleanup') {
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Disposable VM owner approval and token required.' }
}

if ($Mode -eq 'VerifyPreviewExport') {
    # Read only. The owner must import the exact disabled definition in a separate disposable lab folder.
    $export = [IO.Path]::GetFullPath($ExportedPreviewXml)
    Assert-BridgeSafePath $export
    if ((Get-Item -LiteralPath $export).Length -gt 131072) { throw 'Unexpected preview XML size.' }
    $expected = New-BridgeTaskXml $paths $ServiceSid $RunnerPolicySha256
    Assert-BridgeTaskDocument ([IO.File]::ReadAllText($export)) $expected
    $folder = (Get-Scheduler).GetFolder($taskFolder)
    Assert-BridgeAcl ($folder.GetSecurityDescriptor(7)) '' 0 -TaskObject
    $all = $folder.GetTasks(1)
    $names = @(for ($i = 1; $i -le $all.Count; $i++) { $all.Item($i).Name })
    Assert-BridgeTaskInventory $names $folder.GetFolders(0).Count
    $task = $folder.GetTask($BridgeTaskName)
    Assert-BridgeAcl ($task.GetSecurityDescriptor(7)) '' 0 -TaskObject
    Assert-BridgeTaskDocument $task.Xml $expected
    if ($task.Enabled -or $task.State -ne 1) { throw 'Disposable Bridge preview task was not disabled.' }
    'LAB_IMPORTED_DISABLED_BRIDGE_XML_V12_AND_ACL_OK'
    return
}

if ($Mode -eq 'Prepare') {
    Assert-BridgeAncestors ([IO.Path]::GetDirectoryName($root))
    Assert-SignedFixture $SignedProbe (Join-Path $PSScriptRoot 'bridge-windows-fixture-task.ps1')
    Assert-SignedFixture $SignedBoundary (Join-Path $source 'BridgeBoundary.ps1')
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetSecurityDescriptorSddlForm("O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FRFX;;;$ServiceSid)")
    New-BridgeAtomicDirectory $root $acl.GetSecurityDescriptorBinaryForm()
    $acl.SetSecurityDescriptorSddlForm("O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1301bf;;;$ServiceSid)")
    New-BridgeAtomicDirectory $data $acl.GetSecurityDescriptorBinaryForm()
    [IO.File]::Copy($SignedProbe, $probe, $false)
    [IO.File]::Copy($SignedBoundary, $helper, $false)
    [IO.File]::WriteAllText($inertFile, 'Synthetic fixture. No credential.')
    [IO.File]::WriteAllText($xmlFile, (Get-FixtureXml))
    foreach ($file in $root, $data, $probe, $helper, $inertFile, $xmlFile) { Set-LabOwner $file }
    Assert-Lab
    Assert-BridgeAcl (Get-Acl -LiteralPath $inertFile).Sddl $ServiceSid $BridgeRx $false
    Assert-BridgeAcl (Get-Acl -LiteralPath $data).Sddl $ServiceSid $BridgeModify
    [void](Get-Scheduler).GetFolder('\').CreateFolder($name, $BridgeTaskSddl)
    'LAB_FIXTURES_READY_FOR_OWNER_UI_IMPORT'
    return
}

if ($Mode -eq 'Service') {
    Assert-BridgeStandardToken $ServiceSid
    $handle = [IO.File]::Open($inertFile, 'Open', 'Read', 'Read')
    $handle.Dispose()
    'SERVICE_INERT_HANDLE_OK'
    return
}

if ($Mode -eq 'Worker') {
    Assert-BridgeStandardToken $WorkerSid
    Assert-BridgeHandleDenied $inertFile 1
    foreach ($target in $inertFile, $probe, $helper, $root, $data) {
        foreach ($right in 2, 4, 0x10000, 0x40000, 0x80000) { Assert-BridgeHandleDenied $target $right }
    }
    Assert-BridgeHandleDenied $root 0x40
    Assert-BridgeHandleDenied $data 0x40
    try {
        $workerFolder = (Get-Scheduler).GetFolder($taskFolder)
        $task = $workerFolder.GetTask($taskName)
    } catch {
        if (!(Test-AccessDenied $_)) { throw }
        'WORKER_ACCESS_DENIED_TO_FIXTURES_AND_TASK'
        return
    }
    Assert-BridgeTaskDocument $task.Xml (Get-FixtureXml)
    try { [void]$task.Run($null); throw 'Unexpected worker task launch.' } catch { if (!(Test-AccessDenied $_)) { throw } }
    try { $task.Enabled = $false; throw 'Unexpected worker task change.' } catch { if (!(Test-AccessDenied $_)) { throw } }
    try { $workerFolder.DeleteTask($taskName, 0); throw 'Unexpected worker task deletion.' } catch { if (!(Test-AccessDenied $_)) { throw } }
    'WORKER_TASK_LAUNCH_UPDATE_AND_DELETE_DENIED'
    return
}

Assert-Lab
$schedulerRoot = (Get-Scheduler).GetFolder('\')
try { $folder = $schedulerRoot.GetFolder($name) } catch {
    $exception = $_.Exception
    while ($exception.InnerException) { $exception = $exception.InnerException }
    if ($Mode -ne 'Cleanup' -or $exception.HResult -notin @([int]0x80070002, [int]0x80070003)) { throw }
    $folder = $null
}
if ($folder) {
    Assert-BridgeAcl ($folder.GetSecurityDescriptor(7)) '' 0 -TaskObject
    $tasks = $folder.GetTasks(1)
    if ($folder.GetFolders(0).Count -or $tasks.Count -gt 1) { throw 'Unexpected lab scheduler inventory.' }
    if ($tasks.Count -eq 1) {
        $task = $folder.GetTask($taskName)
        Assert-BridgeAcl ($task.GetSecurityDescriptor(7)) '' 0 -TaskObject
        Assert-BridgeTaskDocument $task.Xml (Get-FixtureXml)
    } elseif ($Mode -eq 'OwnerRun') { throw 'Import the inert task in the VM owner UI first.' }
}
if ($Mode -eq 'OwnerRun') {
    Assert-SignedFixture $probe (Join-Path $PSScriptRoot 'bridge-windows-fixture-task.ps1')
    Assert-SignedFixture $helper (Join-Path $source 'BridgeBoundary.ps1')
    foreach ($session in Get-CimInstance Win32_LogonSession -Filter 'LogonType=2 OR LogonType=10 OR LogonType=11 OR LogonType=12 OR LogonType=13') {
        if (Get-CimAssociatedInstance -InputObject $session -Association Win32_LoggedOnUser | Where-Object SID -eq $ServiceSid) {
            throw 'The disposable service identity still has an interactive logon.'
        }
    }
    [IO.File]::Delete($marker)
    [void]$task.Run($null)
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do { Start-Sleep -Milliseconds 250; $task = $folder.GetTask($taskName) }
    until (([IO.File]::Exists($marker) -and $task.State -eq 3) -or [DateTime]::UtcNow -ge $deadline)
    if ($task.State -ne 3 -or $task.LastTaskResult -ne 0 -or ![IO.File]::Exists($marker) -or
        [IO.File]::ReadAllText($marker) -cne 'INERT_BATCH_PASSED') { throw 'Inert signed batch task did not pass.' }
    'LAB_INERT_ALLSIGNED_BATCH_AFTER_LOGOFF_OK'
    return
}
if ($folder) {
    if ($task) { if ($task.State -in 2, 4) { throw 'Lab task has not exited.' }; $folder.DeleteTask($taskName, 0) }
    $schedulerRoot.DeleteFolder($name, 0)
}
foreach ($path in $marker, $probe, $helper, $inertFile, $xmlFile) { Assert-BridgeSafePath $path; [IO.File]::Delete($path) }
if ([IO.Directory]::Exists($data)) { [IO.Directory]::Delete($data, $false) }
[IO.Directory]::Delete($root, $false)
'LAB_REMOVED'

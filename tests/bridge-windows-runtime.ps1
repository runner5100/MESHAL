#requires -Version 5.1
param([Parameter(Mandatory)][string]$NodeExecutable)
$ErrorActionPreference = 'Stop'
. ([IO.Path]::Combine([IO.Path]::GetDirectoryName($PSScriptRoot), 'scripts', 'bridge', 'windows', 'BridgeBoundary.ps1'))

foreach ($folder in 'CommonApplicationData', 'ProgramFiles') { Assert-BridgeAncestors ([Environment]::GetFolderPath($folder)) }
$root = [IO.Path]::Combine([IO.Path]::GetTempPath(), ('MESHAL-Offline-Preview-' + [Guid]::NewGuid()))
New-BridgeAtomicDirectory $root $null
$paths = @{Runtime=(Join-Path $root 'runtime'); Config=(Join-Path $root 'config'); State=(Join-Path $root 'state')}
$keyFile = Join-Path $root 'fixture.pem'
$approvalFile = Join-Path $paths.Config 'approval.json'
$originalEnv = $env:MESHAL_FIXTURE_AMBIENT
try {
    & $NodeExecutable (Join-Path $PSScriptRoot 'bridge-offline-fixture.mjs') $root
    if ($LASTEXITCODE -ne 0) { throw 'Offline fixture preparation failed.' }
    $env:MESHAL_FIXTURE_AMBIENT = 'not-for-child'
    $child = New-BridgeChild $paths
    $child.FileName = $NodeExecutable
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $verify = {
        Assert-BridgeSafePath $keyFile
        if ((Get-Acl -LiteralPath $keyFile).GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid) { throw 'Unexpected fixture owner.' }
    }
    if ((Invoke-BridgeChildWithKey $keyFile $child $verify) -ne 0 -or
        [IO.File]::ReadAllText((Join-Path $paths.State 'offline.ok')) -cne 'OFFLINE_PREVIEW_OK') { throw 'Offline preview did not pass.' }
    if ((Invoke-BridgeChildWithKey $keyFile $child $verify) -ne 1) { throw 'Offline replay was not rejected.' }
    if ([IO.File]::Exists((Join-Path $paths.State 'state.json'))) { throw 'Read-only preview wrote a checkpoint.' }
    "OFFLINE_LAUNCHER_PIPE_AND_PREVIEW_OK PS$($PSVersionTable.PSVersion.Major)"
} finally {
    $env:MESHAL_FIXTURE_AMBIENT = $originalEnv
    if ([IO.File]::Exists($approvalFile)) {
        $nonce = (Get-Content -LiteralPath $approvalFile -Raw | ConvertFrom-Json).claims.nonce
        if ($nonce -match '^[a-f0-9-]{36}$') { [IO.File]::Delete((Join-Path $paths.State "approval-$nonce.used")) }
    }
    foreach ($file in $keyFile, $approvalFile, (Join-Path $paths.Config 'config.json'), (Join-Path $paths.Config 'owner-public.pem'),
            (Join-Path $paths.Runtime 'scripts\bridge\protected-preview.mjs'), (Join-Path $paths.State 'offline.ok')) { [IO.File]::Delete($file) }
    foreach ($dir in (Join-Path $paths.Runtime 'scripts\bridge'), (Join-Path $paths.Runtime 'scripts'), $paths.Runtime, $paths.Config, $paths.State, $root) {
        if ([IO.Directory]::Exists($dir)) { [IO.Directory]::Delete($dir, $false) }
    }
}

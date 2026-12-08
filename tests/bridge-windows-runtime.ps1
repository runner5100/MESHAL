#requires -Version 5.1
param([Parameter(Mandatory)][string]$NodeExecutable)
$ErrorActionPreference = 'Stop'
. ([IO.Path]::Combine([IO.Path]::GetDirectoryName($PSScriptRoot), 'scripts', 'bridge', 'windows', 'BridgeBoundary.ps1'))

foreach ($folder in 'CommonApplicationData', 'ProgramFiles') { Assert-BridgeAncestors ([Environment]::GetFolderPath($folder)) }
$node = [Diagnostics.FileVersionInfo]::GetVersionInfo($NodeExecutable)
$version = "$($node.FileMajorPart).$($node.FileMinorPart).$($node.FileBuildPart)"
# Witness the native executable-signature API on a local fixture binary; the actual release pin stays pending.
$fixturePin = @{status='verified'; version=$version; sha256=(Get-FileHash -LiteralPath $NodeExecutable).Hash;
    release="https://nodejs.org/download/release/v$version/"}
Assert-BridgePinnedNode $NodeExecutable $fixturePin
$root = [IO.Path]::Combine([IO.Path]::GetTempPath(), ('MESHAL-Offline-Preview-' + [Guid]::NewGuid()))
New-BridgeAtomicDirectory $root $null
$paths = @{Runtime=(Join-Path $root 'runtime'); Config=(Join-Path $root 'config'); State=(Join-Path $root 'state')}
$keyFile = Join-Path $root 'fixture.pem'
$approvalFile = Join-Path $paths.Config 'approval.json'
$requestLog = Join-Path $paths.State 'offline.requests'
$originalEnv = $env:MESHAL_FIXTURE_AMBIENT
try {
    & $NodeExecutable (Join-Path $PSScriptRoot 'bridge-offline-fixture.mjs') $root
    if ($LASTEXITCODE -ne 0) { throw 'Offline fixture preparation failed.' }
    $env:MESHAL_FIXTURE_AMBIENT = 'not-for-child'
    $child = New-BridgeChild $paths
    $child.FileName = $NodeExecutable
    $preload = [Uri]::new((Join-Path $PSScriptRoot 'bridge-offline-fixture.mjs')).AbsoluteUri
    $child.Arguments = ('--import "{0}" ' -f $preload) + $child.Arguments
    $child.RedirectStandardError = $true
    $entrypoint = Join-Path $paths.Runtime 'scripts\bridge\protected-preview.mjs'
    $reviewed = Join-Path ([IO.Path]::GetDirectoryName($PSScriptRoot)) 'scripts\bridge\protected-preview.mjs'
    if ((Get-FileHash -LiteralPath $entrypoint).Hash -ne (Get-FileHash -LiteralPath $reviewed).Hash) { throw 'Offline entrypoint differs from production source.' }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $verify = {
        Assert-BridgeSafePath $keyFile
        if ((Get-Acl -LiteralPath $keyFile).GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid) { throw 'Unexpected fixture owner.' }
    }
    $arguments = $child.Arguments
    $child.Arguments = $arguments + ' unexpected'
    $invalid = Invoke-BridgeChildWithKey $keyFile $child $verify
    if ($invalid.ExitCode -ne 1 -or [IO.File]::Exists($requestLog)) { throw 'Production entrypoint accepted extra arguments.' }
    $child.Arguments = $arguments.Replace('"' + $paths.Config + '"', '"relative-config"')
    $invalid = Invoke-BridgeChildWithKey $keyFile $child $verify
    if ($invalid.ExitCode -ne 1 -or [IO.File]::Exists($requestLog)) { throw 'Production entrypoint accepted a relative settings path.' }
    $child.Arguments = $arguments
    $first = Invoke-BridgeChildWithKey $keyFile $child $verify
    $nonce = (Get-Content -LiteralPath $approvalFile -Raw | ConvertFrom-Json).claims.nonce
    if ($nonce -notmatch '^[a-f0-9-]{36}$' -or $first.ExitCode -ne 0 -or ![IO.File]::Exists((Join-Path $paths.State "approval-$nonce.used")) -or
        [IO.File]::ReadAllLines($requestLog).Length -ne 7) { throw 'Offline preview did not consume exactly one authorization and complete the read-only routes.' }
    $trace = Get-FileHash -LiteralPath $requestLog
    $replay = Invoke-BridgeChildWithKey $keyFile $child $verify
    if ($replay.ExitCode -ne 3 -or $replay.StandardError.Trim() -cne 'BRIDGE_APPROVAL_ALREADY_USED' -or
        (Get-FileHash -LiteralPath $requestLog).Hash -ne $trace.Hash) { throw 'Offline replay did not return the explicit reuse result before transport.' }
    if ([IO.File]::Exists((Join-Path $paths.State 'state.json'))) { throw 'Read-only preview wrote a checkpoint.' }
    "OFFLINE_LAUNCHER_PIPE_AND_PREVIEW_OK PS$($PSVersionTable.PSVersion.Major)"
} finally {
    $env:MESHAL_FIXTURE_AMBIENT = $originalEnv
    if ([IO.File]::Exists($approvalFile)) {
        $nonce = (Get-Content -LiteralPath $approvalFile -Raw | ConvertFrom-Json).claims.nonce
        if ($nonce -match '^[a-f0-9-]{36}$') { [IO.File]::Delete((Join-Path $paths.State "approval-$nonce.used")) }
    }
    foreach ($file in $keyFile, $approvalFile, (Join-Path $paths.Config 'config.json'), (Join-Path $paths.Config 'owner-public.pem'),
            (Join-Path $paths.Config 'fixture-app-public.pem'), $requestLog) { [IO.File]::Delete($file) }
    foreach ($name in 'protected-preview.mjs', 'app-signer.mjs', 'authorization.mjs', 'github-app.mjs', 'runner.mjs', 'worker.mjs') {
        [IO.File]::Delete((Join-Path $paths.Runtime "scripts\bridge\$name"))
    }
    foreach ($dir in (Join-Path $paths.Runtime 'scripts\bridge'), (Join-Path $paths.Runtime 'scripts'), $paths.Runtime, $paths.Config, $paths.State, $root) {
        if ([IO.Directory]::Exists($dir)) { [IO.Directory]::Delete($dir, $false) }
    }
}

# Task Scheduler runs this fixed file with the Windows PowerShell binary and -NoProfile.
$ErrorActionPreference = 'Stop'
$env:PSModulePath = Join-Path $PSHOME 'Modules'
. (Join-Path $PSScriptRoot 'BridgeBoundary.ps1')

$child = $null
$key = $null
try {
    if ($args.Length) { throw 'Unexpected task arguments.' }
    $paths = Get-BridgePaths
    if ($paths.Runtime -ine $PSScriptRoot) { throw 'Unexpected runner location.' }
    Assert-BridgeSafePath $paths.Config
    $policyFile = Join-Path $paths.Config 'runner-policy.json'
    Assert-BridgeSafePath $policyFile
    $policy = Get-Content -LiteralPath $policyFile -Raw | ConvertFrom-Json
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent()
    if ($sid.User.Value -cne $policy.serviceSid -or $sid.Groups.Value -contains $BridgeAdmin) { throw 'Unexpected run identity.' }
    $pinFile = Join-Path $paths.Config 'node-release.json'
    Assert-BridgeSafePath $pinFile
    $pin = Get-Content -LiteralPath $pinFile -Raw | ConvertFrom-Json
    Assert-BridgeReleasePin $pin
    if ($policy.runtime.'node.exe' -ine $pin.sha256) { throw 'Unexpected runtime release.' }
    Assert-BridgeInstalledBoundary $paths $policy

    # Hold the handle without write/delete sharing. The key travels only through the private child pipe.
    $key = [IO.File]::Open($paths.Key, 'Open', 'Read', 'Read')
    Assert-BridgeKey $paths $policy.serviceSid
    if ($key.Length -lt 1 -or $key.Length -gt 16384) { throw 'Unexpected key handle.' }
    $child = [Diagnostics.Process]::Start((New-BridgeChild $paths))
    $pipe = $child.StandardInput.BaseStream
    try { $key.CopyTo($pipe) } finally { $pipe.Dispose() }
    if (!$child.WaitForExit(120000)) { throw 'Preview timeout.' }
    exit $child.ExitCode
} catch {
    exit 1
} finally {
    if ($key) { $key.Dispose() }
    if ($child) {
        try { if (!$child.HasExited) { $child.Kill() } } finally { $child.Dispose() }
    }
}

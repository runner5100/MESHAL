# Task Scheduler runs this fixed file with the Windows PowerShell binary and -NoProfile.
param([string]$PolicySha256, [switch]$CheckHost)
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
$moduleRoot = [IO.Path]::Combine($PSHOME, 'Modules')
$env:PSModulePath = $moduleRoot

$child = $null
$key = $null
try {
    if ($args.Length) { throw 'Unexpected task arguments.' }
    foreach ($module in 'Microsoft.PowerShell.Management', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Security') {
        Microsoft.PowerShell.Core\Import-Module -Name ([IO.Path]::Combine($moduleRoot, $module, "$module.psd1"))
    }
    foreach ($name in 'Join-Path', 'Get-Acl', 'Get-FileHash', 'Get-Content', 'Get-Item', 'Get-ChildItem', 'ConvertFrom-Json') {
        $resolved = Microsoft.PowerShell.Core\Get-Command -Name $name
        if ($resolved.CommandType -notin 'Cmdlet', 'Function' -or !$resolved.Module.Path.StartsWith($moduleRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Untrusted host command.'
        }
    }
    if ($CheckHost) { 'WINDOWS_HOST_CHECK_OK'; exit 0 }
    . ([IO.Path]::Combine($PSScriptRoot, 'BridgeBoundary.ps1'))
    $paths = Get-BridgePaths
    if ($paths.Runtime -ine $PSScriptRoot) { throw 'Unexpected runner location.' }
    Assert-BridgeSafePath $paths.Config
    $policyFile = Join-Path $paths.Config 'runner-policy.json'
    $policy = Read-BridgeReviewedJson $policyFile $PolicySha256
    Assert-BridgeStandardToken $policy.serviceSid
    $pinFile = Join-Path $paths.Config 'node-release.json'
    Assert-BridgeSafePath $pinFile
    $pin = Get-Content -LiteralPath $pinFile -Raw | ConvertFrom-Json
    Assert-BridgeReleasePin $pin
    if ($policy.runtime.'node.exe' -ine $pin.sha256) { throw 'Unexpected runtime release.' }
    Assert-BridgeInstalledBoundary $paths $policy

    # Hold the handle without write/delete sharing. Both processes belong to the same trusted service identity.
    $key = [IO.File]::Open($paths.Key, 'Open', 'Read', 'Read')
    Assert-BridgeKey $paths $policy.serviceSid
    if ($key.Length -lt 1 -or $key.Length -gt 16384) { throw 'Unexpected key handle.' }
    $child = [Diagnostics.Process]::Start((New-BridgeChild $paths))
    $pipe = $child.StandardInput.BaseStream
    $buffer = [byte[]]::new(16384)
    try {
        while (($length = $key.Read($buffer, 0, $buffer.Length)) -gt 0) { $pipe.Write($buffer, 0, $length) }
    } finally {
        [Array]::Clear($buffer, 0, $buffer.Length)
        $pipe.Dispose()
    }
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

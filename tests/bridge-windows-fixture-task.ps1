param([string]$IdentitySid)
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
try {
    $moduleRoot = [IO.Path]::Combine($PSHOME, 'Modules')
    foreach ($module in 'Microsoft.PowerShell.Management', 'Microsoft.PowerShell.Security') {
        Microsoft.PowerShell.Core\Import-Module -Name ([IO.Path]::Combine($moduleRoot, $module, "$module.psd1"))
    }
    . ([IO.Path]::Combine($PSScriptRoot, 'BridgeBoundary.ps1'))
    Assert-BridgeStandardToken $IdentitySid
    Assert-BridgeAncestors ([IO.Path]::GetDirectoryName($PSScriptRoot))
    Assert-BridgeSafePath $PSScriptRoot
    Assert-BridgeAcl (Get-Acl -LiteralPath $PSScriptRoot).Sddl $IdentitySid $BridgeRx
    $fixture = [IO.Path]::Combine($PSScriptRoot, 'acl-fixture.txt')
    Assert-BridgeSafePath $fixture
    Assert-BridgeAcl (Get-Acl -LiteralPath $fixture).Sddl $IdentitySid $BridgeRx $false
    $handle = [IO.File]::Open($fixture, 'Open', 'Read', 'Read')
    $handle.Dispose()
    [IO.File]::WriteAllText([IO.Path]::Combine($PSScriptRoot, 'state', 'batch.ok'), 'INERT_BATCH_PASSED')
    exit 0
} catch { exit 1 }

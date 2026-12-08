param([string]$IdentitySid, [string]$ProbeSourceSha256, [string]$BoundarySourceSha256, [string]$SignerCertificateSha256)
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
try {
    $moduleRoot = [IO.Path]::Combine($PSHOME, 'Modules')
    foreach ($module in 'Microsoft.PowerShell.Management', 'Microsoft.PowerShell.Security', 'Microsoft.PowerShell.Utility') {
        Microsoft.PowerShell.Core\Import-Module -Name ([IO.Path]::Combine($moduleRoot, $module, "$module.psd1"))
    }
    $boundary = [IO.Path]::Combine($PSScriptRoot, 'BridgeBoundary.ps1')
    . $boundary
    Assert-BridgeStandardToken $IdentitySid
    Assert-BridgeAncestors ([IO.Path]::GetDirectoryName($PSScriptRoot))
    Assert-BridgeSafePath $PSScriptRoot
    Assert-BridgeAcl (Get-Acl -LiteralPath $PSScriptRoot).Sddl $IdentitySid $BridgeRx
    $null = Get-BridgeVerifiedScriptSha256 $PSCommandPath $ProbeSourceSha256 $SignerCertificateSha256
    $null = Get-BridgeVerifiedScriptSha256 $boundary $BoundarySourceSha256 $SignerCertificateSha256
    $fixture = [IO.Path]::Combine($PSScriptRoot, 'acl-fixture.txt')
    Assert-BridgeSafePath $fixture
    Assert-BridgeAcl (Get-Acl -LiteralPath $fixture).Sddl $IdentitySid $BridgeRx $false
    $handle = [IO.File]::Open($fixture, 'Open', 'Read', 'Read')
    $handle.Dispose()
    [IO.File]::WriteAllText([IO.Path]::Combine($PSScriptRoot, 'state', 'batch.ok'), 'INERT_BATCH_PASSED')
    exit 0
} catch { exit 1 }

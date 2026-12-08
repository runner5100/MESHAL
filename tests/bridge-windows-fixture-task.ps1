param([string]$IdentitySid)
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
try {
    . ([IO.Path]::Combine($PSScriptRoot, 'BridgeBoundary.ps1'))
    Assert-BridgeStandardToken $IdentitySid
    [IO.File]::WriteAllText([IO.Path]::Combine($PSScriptRoot, 'state', 'batch.ok'), 'INERT_BATCH_PASSED')
    exit 0
} catch { exit 1 }

# Task Scheduler runs this fixed file with the Windows PowerShell binary and -NoProfile.
param([string]$PolicySha256, [switch]$CheckHost)
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
$moduleRoot = [IO.Path]::Combine($PSHOME, 'Modules')
$env:PSModulePath = $moduleRoot

try {
    if ($args.Length) { throw 'Unexpected task arguments.' }
    foreach ($module in 'Microsoft.PowerShell.Management', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Security') {
        Microsoft.PowerShell.Core\Import-Module -Name ([IO.Path]::Combine($moduleRoot, $module, "$module.psd1"))
    }
    foreach ($name in 'Join-Path', 'Get-Acl', 'Get-FileHash', 'Get-AuthenticodeSignature', 'Get-Content', 'Get-Item', 'Get-ChildItem', 'ConvertFrom-Json') {
        $resolved = Microsoft.PowerShell.Core\Get-Command -Name $name
        if ($resolved.CommandType -notin 'Cmdlet', 'Function' -or !$resolved.Module.Path.StartsWith($moduleRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Untrusted host command.'
        }
    }
    $boundaryFile = [IO.Path]::Combine($PSScriptRoot, 'BridgeBoundary.ps1')
    if ($CheckHost) {
        . $boundaryFile
        foreach ($folder in 'CommonApplicationData', 'ProgramFiles') { Assert-BridgeAncestors ([Environment]::GetFolderPath($folder)) }
        'WINDOWS_HOST_CHECK_OK'
        exit 0
    }
    $install = [IO.Path]::Combine([Environment]::GetFolderPath('ProgramFiles'), 'MESHAL-Bridge-Pilot')
    if ([IO.Path]::Combine($install, 'runtime') -ine $PSScriptRoot -or $PolicySha256 -notmatch '^[a-fA-F0-9]{64}$') {
        throw 'Unexpected runner location or policy pin.'
    }
    $policyFile = [IO.Path]::Combine($install, 'config', 'runner-policy.json')
    foreach ($file in $policyFile, $boundaryFile) {
        for ($part = $file; $part; $part = [IO.Path]::GetDirectoryName($part)) {
            if ([IO.File]::GetAttributes($part) -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse path refused.' }
        }
    }
    $stream = [IO.File]::Open($policyFile, 'Open', 'Read', 'Read')
    try {
        if ($stream.Length -gt 65536 -or (Get-FileHash -InputStream $stream).Hash -ine $PolicySha256) { throw 'Reviewed policy mismatch.' }
        $stream.Position = 0
        $reader = [IO.StreamReader]::new($stream, [Text.UTF8Encoding]::new($false, $true))
        try { $policy = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    } finally { $stream.Dispose() }
    # AllSigned protects the entrypoint. Check the independently pinned helper before loading it.
    $stream = [IO.File]::Open($boundaryFile, 'Open', 'Read', 'Read')
    try {
        if ((Get-FileHash -InputStream $stream).Hash -ine $policy.runtime.'BridgeBoundary.ps1') { throw 'Reviewed helper mismatch.' }
        $signature = Get-AuthenticodeSignature -LiteralPath $boundaryFile
        if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or !$signature.SignerCertificate) {
            throw 'Untrusted helper signature.'
        }
        $certificate = [IO.MemoryStream]::new($signature.SignerCertificate.RawData)
        try { $digest = (Get-FileHash -InputStream $certificate).Hash } finally { $certificate.Dispose() }
        if ($digest -ine $policy.signerCertificateSha256) { throw 'Unreviewed helper signer.' }
        . $boundaryFile
    } finally { $stream.Dispose() }
    $paths = Get-BridgePaths
    Assert-BridgeStandardToken $policy.serviceSid
    $pinFile = Join-Path $paths.Config 'node-release.json'
    Assert-BridgeSafePath $pinFile
    $pin = Get-Content -LiteralPath $pinFile -Raw | ConvertFrom-Json
    Assert-BridgeReleasePin $pin
    if ($policy.runtime.'node.exe' -ine $pin.sha256) { throw 'Unexpected runtime release.' }
    Assert-BridgeInstalledBoundary $paths $policy

    exit (Invoke-BridgeChildWithKey $paths.Key (New-BridgeChild $paths) { Assert-BridgeKey $paths $policy.serviceSid })
} catch {
    exit 1
}

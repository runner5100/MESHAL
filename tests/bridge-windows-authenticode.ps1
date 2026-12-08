#requires -Version 5.1
param([Parameter(Mandatory)][string]$SignedVendorScript)
$ErrorActionPreference = 'Stop'
. ([IO.Path]::Combine([IO.Path]::GetDirectoryName($PSScriptRoot), 'scripts', 'bridge', 'windows', 'BridgeBoundary.ps1'))

$sample = [IO.Path]::GetFullPath($SignedVendorScript)
Assert-BridgeSafePath $sample
$sig = Get-AuthenticodeSignature -LiteralPath $sample
if ($sig.Status -ne 'Valid' -or $sig.SignatureType -ne 'Authenticode') { throw 'A pre-signed vendor script with a valid embedded signature is required.' }
$cert = Get-BridgeByteSha256 $sig.SignerCertificate.RawData
$source = Get-BridgeSignedSourceSha256 ([IO.File]::ReadAllBytes($sample))
$digest = (Get-FileHash -LiteralPath $sample -Algorithm SHA256).Hash
if ((Get-BridgeVerifiedScriptSha256 $sample $source $cert) -ine $digest) { throw 'Incorrect raw digest for the pre-signed script.' }

$root = Join-Path ([IO.Path]::GetTempPath()) ('MESHAL-Authenticode-' + [Guid]::NewGuid())
New-BridgeAtomicDirectory $root $null
$copy = Join-Path $root 'vendor-copy.ps1'
function Assert-SignatureRejection([scriptblock]$Action, [string]$Reason) {
    try { $null = & $Action } catch {
        if ($_.Exception.Message -notmatch $Reason) { throw }
        return
    }
    throw 'Unexpected success for an invalid signature, signer or source.'
}
try {
    [IO.File]::Copy($sample, $copy, $false)
    if ((Get-BridgeVerifiedScriptSha256 $copy $source $cert) -ine $digest) { throw 'Signed copy verification changed raw bytes.' }
    $wrongSigner = if ($cert[0] -eq 'a') { 'b' + $cert.Substring(1) } else { 'a' + $cert.Substring(1) }
    Assert-SignatureRejection { Get-BridgeVerifiedScriptSha256 $copy $source $wrongSigner } 'signer certificate'
    Assert-SignatureRejection { Get-BridgeVerifiedScriptSha256 $copy ('1' * 64) $cert } 'source differs'
    $body = [IO.File]::ReadAllText($sample)
    [IO.File]::WriteAllText($copy, ("# Inert test edit`r`n" + $body), [Text.UTF8Encoding]::new($false))
    $updated = Get-BridgeSignedSourceSha256 ([IO.File]::ReadAllBytes($copy))
    Assert-SignatureRejection { Get-BridgeVerifiedScriptSha256 $copy $updated $cert } 'signer certificate'
    "BRIDGE_NATIVE_AUTHENTICODE_PASSED PS$($PSVersionTable.PSVersion.Major) (five checks)"
} finally {
    [IO.File]::Delete($copy)
    [IO.Directory]::Delete($root, $false)
}

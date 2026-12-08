# Shared by the Windows setup and the protected launcher. Loading defines functions only.
$BridgeAdmin = 'S-1-5-32-544'
$BridgeSystem = 'S-1-5-18'
$BridgeTrustedInstaller = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
$BridgeForbiddenGroups = @($BridgeAdmin, 'S-1-5-32-547', 'S-1-5-32-548', 'S-1-5-32-549', 'S-1-5-32-550', 'S-1-5-32-551', 'S-1-5-32-578')
$BridgeRx = 0x1200a9
$BridgeModify = 0x1301bf
$BridgeFull = 0x1f01ff
$BridgeTaskFolderName = 'MESHAL-Bridge-Pilot'
$BridgeTaskName = 'ReadOnlyPreview'
$BridgeTaskSddl = 'O:BAG:SYD:P(A;;FA;;;SY)(A;;FA;;;BA)'

function Get-BridgePaths {
    $adminRoot = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) $BridgeTaskFolderName
    $dataRoot = [Environment]::GetFolderPath('CommonApplicationData')
    $data = Join-Path $dataRoot $BridgeTaskFolderName
    @{
        Install = $adminRoot
        Runtime = Join-Path $adminRoot 'runtime'
        Config = Join-Path $adminRoot 'config'
        Data = $data
        State = Join-Path $data 'state'
        KeyStore = Join-Path $data 'key'
        Key = Join-Path $data 'key\app.pem'
        PowerShell = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
    }
}

function Assert-BridgeSafePath([string]$Path) {
    if ($Path -notmatch '^[A-Za-z]:\\' -or $Path.Substring(2) -match '[:%"<>|?*\x00-\x1f]' -or
        ($Path.Substring(3) -split '\\' | Where-Object { $_ -match '[. ]$' }) -or [IO.Path]::GetFullPath($Path) -cne $Path) {
        throw 'Expected a canonical absolute local path.'
    }
    $volume = [IO.DriveInfo]::new($Path.Substring(0, 3))
    if ($volume.DriveType -ne 'Fixed' -or $volume.DriveFormat -ne 'NTFS') { throw 'Expected local NTFS.' }
    for ($cursor = $Path; $cursor; $cursor = [IO.Path]::GetDirectoryName($cursor)) {
        try { $attributes = [IO.File]::GetAttributes($cursor) }
        catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] { continue }
        if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse path refused.' }
    }
}

function Assert-BridgeAcl([string]$Sddl, [string]$ServiceSid, [int]$ServiceMask, [bool]$Protected = $true, [switch]$TaskObject) {
    $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($Sddl)
    $acl = $descriptor.DiscretionaryAcl
    if (!$acl -or $descriptor.Owner.Value -notin @($BridgeAdmin, $BridgeSystem) -or
        ($Protected -and !($descriptor.ControlFlags -band [Security.AccessControl.ControlFlags]::DiscretionaryAclProtected))) {
        throw 'Unexpected owner or unprotected ACL.'
    }
    $expected = @{$BridgeAdmin = $BridgeFull; $BridgeSystem = $BridgeFull}
    if ($ServiceSid) { $expected[$ServiceSid] = $ServiceMask }
    if ($acl.Count -ne $expected.Count) { throw 'Unexpected ACL entries.' }
    foreach ($entry in $acl) {
        $mask = $entry.AccessMask
        if ($TaskObject -and $mask -eq 0x10000000) { $mask = $BridgeFull }
        if ($entry.AceType -ne 'AccessAllowed' -or
            ([int]$entry.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly) -or
            !$expected.ContainsKey($entry.SecurityIdentifier.Value) -or
            $mask -ne $expected[$entry.SecurityIdentifier.Value]) { throw 'Unexpected ACL rights.' }
        $expected.Remove($entry.SecurityIdentifier.Value)
    }
}

function Assert-BridgeAncestorAcl([string]$Sddl) {
    $trusted = @($BridgeAdmin, $BridgeSystem, $BridgeTrustedInstaller)
    $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($Sddl)
    if ($null -eq $descriptor.DiscretionaryAcl -or $descriptor.Owner.Value -notin $trusted) { throw 'Untrusted ancestor owner or missing ACL.' }
    # Creating siblings and writing attributes do not confer DELETE, DELETE_CHILD, WRITE_DAC or WRITE_OWNER.
    $replacement = 0x100d0040 # Includes GENERIC_ALL in an unmapped ACE.
    foreach ($ace in $descriptor.DiscretionaryAcl) {
        if ($ace -isnot [Security.AccessControl.QualifiedAce]) { throw 'Unsupported ancestor ACE.' }
        if ($ace.SecurityIdentifier.Value -notin $trusted -and $ace.AceQualifier -eq 'AccessAllowed' -and
            !([int]$ace.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly) -and
            ($ace.AccessMask -band $replacement)) { throw 'Untrusted ancestor rights can replace a protected path.' }
    }
}

function Assert-BridgeAncestors([string]$Directory) {
    Assert-BridgeSafePath $Directory
    for ($cursor = $Directory; $cursor; $cursor = [IO.Path]::GetDirectoryName($cursor)) {
        Assert-BridgeAncestorAcl (Get-Acl -LiteralPath $cursor).Sddl
    }
}

function Assert-BridgeStandardTokenText([string]$Groups, [string]$Privileges) {
    $sidMatches = [regex]::Matches($Groups, '(?<![\w-])S-1-(?:\d+-)+\d+(?![\w-])')
    if ($sidMatches.Count -eq 0 -or $Privileges -notmatch '\bSe\w+Privilege\b') { throw 'Cannot establish effective token rights.' }
    foreach ($entry in $sidMatches) {
        if ($entry.Value -in $BridgeForbiddenGroups) { throw 'Privileged group present in effective token.' }
    }
    if ($Privileges -match '\bSe(Debug|Backup|Restore|TakeOwnership|Tcb|CreateToken|LoadDriver|AssignPrimaryToken|Impersonate|ManageVolume|Relabel|Security|SystemEnvironment|TrustedCredManAccess)Privilege\b') {
        throw 'Privileged right present in effective token.'
    }
}

function Assert-BridgeForbiddenGroupMembers([string]$AccountSid, [string[]]$LocalUserSids, [string[]]$MemberSids) {
    foreach ($member in $MemberSids) {
        if ($member -eq $AccountSid) { throw 'Account belongs to a privileged local group.' }
        if (!$member -or $member -notin $LocalUserSids) {
            # Token-dependent principals and external providers cannot be expanded from the local user list.
            throw 'Privileged group includes a principal that is not an identified local user.'
        }
    }
}

function Assert-BridgeStandardToken([string]$ExpectedSid) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    if ($identity.User.Value -cne $ExpectedSid) { throw 'Unexpected run identity.' }
    $whoami = [IO.Path]::Combine([Environment]::SystemDirectory, 'whoami.exe')
    $groups = & $whoami /groups /fo csv /nh
    if ($LASTEXITCODE -ne 0) { throw 'Cannot query effective token groups.' }
    $privileges = & $whoami /priv /fo csv /nh
    if ($LASTEXITCODE -ne 0) { throw 'Cannot query effective token privileges.' }
    # Inspect token membership including deny-only SIDs, and privileges that are currently disabled.
    Assert-BridgeStandardTokenText ($groups -join "`n") ($privileges -join "`n")
}

function Assert-BridgeSha256([string]$Path, [string]$Hash) {
    Assert-BridgeSafePath $Path
    if ($Hash -notmatch '^[A-Fa-f0-9]{64}$' -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ine $Hash) {
        throw 'Reviewed SHA-256 mismatch.'
    }
}

function Read-BridgeReviewedJson([string]$Path, [string]$Hash) {
    Assert-BridgeSafePath $Path
    if ($Hash -notmatch '^[A-Fa-f0-9]{64}$') { throw 'Reviewed SHA-256 required.' }
    $stream = [IO.File]::Open($Path, 'Open', 'Read', 'Read')
    try {
        if ($stream.Length -gt 65536 -or (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ine $Hash) {
            throw 'Reviewed SHA-256 mismatch.'
        }
        $stream.Position = 0
        $reader = [IO.StreamReader]::new($stream, [Text.UTF8Encoding]::new($false, $true))
        try { $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    } finally { $stream.Dispose() }
}

function Get-BridgeByteSha256([byte[]]$Bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-', '') }
    finally { $sha.Dispose() }
}

function Get-BridgeSignedSourceSha256([byte[]]$Bytes) {
    $reader = [IO.StreamReader]::new([IO.MemoryStream]::new($Bytes), [Text.UTF8Encoding]::new($false, $true), $true)
    try { $text = $reader.ReadToEnd().Replace("`r`n", "`n") }
    finally { $reader.Dispose() }
    $trailer = [regex]::Match($text, '(?m)^# SIG # Begin signature block\n(?:# [A-Za-z0-9+/=]+\n)+# SIG # End signature block\n*\z')
    if (!$trailer.Success -or $trailer.Index -eq 0 -or ($text.Substring(0, $trailer.Index) -match '(?m)^# SIG # (Begin|End) signature block')) {
        throw 'Unexpected PowerShell signature trailer.'
    }
    $source = $text.Substring(0, $trailer.Index).TrimEnd([char]10) + "`n"
    Get-BridgeByteSha256 ([Text.Encoding]::UTF8.GetBytes($source))
}

function Assert-BridgeSigner($Signature, [string]$SignerCertificateSha256) {
    if ($SignerCertificateSha256 -notmatch '^[a-fA-F0-9]{64}$' -or $Signature.Status -ne 'Valid' -or
        $Signature.SignatureType -ne 'Authenticode' -or !$Signature.SignerCertificate -or
        (Get-BridgeByteSha256 $Signature.SignerCertificate.RawData) -ine $SignerCertificateSha256) {
        throw 'PowerShell signer certificate does not match the external review.'
    }
}

function Get-BridgeVerifiedScriptSha256([string]$Path, [string]$ReviewedSourceSha256, [string]$SignerCertificateSha256) {
    Assert-BridgeSafePath $Path
    if ($ReviewedSourceSha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'Reviewed PowerShell source hash required.' }
    $file = [IO.File]::Open($Path, 'Open', 'Read', 'Read')
    try {
        if ($file.Length -gt 1048576) { throw 'Signed PowerShell file exceeds the reviewed size limit.' }
        $copy = [IO.MemoryStream]::new()
        try { $file.CopyTo($copy); $bytes = $copy.ToArray() } finally { $copy.Dispose() }
        if ((Get-BridgeSignedSourceSha256 $bytes) -ine $ReviewedSourceSha256) { throw 'Signed PowerShell source differs from the review.' }
        # The script SIP reads native file bytes via LiteralPath on both 5.1 and 7.
        # Hold the read-only sharing lock through the signature and the pathname digest check.
        Assert-BridgeSigner (Get-AuthenticodeSignature -LiteralPath $Path) $SignerCertificateSha256
        $digest = Get-BridgeByteSha256 $bytes
        if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ine $digest) { throw 'Signed PowerShell file changed during verification.' }
        $digest
    } finally { $file.Dispose() }
}

function Initialize-BridgeNativeChecks {
    if (!('MeshalBridge.NativeDirectory' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
namespace MeshalBridge {
    public static class NativeDirectory {
        [StructLayout(LayoutKind.Sequential)]
        private struct Attributes {
            public int Length;
            public IntPtr Descriptor;
            [MarshalAs(UnmanagedType.Bool)] public bool Inherit;
        }
        [DllImport("kernel32.dll", EntryPoint = "CreateDirectoryW", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CreateDirectory(string path, ref Attributes attributes);
        [DllImport("kernel32.dll", EntryPoint = "CreateFileW", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern SafeFileHandle Open(string path, uint access, uint sharing, IntPtr security,
            uint disposition, uint flags, IntPtr template);
        public static int CheckAccess(string path, uint access) {
            using (SafeFileHandle handle = Open(path, access, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
                int error = Marshal.GetLastWin32Error();
                return handle.IsInvalid ? error : 0;
            }
        }
        public static void Create(string path, byte[] descriptor) {
            GCHandle pinned = default(GCHandle);
            try {
                var attributes = new Attributes { Length = Marshal.SizeOf(typeof(Attributes)) };
                if (descriptor != null && descriptor.Length != 0) {
                    pinned = GCHandle.Alloc(descriptor, GCHandleType.Pinned);
                    attributes.Descriptor = pinned.AddrOfPinnedObject();
                }
                if (!CreateDirectory(path, ref attributes)) throw new Win32Exception(Marshal.GetLastWin32Error());
            } finally { if (pinned.IsAllocated) pinned.Free(); }
        }
    }
}
'@
    }
}

function New-BridgeAtomicDirectory([string]$Path, [byte[]]$Descriptor) {
    Assert-BridgeSafePath $Path
    Initialize-BridgeNativeChecks
    [MeshalBridge.NativeDirectory]::Create($Path, $Descriptor)
}

function Assert-BridgeHandleDenied([string]$Path, [uint32]$Access) {
    Initialize-BridgeNativeChecks
    $result = [MeshalBridge.NativeDirectory]::CheckAccess($Path, $Access)
    if ($result -eq 0) { throw 'Unexpected fixture access.' }
    if ($result -ne 5) { throw 'Fixture access check inconclusive.' }
}

function Assert-BridgePolicyReview($Policy, $Manifest, [string]$ConfigSha256, [string]$OwnerPublicKeySha256, [string]$NodeReleaseSha256, [string]$SignerCertificateSha256) {
    foreach ($pin in $ConfigSha256, $OwnerPublicKeySha256, $NodeReleaseSha256, $SignerCertificateSha256) {
        if ($pin -notmatch '^[A-Fa-f0-9]{64}$') { throw 'External configuration hashes required.' }
    }
    if ($Policy.config.'config.json' -ine $ConfigSha256 -or $Policy.config.'owner-public.pem' -ine $OwnerPublicKeySha256 -or
        $Policy.config.'node-release.json' -ine $NodeReleaseSha256 -or $Policy.signerCertificateSha256 -ine $SignerCertificateSha256) {
        throw 'Policy differs from external configuration or signer review.'
    }
    $names = @(Get-BridgePayload)
    if (@($Manifest.PSObject.Properties.Name).Count -ne $names.Count -or
        @($Policy.runtime.PSObject.Properties.Name).Count -ne ($names.Count + 1) -or
        @($Policy.scriptSource.PSObject.Properties.Name).Count -ne @($names | Where-Object { $_.EndsWith('.ps1') }).Count) {
        throw 'Unexpected reviewed manifest entries.'
    }
    foreach ($name in $names) {
        $sourceHash = if ($name.EndsWith('.ps1')) { $Policy.scriptSource.$name } else { $Policy.runtime.$name }
        if ($Manifest.$name -notmatch '^[A-Fa-f0-9]{64}$' -or $Manifest.$name -ine $sourceHash -or $Policy.runtime.$name -notmatch '^[a-fA-F0-9]{64}$') {
            throw 'Policy differs from external payload review.'
        }
    }
}

function Assert-BridgeKey([hashtable]$Paths, [string]$ServiceSid) {
    Assert-BridgeSafePath $Paths.KeyStore
    Assert-BridgeAncestors ([IO.Path]::GetDirectoryName($Paths.Data))
    Assert-BridgeAcl (Get-Acl -LiteralPath $Paths.Data).Sddl $ServiceSid $BridgeRx
    Assert-BridgeAcl (Get-Acl -LiteralPath $Paths.KeyStore).Sddl $ServiceSid $BridgeRx
    Assert-BridgeSafePath $Paths.Key
    Assert-BridgeAcl (Get-Acl -LiteralPath $Paths.Key).Sddl $ServiceSid $BridgeRx $false
    $meta = Get-Item -LiteralPath $Paths.Key -Force
    if ($meta.PSIsContainer -or $meta.Length -lt 1 -or $meta.Length -gt 16384) { throw 'Unexpected key file metadata.' }
}

function Assert-BridgeReleasePin($Pin) {
    if ($Pin.status -cne 'verified' -or $Pin.version -notmatch '^24\.\d+\.\d+$' -or
        $Pin.sha256 -notmatch '^[0-9A-Fa-f]{64}$' -or $Pin.release -cne "https://nodejs.org/download/release/v$($Pin.version)/") {
        throw 'Patched Node release pin is pending or invalid.'
    }
}

function Assert-BridgePinnedNode([string]$Node, $Pin) {
    Assert-BridgeReleasePin $Pin
    Assert-BridgeSafePath $Node
    if ((Get-FileHash -LiteralPath $Node -Algorithm SHA256).Hash -ine $Pin.sha256) { throw 'Node SHA-256 mismatch.' }
    $authenticode = Get-AuthenticodeSignature -LiteralPath $Node
    $file = [Diagnostics.FileVersionInfo]::GetVersionInfo($Node)
    if ($authenticode.Status -ne 'Valid' -or $authenticode.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'OpenJS Foundation' -or
        "$($file.FileMajorPart).$($file.FileMinorPart).$($file.FileBuildPart)" -ne $Pin.version) { throw 'Node signature or version mismatch.' }
}

function Get-BridgePayload {
    @('Invoke-BridgePreview.ps1', 'BridgeBoundary.ps1', 'scripts\bridge\app-signer.mjs', 'scripts\bridge\authorization.mjs',
        'scripts\bridge\github-app.mjs', 'scripts\bridge\protected-preview.mjs', 'scripts\bridge\runner.mjs', 'scripts\bridge\worker.mjs')
}

function Assert-BridgeInstalledBoundary([hashtable]$Paths, $Policy) {
    $sid = $Policy.serviceSid
    if ($sid -notmatch '^S-1-5-21-\d+-\d+-\d+-\d+$') { throw 'Invalid service identity policy.' }
    foreach ($root in $Paths.Install, $Paths.Data, $Paths.State) {
        Assert-BridgeSafePath $root
        Assert-BridgeAncestors ([IO.Path]::GetDirectoryName($root))
        $mask = if ($root -eq $Paths.State) { $BridgeModify } else { $BridgeRx }
        Assert-BridgeAcl (Get-Acl -LiteralPath $root).Sddl $sid $mask
    }
    foreach ($folder in $Paths.Config, $Paths.Runtime, (Join-Path $Paths.Runtime 'scripts'), (Join-Path $Paths.Runtime 'scripts\bridge')) {
        Assert-BridgeSafePath $folder
        Assert-BridgeAcl (Get-Acl -LiteralPath $folder).Sddl $sid $BridgeRx $false
    }
    $expected = @(Get-BridgePayload) + @('node.exe')
    $files = @($Policy.runtime.PSObject.Properties.Name)
    if ($files.Count -ne $expected.Count -or @($files | Where-Object { $_ -cnotin $expected }).Count) { throw 'Unexpected runtime manifest.' }
    foreach ($name in $expected) {
        $file = Join-Path $Paths.Runtime $name
        Assert-BridgeSafePath $file
        Assert-BridgeAcl (Get-Acl -LiteralPath $file).Sddl $sid $BridgeRx $false
        $digest = if ($name.EndsWith('.ps1')) { Get-BridgeVerifiedScriptSha256 $file $Policy.scriptSource.$name $Policy.signerCertificateSha256 }
        else { (Get-FileHash -LiteralPath $file).Hash }
        if ($Policy.runtime.$name -notmatch '^[A-Fa-f0-9]{64}$' -or $digest -ine $Policy.runtime.$name) {
            throw 'Runtime pin mismatch.'
        }
    }
    foreach ($pair in @(@($Paths.Runtime, @('Invoke-BridgePreview.ps1', 'BridgeBoundary.ps1', 'node.exe', 'scripts')),
            @((Join-Path $Paths.Runtime 'scripts'), @('bridge')),
            @((Join-Path $Paths.Runtime 'scripts\bridge'), @($expected | Where-Object { $_ -like 'scripts\bridge\*' } | ForEach-Object { [IO.Path]::GetFileName($_) })))) {
        $actual = @(Get-ChildItem -LiteralPath $pair[0] -Force | ForEach-Object Name)
        if ($actual.Count -ne $pair[1].Count -or @($actual | Where-Object { $_ -cnotin $pair[1] }).Count) { throw 'Unexpected runtime file.' }
    }
    foreach ($name in 'runner-policy.json', 'config.json', 'owner-public.pem', 'approval.json', 'node-release.json') {
        $file = Join-Path $Paths.Config $name
        Assert-BridgeSafePath $file
        Assert-BridgeAcl (Get-Acl -LiteralPath $file).Sddl $sid $BridgeRx $false
        if ($name -in 'config.json', 'owner-public.pem', 'node-release.json' -and
            (Get-FileHash -LiteralPath $file).Hash -ine $Policy.config.$name) { throw 'Configuration pin mismatch.' }
    }
    Assert-BridgeKey $Paths $sid
}

function New-BridgeTaskXml([hashtable]$Paths, [string]$ServiceSid, [string]$RunnerPolicySha256, [switch]$Inert) {
    if ($ServiceSid -notmatch '^S-1-5-21-\d+-\d+-\d+-\d+$') { throw 'Expected local account SID.' }
    if (!$Inert -and $RunnerPolicySha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'Expected reviewed runner policy hash.' }
    $command = [Security.SecurityElement]::Escape($Paths.PowerShell)
    $working = [Security.SecurityElement]::Escape($Paths.Runtime)
    $launcher = Join-Path $Paths.Runtime 'Invoke-BridgePreview.ps1'
    $arguments = '<Arguments>' + [Security.SecurityElement]::Escape("-NoLogo -NoProfile -NonInteractive -ExecutionPolicy AllSigned -File `"$launcher`" -PolicySha256 $RunnerPolicySha256") + '</Arguments>'
    if ($Inert) {
        $system = [Environment]::SystemDirectory
        $command = [Security.SecurityElement]::Escape((Join-Path $system 'whoami.exe'))
        $working = [Security.SecurityElement]::Escape($system)
        $arguments = ''
    }
    @"
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Principals><Principal id="Bridge"><UserId>$ServiceSid</UserId><LogonType>Password</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><AllowHardTerminate>true</AllowHardTerminate><AllowStartOnDemand>false</AllowStartOnDemand><StartWhenAvailable>false</StartWhenAvailable><Enabled>false</Enabled><ExecutionTimeLimit>PT5M</ExecutionTimeLimit></Settings>
  <Actions Context="Bridge"><Exec><Command>$command</Command>$arguments<WorkingDirectory>$working</WorkingDirectory></Exec></Actions>
</Task>
"@
}

function New-BridgeLabTaskXml([hashtable]$Paths, [string]$ServiceSid, [string]$Root,
    [string]$ProbeSourceSha256, [string]$BoundarySourceSha256, [string]$SignerCertificateSha256) {
    Assert-BridgeSafePath $Root
    foreach ($pin in $ProbeSourceSha256, $BoundarySourceSha256, $SignerCertificateSha256) {
        if ($pin -notmatch '^[a-fA-F0-9]{64}$') { throw 'Reviewed VM fixture hashes are required.' }
    }
    [xml]$doc = New-BridgeTaskXml $Paths $ServiceSid -Inert
    $ns = [Xml.XmlNamespaceManager]::new($doc.NameTable)
    $ns.AddNamespace('t', $doc.DocumentElement.NamespaceURI)
    $action = $doc.SelectSingleNode('/t:Task/t:Actions/t:Exec', $ns)
    $action.SelectSingleNode('t:Command', $ns).InnerText = [string]$Paths.PowerShell
    $action.SelectSingleNode('t:WorkingDirectory', $ns).InnerText = $Root
    $probe = [IO.Path]::Combine($Root, 'bridge-windows-fixture-task.ps1')
    $argsNode = $doc.CreateElement('Arguments', $doc.DocumentElement.NamespaceURI)
    $argsNode.InnerText = "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy AllSigned -File `"$probe`" -IdentitySid $ServiceSid" +
        " -ProbeSourceSha256 $ProbeSourceSha256 -BoundarySourceSha256 $BoundarySourceSha256 -SignerCertificateSha256 $SignerCertificateSha256"
    [void]$action.AppendChild($argsNode)
    $doc.SelectSingleNode('/t:Task/t:Settings/t:Enabled', $ns).InnerText = 'true'
    $doc.SelectSingleNode('/t:Task/t:Settings/t:AllowStartOnDemand', $ns).InnerText = 'true'
    $doc.OuterXml
}

function Assert-BridgeTask([string]$Xml, [hashtable]$Paths, [string]$ServiceSid, [string]$RunnerPolicySha256) {
    Assert-BridgeTaskDocument $Xml (New-BridgeTaskXml $Paths $ServiceSid $RunnerPolicySha256)
}

function Assert-BridgeTaskDocument([string]$Xml, [string]$ExpectedXml) {
    function Read-TaskXml([string]$Text) {
        $settings = [Xml.XmlReaderSettings]::new()
        $settings.DtdProcessing = 'Prohibit'; $settings.XmlResolver = $null
        $settings.MaxCharactersInDocument = 65536
        $settings.IgnoreWhitespace = $true
        $reader = [Xml.XmlReader]::Create([IO.StringReader]::new($Text), $settings)
        try { $doc = [Xml.XmlDocument]::new(); $doc.Load($reader); return ,$doc }
        finally { $reader.Dispose() }
    }
    function Compare-TaskNode($Actual, $Expected) {
        if ($Actual.NodeType -ne $Expected.NodeType -or $Actual.LocalName -cne $Expected.LocalName -or
            $Actual.NamespaceURI -cne $Expected.NamespaceURI -or $Actual.Attributes.Count -ne $Expected.Attributes.Count -or
            $Actual.ChildNodes.Count -ne $Expected.ChildNodes.Count -or $Actual.Value -cne $Expected.Value) { throw 'Unexpected task definition.' }
        foreach ($attribute in $Expected.Attributes) {
            if ($Actual.GetAttribute($attribute.LocalName, $attribute.NamespaceURI) -cne $attribute.Value) { throw 'Unexpected task definition.' }
        }
        for ($i = 0; $i -lt $Expected.ChildNodes.Count; $i++) { Compare-TaskNode $Actual.ChildNodes[$i] $Expected.ChildNodes[$i] }
    }
    try { $actual = Read-TaskXml $Xml; $expected = Read-TaskXml $ExpectedXml }
    catch { throw 'Unexpected task definition.' }
    $ns = [Xml.XmlNamespaceManager]::new($actual.NameTable)
    $ns.AddNamespace('t', 'http://schemas.microsoft.com/windows/2004/02/mit/task')
    # Windows may export descriptive metadata, an empty Triggers element and safe defaults.
    $registration = $actual.SelectSingleNode('/t:Task/t:RegistrationInfo', $ns)
    if ($registration) {
        if ($registration.Attributes.Count -or @($registration.ChildNodes | Where-Object {
                    $_.LocalName -cnotin 'URI', 'Date', 'Author', 'Description' -or $_.NamespaceURI -cne $registration.NamespaceURI -or
                    $_.Attributes.Count -or @($_.ChildNodes | Where-Object NodeType -ne 'Text').Count
                }).Count) { throw 'Unexpected task definition.' }
        [void]$registration.ParentNode.RemoveChild($registration)
    }
    $triggers = $actual.SelectSingleNode('/t:Task/t:Triggers', $ns)
    if ($triggers -and !$triggers.Attributes.Count -and !$triggers.ChildNodes.Count) { [void]$triggers.ParentNode.RemoveChild($triggers) }
    $optional = @{Hidden='false'; WakeToRun='false'; Priority='7'; RunOnlyIfIdle='false'; RunOnlyIfNetworkAvailable='false';
        UseUnifiedSchedulingEngine='false'; DisallowStartOnRemoteAppSession='false'; Volatile='false';
        IdleSettings=@{Duration='PT10M'; WaitTimeout='PT1H'; StopOnIdleEnd='true'; RestartOnIdle='false'}}
    foreach ($name in $optional.Keys) {
        $nodes = $actual.SelectNodes("/t:Task/t:Settings/t:$name", $ns)
        if ($nodes.Count -eq 0) { continue }
        if ($nodes.Count -ne 1 -or $nodes[0].Attributes.Count) { throw 'Unexpected task definition.' }
        $node = $nodes[0]
        if ($optional[$name] -is [hashtable]) {
            $defaults = $optional[$name]
            $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
            foreach ($field in $node.ChildNodes) {
                if ($field.LocalName -cnotin $defaults.Keys -or !$seen.Add($field.LocalName) -or
                    $field.NamespaceURI -cne $node.NamespaceURI -or $field.Attributes.Count -or $field.ChildNodes.Count -ne 1 -or
                    $field.FirstChild.NodeType -ne 'Text' -or $field.InnerText -cne $defaults[$field.LocalName]) { throw 'Unexpected task definition.' }
            }
        } elseif ($node.ChildNodes.Count -ne 1 -or $node.FirstChild.NodeType -ne 'Text' -or $node.InnerText -cne $optional[$name]) { throw 'Unexpected task definition.' }
        [void]$node.ParentNode.RemoveChild($node)
    }
    function Sort-TaskChildren($Node) {
        foreach ($child in @($Node.ChildNodes | Where-Object NodeType -eq 'Element' | Sort-Object LocalName -CaseSensitive)) {
            Sort-TaskChildren $child
            [void]$Node.AppendChild($child)
        }
    }
    Sort-TaskChildren $actual.DocumentElement
    Sort-TaskChildren $expected.DocumentElement
    Compare-TaskNode $actual.DocumentElement $expected.DocumentElement
}

function Assert-BridgeTaskInventory([string[]]$Names, [int]$SubfolderCount) {
    if ($SubfolderCount -ne 0 -or $Names.Count -ne 1 -or $Names[0] -cne $BridgeTaskName) { throw 'Unexpected task or subfolder.' }
}

function New-BridgeChild([hashtable]$Paths) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = Join-Path $Paths.Runtime 'node.exe'
    $info.WorkingDirectory = $Paths.Runtime
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.CreateNoWindow = $true
    $info.EnvironmentVariables.Clear()
    $system = [Environment]::SystemDirectory
    $windows = [IO.Path]::GetDirectoryName($system)
    $info.EnvironmentVariables['SystemRoot'] = $windows
    $info.EnvironmentVariables['WINDIR'] = $windows
    $info.EnvironmentVariables['PATH'] = $system
    $info.Arguments = '--no-addons --use-bundled-ca "{0}" "{1}" "{2}"' -f (Join-Path $Paths.Runtime 'scripts\bridge\protected-preview.mjs'), $Paths.Config, $Paths.State
    return $info
}

function Invoke-BridgeChildWithKey([string]$KeyPath, [Diagnostics.ProcessStartInfo]$StartInfo, [scriptblock]$VerifyKey) {
    $key = $null
    $child = $null
    try {
        & $VerifyKey
        # Deny write/delete sharing while checking metadata and streaming to the child.
        $key = [IO.File]::Open($KeyPath, 'Open', 'Read', 'Read')
        & $VerifyKey
        if ($key.Length -lt 1 -or $key.Length -gt 16384) { throw 'Unexpected key handle.' }
        $child = [Diagnostics.Process]::Start($StartInfo)
        $errorRead = if ($StartInfo.RedirectStandardError) { $child.StandardError.ReadToEndAsync() }
        $pipe = $child.StandardInput.BaseStream
        $buffer = [byte[]]::new(16384)
        try {
            while (($length = $key.Read($buffer, 0, $buffer.Length)) -gt 0) { $pipe.Write($buffer, 0, $length) }
        } finally {
            [Array]::Clear($buffer, 0, $buffer.Length)
            $pipe.Dispose()
        }
        if (!$child.WaitForExit(120000)) { throw 'Preview timeout.' }
        [pscustomobject]@{
            ExitCode = $child.ExitCode
            StandardError = if ($errorRead) { $errorRead.GetAwaiter().GetResult() }
        }
    } finally {
        if ($key) { $key.Dispose() }
        if ($child) { try { if (!$child.HasExited) { $child.Kill() } } finally { $child.Dispose() } }
    }
}

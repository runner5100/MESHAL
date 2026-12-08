# Shared by the Windows setup and the protected launcher. Loading defines functions only.
$BridgeAdmin = 'S-1-5-32-544'
$BridgeSystem = 'S-1-5-18'
$BridgeTrustedInstaller = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
$BridgeRx = 0x1200a9
$BridgeModify = 0x1301bf
$BridgeFull = 0x1f01ff
$BridgeTaskFolderName = 'MESHAL-Bridge-Pilot'
$BridgeTaskName = 'ReadOnlyPreview'
$BridgeTaskSddl = 'O:BAG:SYD:P(A;;FA;;;SY)(A;;FA;;;BA)'

function Get-BridgePaths {
    $adminRoot = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) $BridgeTaskFolderName
    $dataRoot = [Environment]::GetFolderPath('CommonApplicationData')
    @{
        Install = $adminRoot
        Runtime = Join-Path $adminRoot 'runtime'
        Config = Join-Path $adminRoot 'config'
        State = Join-Path $dataRoot 'MESHAL-Bridge-Pilot-State'
        KeyStore = Join-Path $dataRoot 'MESHAL-Bridge-Pilot-Key'
        Key = Join-Path $dataRoot 'MESHAL-Bridge-Pilot-Key\app.pem'
        PowerShell = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
    }
}

function Assert-BridgeSafePath([string]$Path) {
    if ($Path -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($Path) -cne $Path -or
        $Path.Substring(2) -match '[:%"<>|?*\x00-\x1f]' -or ($Path.Substring(3) -split '\\' | Where-Object { $_ -match '[. ]$' })) {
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

function Assert-BridgeAcl([string]$Sddl, [string]$ServiceSid, [int]$ServiceMask, [bool]$Protected = $true) {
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
        if ($entry.AceType -ne 'AccessAllowed' -or
            ($entry.AceFlags -band [Security.AccessControl.AceFlags]::InheritOnly) -or
            !$expected.ContainsKey($entry.SecurityIdentifier.Value) -or
            $entry.AccessMask -ne $expected[$entry.SecurityIdentifier.Value]) { throw 'Unexpected ACL rights.' }
        $expected.Remove($entry.SecurityIdentifier.Value)
    }
}

function Assert-BridgeAncestors([string]$Directory) {
    $trusted = @($BridgeAdmin, $BridgeSystem, $BridgeTrustedInstaller)
    $dangerous = [Security.AccessControl.FileSystemRights]'Delete, DeleteSubdirectoriesAndFiles, ChangePermissions, TakeOwnership, WriteAttributes, WriteExtendedAttributes'
    for ($cursor = $Directory; $cursor; $cursor = [IO.Path]::GetDirectoryName($cursor)) {
        $acl = Get-Acl -LiteralPath $cursor
        if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted) { throw 'Untrusted ancestor owner.' }
        foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
            if ($rule.IdentityReference.Value -notin $trusted -and $rule.AccessControlType -eq 'Allow' -and
                !($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -and
                ($rule.FileSystemRights -band $dangerous)) { throw 'Untrusted ancestor rights.' }
        }
    }
}

function Assert-BridgeKey([hashtable]$Paths, [string]$ServiceSid) {
    Assert-BridgeSafePath $Paths.KeyStore
    Assert-BridgeAncestors ([IO.Path]::GetDirectoryName($Paths.KeyStore))
    Assert-BridgeAcl (Get-Acl -LiteralPath $Paths.KeyStore).Sddl $ServiceSid $BridgeRx
    Assert-BridgeSafePath $Paths.Key
    Assert-BridgeAcl (Get-Acl -LiteralPath $Paths.Key).Sddl $ServiceSid $BridgeRx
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
    foreach ($root in $Paths.Install, $Paths.State) {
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
        if ($Policy.runtime.$name -notmatch '^[A-Fa-f0-9]{64}$' -or (Get-FileHash -LiteralPath $file).Hash -ine $Policy.runtime.$name) {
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

function New-BridgeTaskXml([hashtable]$Paths, [string]$ServiceSid, [switch]$Inert) {
    if ($ServiceSid -notmatch '^S-1-5-21-\d+-\d+-\d+-\d+$') { throw 'Expected local account SID.' }
    $command = [Security.SecurityElement]::Escape($Paths.PowerShell)
    $working = [Security.SecurityElement]::Escape($Paths.Runtime)
    $launcher = Join-Path $Paths.Runtime 'Invoke-BridgePreview.ps1'
    $arguments = '<Arguments>' + [Security.SecurityElement]::Escape("-NoLogo -NoProfile -NonInteractive -File `"$launcher`"") + '</Arguments>'
    if ($Inert) {
        $system = [Environment]::SystemDirectory
        $command = [Security.SecurityElement]::Escape((Join-Path $system 'whoami.exe'))
        $working = [Security.SecurityElement]::Escape($system)
        $arguments = ''
    }
    @"
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Principals><Principal id="Bridge"><UserId>$ServiceSid</UserId><LogonType>Password</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><AllowStartOnDemand>false</AllowStartOnDemand><StartWhenAvailable>false</StartWhenAvailable><Enabled>false</Enabled><ExecutionTimeLimit>PT5M</ExecutionTimeLimit></Settings>
  <Actions Context="Bridge"><Exec><Command>$command</Command>$arguments<WorkingDirectory>$working</WorkingDirectory></Exec></Actions>
</Task>
"@
}

function Assert-BridgeTask([string]$Xml, [hashtable]$Paths, [string]$ServiceSid) {
    [xml]$actual = $Xml
    [xml]$expected = New-BridgeTaskXml $Paths $ServiceSid
    $ns = [Xml.XmlNamespaceManager]::new($actual.NameTable)
    $ns.AddNamespace('t', 'http://schemas.microsoft.com/windows/2004/02/mit/task')
    foreach ($section in 'Principals', 'Actions', 'Settings') {
        foreach ($node in $expected.SelectSingleNode("/t:Task/t:$section", $ns).SelectNodes('.//*[not(*)]')) {
            $address = [Collections.Generic.List[string]]::new()
            for ($item = $node; $item -is [Xml.XmlElement]; $item = $item.ParentNode) { $address.Insert(0, ('t:' + $item.LocalName)) }
            $found = $actual.SelectNodes('/' + ($address -join '/'), $ns)
            if ($found.Count -ne 1 -or $found[0].InnerText -cne $node.InnerText) { throw 'Unexpected task definition.' }
        }
    }
    $actions = $actual.SelectSingleNode('/t:Task/t:Actions', $ns)
    $principal = $actual.SelectSingleNode('/t:Task/t:Principals/t:Principal', $ns)
    if ($actual.SelectNodes('/t:Task/t:Actions/*', $ns).Count -ne 1 -or $actions.GetAttribute('Context') -cne $principal.GetAttribute('id') -or
        $actual.SelectNodes('/t:Task/t:Principals/*', $ns).Count -ne 1 -or
        $actual.SelectNodes('/t:Task/t:Triggers/* | /t:Task/t:Settings/t:RestartOnFailure', $ns).Count) { throw 'Unexpected task definition.' }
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

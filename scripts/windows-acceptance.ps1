# MESHAL v1.3.0: Windows acceptance test (PowerShell 5.1 or later).
# Steps and expected results for a non-technical owner: docs\WINDOWS-ACCEPTANCE.md
# Run it from PowerShell with:
#   powershell -ExecutionPolicy Bypass -File "$HOME\MESHAL\scripts\windows-acceptance.ps1"
# It changes nothing outside a new practice folder (and the Claude/Codex settings of that folder).
# Model calls happen only after you answer "y", and use your own plans (no paid API).

$ErrorActionPreference = 'Continue'
# read the output of node, git and npm as UTF-8 (Windows uses an older code page by default)
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$Lib = Split-Path -Parent $PSScriptRoot
$Meshal = Join-Path $Lib 'bin\meshal.mjs'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$Practice = Join-Path $HOME "meshal-practice-$Stamp"
$Report = Join-Path ([Environment]::GetFolderPath('Desktop')) "meshal-windows-report-$Stamp.txt"
$Results = New-Object System.Collections.Generic.List[object]
$Info = New-Object System.Collections.Generic.List[string]

function Step([string]$Name, [scriptblock]$Check) {
  Write-Host ''
  Write-Host "== $Name" -ForegroundColor Cyan
  $verdict = 'FAIL'; $note = ''
  try {
    $r = & $Check
    if ($r -is [array]) { $r = $r[-1] }
    if ($r -eq $true) { $verdict = 'PASS' }
    elseif ($r -is [string] -and $r.StartsWith('SKIP')) { $verdict = 'SKIP'; $note = $r.Substring(4).Trim(': ') }
    else { $note = "$r" }
  } catch { $note = $_.Exception.Message }
  $Results.Add([pscustomobject]@{ Step = $Name; Result = $verdict; Note = $note })
  $color = @{ PASS = 'Green'; FAIL = 'Red'; SKIP = 'Yellow' }[$verdict]
  if ($note) { Write-Host "$verdict - $note" -ForegroundColor $color } else { Write-Host $verdict -ForegroundColor $color }
}
# plain text of a program's output; PowerShell 5.1 wraps stderr lines in error records, "$_" gives the line itself
function Text($Items) { return (@($Items) | ForEach-Object { "$_" }) -join "`n" }
function Run-Meshal([string[]]$MeshalArgs) {
  $out = Text (& node $Meshal @MeshalArgs 2>&1)
  return @{ Code = $LASTEXITCODE; Out = $out }
}

Write-Host "MESHAL Windows acceptance test - library: $Lib" -ForegroundColor White

Step '1. Tools installed (Node 22+, Git, Claude Code, Codex)' {
  $missing = @()
  foreach ($c in 'node', 'git', 'claude', 'codex') { if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { $missing += $c } }
  if ($missing.Count) { return "missing: $($missing -join ', ') (see docs\WINDOWS-ACCEPTANCE.md, step 1)" }
  $nodeV = (& node -v).Trim()
  $Info.Add("node $nodeV"); $Info.Add((& git --version | Out-String).Trim())
  $Info.Add("claude " + (& claude --version 2>&1 | Out-String).Trim()); $Info.Add("codex " + (& codex --version 2>&1 | Out-String).Trim())
  $major = [int]($nodeV.TrimStart('v').Split('.')[0])
  if ($major -lt 22) { return "Node $nodeV is too old; install Node 22 LTS" }
  return $true
}

if ($Results[0].Result -ne 'PASS') {
  Write-Host ''
  Write-Host 'Stopped: install the missing tools first (docs\WINDOWS-ACCEPTANCE.md, step 1), close PowerShell, open it again, then run this test again.' -ForegroundColor Red
  exit 1
}

Step '2. Codex signed in with ChatGPT (not a paid API key)' {
  $s = Text (& codex login status 2>&1)
  if ($s -match 'API key') { return 'Codex is signed in with an API key (paid). Run: codex logout, then codex login' }
  if ($s -match 'Logged in') { return $true }
  return 'not signed in. Run: codex login'
}

Step '3. Library tests' {
  Push-Location $Lib
  $out = Text (& node --test --test-reporter=tap 'tests/*.test.mjs' 2>&1)
  Pop-Location
  $pass = [regex]::Match($out, '# pass (\d+)').Groups[1].Value
  $fail = [regex]::Match($out, '# fail (\d+)').Groups[1].Value
  $skip = [regex]::Match($out, '# skipped (\d+)').Groups[1].Value
  $Info.Add("library tests: pass $pass, fail $fail, skipped $skip")
  if ($fail -eq '0' -and $pass) { return $true }
  $names = ([regex]::Matches($out, 'not ok \d+ - ([^\r\n]+)') | ForEach-Object { $_.Groups[1].Value }) -join ' | '
  return "pass $pass, fail ${fail}: $names"
}

Step '4. Practice project created' {
  New-Item -ItemType Directory -Path (Join-Path $Practice 'src') -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $Practice 'test') -Force | Out-Null
  Set-Content -Path (Join-Path $Practice 'package.json') -Encoding ASCII -Value '{ "name": "meshal-practice", "private": true, "type": "module", "scripts": { "test": "node --test" } }'
  Set-Content -Path (Join-Path $Practice 'src\greet.js') -Encoding ASCII -Value "export function greet(name) { return ``Hello, `${name}!``; }"
  Set-Content -Path (Join-Path $Practice 'test\greet.test.js') -Encoding ASCII -Value "import test from 'node:test'; import assert from 'node:assert/strict'; import { greet } from '../src/greet.js';`ntest('greet', () => assert.equal(greet('Sara'), 'Hello, Sara!'));"
  Set-Content -Path (Join-Path $Practice '.gitignore') -Encoding ASCII -Value "node_modules`n.project-memory/.local/"
  Push-Location $Practice
  & git init -q 2>&1 | Out-Null
  & git add -A 2>&1 | Out-Null
  & git -c user.name='MESHAL practice' -c user.email='practice@example.invalid' commit -q -m 'practice project' 2>&1 | Out-Null
  $t = Text (& npm test 2>&1)
  Pop-Location
  if ($t -notmatch '\bfail 0\b' -or $t -notmatch '\bpass [1-9]') { return "the practice project's own test did not pass: $((($t.Trim() -split "`n") | Select-Object -Last 3) -join ' / ')" }
  $Info.Add("practice project: $Practice")
  return $true
}

Step '5. meshal enable for Claude Code and Codex (published v1.2.0)' {
  Push-Location $Practice
  $r = Run-Meshal @('enable', '--target', 'both', '--profile', 'minimal', '--version', 'v1.2.0')
  $st = Run-Meshal @('status')
  Pop-Location
  if ($r.Code -ne 0) { return "enable failed: $(($r.Out -split "`n" | Select-Object -Last 3) -join ' / ')" }
  if ($r.Out -notmatch 'enabled \d+ MESHAL plugins') { return 'Claude Code part did not report success' }
  if ($r.Out -match 'trust') { $Info.Add('Codex asked to trust the practice folder: done in VS Code (docs step 4)') }
  if ($st.Out -notmatch 'MESHAL') { return 'meshal status shows nothing' }
  return $true
}

Step '6. Team readiness (meshal team doctor)' {
  Push-Location $Practice
  $r = Run-Meshal @('team', 'doctor')
  Pop-Location
  $Info.Add(($r.Out -split "`n" | Where-Object { $_ -match 'claude:|codex:|test command' } | ForEach-Object { $_.Trim() }) -join ' ; ')
  # how MESHAL will start each tool (program path only; helps if step 7 fails)
  $sb = 'file:///' + ((Join-Path $Lib 'plugins\meshal-team\lib\spawnbin.mjs') -replace '\\', '/')
  $how = Text (& node --input-type=module -e "const {resolveBin}=await import(process.argv[1]);for(const b of ['claude','codex']){const r=resolveBin(b);console.log(b+' starts as: '+[r.cmd,...r.pre].join(' ')+(r.shell?' (through cmd.exe)':''))}" $sb 2>&1)
  $Info.Add(($how.Trim() -split "`n") -join ' ; ')
  if ($r.Out -notmatch 'claude: installed') { return 'Claude Code was not found by the team' }
  if ($r.Out -notmatch 'codex: installed') { return 'Codex was not found by the team' }
  return $true
}

Write-Host ''
$ans = Read-Host 'Step 7 asks each model for one word (a very small use of your plans). Run it? [y/N]'
Step '7. Both models start from MESHAL on Windows (one word each)' {
  if ($ans -notmatch '^[yY]') { return 'SKIP: not run (answered no)' }
  $js = "const A=await import(process.argv[1]);const {DEFAULTS}=await import(process.argv[2]);for(const a of ['claude','codex']){const r=await A.run(a,{cwd:process.argv[3],access:'read',task:'win-check',prompt:'Reply with exactly the word: pong',timeoutMinutes:4},DEFAULTS.agents[a]);console.log(a+'='+(r.ok&&/pong/i.test(r.text)?'ok':'FAIL '+String(r.error||r.text).slice(0,160)))}"
  $agents = 'file:///' + ((Join-Path $Lib 'plugins\meshal-team\lib\agents.mjs') -replace '\\', '/')
  $config = 'file:///' + ((Join-Path $Lib 'plugins\meshal-team\lib\config.mjs') -replace '\\', '/')
  $out = Text (& node --input-type=module -e $js $agents $config $Practice 2>&1)
  $Info.Add(($out.Trim() -split "`r?`n") -join ' ; ')
  if ($out -match 'claude=ok' -and $out -match 'codex=ok') { return $true }
  if ($out -match 'model is not supported') { $Info.Add('Codex: its default model is not available on this ChatGPT account. Open codex, type /model and pick one it offers, then run this test again.') }
  return $out.Trim()
}

Write-Host ''
$ans2 = Read-Host 'Step 8 runs a real small team task (about 3-10 minutes of your plans). Run it? [y/N]'
Step '8. Real team run: plan, build, test, merge to a local branch' {
  if ($ans2 -notmatch '^[yY]') { return 'SKIP: not run (answered no)' }
  Push-Location $Practice
  # no double quotes in the goal: PowerShell 5.1 mangles them when passing arguments to programs
  $goal = 'Add a function farewell(name) to src/greet.js that returns Goodbye, then a comma, a space, the name and an exclamation mark (for example Goodbye, Sara!). Add a test for it in test/greet.test.js and keep greet unchanged.'
  $r = Run-Meshal @('start', $goal, '--mode', 'balanced')
  $p = Run-Meshal @('progress')
  $branch = (Text (& git branch --list 'meshal/integration-*')).Trim()
  Pop-Location
  $Info.Add(($p.Out -split "`n" | Where-Object { $_ -match '^(Engineering|Tested|Reviewed|Decisions|Readiness):' } | ForEach-Object { $_.Trim() }) -join ' ; ')
  $m = [regex]::Match($p.Out, 'Engineering:\s+(\d+)/(\d+)')
  if (-not $m.Success -or $m.Groups[1].Value -ne $m.Groups[2].Value -or $m.Groups[2].Value -eq '0') { return "not all tasks finished. $(($r.Out -split "`n" | Select-Object -Last 4) -join ' / ')" }
  if (-not $branch) { return 'no integration branch was created' }
  return $true
}

# Report: results and versions only (no keys, tokens, e-mails or file contents)
$lines = @("MESHAL v1.3.0-dev - Windows acceptance report - $(Get-Date -Format 'yyyy-MM-dd HH:mm')", "Windows: $([Environment]::OSVersion.VersionString)  PowerShell: $($PSVersionTable.PSVersion)", '')
foreach ($r in $Results) { $lines += ('{0,-5} {1}{2}' -f $r.Result, $r.Step, $(if ($r.Note) { "  ->  $($r.Note)" } else { '' })) }
$lines += ''; $lines += 'Details:'; foreach ($i in $Info) { $lines += "  $i" }
Set-Content -Path $Report -Value $lines -Encoding UTF8

$failed = @($Results | Where-Object { $_.Result -eq 'FAIL' }).Count
Write-Host ''
if ($failed -eq 0) { Write-Host 'ALL CHECKS PASSED (or skipped by your choice).' -ForegroundColor Green } else { Write-Host "$failed CHECK(S) FAILED." -ForegroundColor Red }
Write-Host "Report saved on your Desktop: $Report" -ForegroundColor White
Write-Host 'Next: the VS Code steps in docs\WINDOWS-ACCEPTANCE.md (step 4). Open the practice project with:' -ForegroundColor White
Write-Host "  code `"$Practice`"" -ForegroundColor Yellow

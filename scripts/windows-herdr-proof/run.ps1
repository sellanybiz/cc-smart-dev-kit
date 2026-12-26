# Runs proof.ts on GitHub's Windows machine as a new plain user: the machine's own user is an
# administrator, and Herdr drops saved commands for one. Only for a machine that is thrown away:
# it makes a local user and installs Herdr's core for it.
param([switch]$AsProofUser)
$ErrorActionPreference = 'Stop'
$share = 'C:\herdr-proof'
$log = "$share\proof.log"
$repo = "$share\repo"

if ($AsProofUser) {
  try {
    $core = Join-Path $env:LOCALAPPDATA 'Programs\herdr-core'
    $env:Path = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0;$env:ProgramFiles\Git\cmd"
    # The Herdr version the kit's resume needs, from its one home, so a new release changes nothing here.
    $pinned = "require('$($repo.Replace('\', '/'))/src/herdr/resume.ts').RESUME_HC_VERSION"
    $env:HC_VERSION = & "$share\bun.exe" --print $pinned
    if (-not $env:HC_VERSION) { throw 'The Herdr version to install could not be read.' }
    Invoke-RestMethod https://releases.herdr.dev/core/install.ps1 | Invoke-Expression
    $bin = Join-Path $env:USERPROFILE 'stand-in'
    [Environment]::SetEnvironmentVariable('Path', "$bin;$core", 'User')
    # A native program's stderr line is no error here: the exit code says how it went.
    $ErrorActionPreference = 'Continue'
    & "$share\bun.exe" "$share\repo\scripts\windows-herdr-proof\proof.ts" "$share\repo\plugin" $bin 2>&1 |
      ForEach-Object { "$_" } | Out-File -Append -Encoding utf8 $log
    exit $LASTEXITCODE
  } catch {
    "$_" | Out-File -Append -Encoding utf8 $log
    exit 1
  }
}

if (-not $env:GITHUB_ACTIONS) { throw 'This script makes a local user: it runs on GitHub''s machine only.' }
New-Item -ItemType Directory -Force "$repo\scripts" | Out-Null
Copy-Item (Get-Command bun).Source "$share\bun.exe"
Copy-Item -Recurse plugin, src, package.json, tsconfig.json $repo
Copy-Item -Recurse scripts\windows-herdr-proof "$repo\scripts"

$name = 'herdrproof'
$password = ConvertTo-SecureString ('Aa1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
New-LocalUser -Name $name -Password $password -PasswordNeverExpires | Out-Null
Add-LocalGroupMember -Group Users -Member $name -ErrorAction SilentlyContinue
icacls $share /grant "${name}:(OI)(CI)M" | Out-Null

$start = @{
  FilePath = 'powershell.exe'
  ArgumentList = '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$repo\scripts\windows-herdr-proof\run.ps1", '-AsProofUser'
  Credential = New-Object pscredential($name, $password)
  WorkingDirectory = $share
}
$proof = Start-Process @start -LoadUserProfile -UseNewEnvironment -PassThru
$null = $proof.Handle # Windows PowerShell gives no exit code without it.
$inTime = $proof.WaitForExit(420000)
if (Test-Path $log) { Get-Content $log }
if (-not $inTime) {
  Stop-Process -Id $proof.Id -Force
  throw 'The proof did not end in 7 minutes.'
}
exit $proof.ExitCode

# Publishes a Lodestar GitHub Release with the EXEs from release/ (portable + installer), made by npm run dist.
# Usage: .\scripts\publish-release.ps1 -Tag v<version in package.json> -NotesFile path\notes.md
# Uses the GitHub credential already stored by Git Credential Manager (does not print the token).
# The published names (Lodestar-<version>-portatil.exe / -instalador.exe) are the only ones the app updater accepts
# (main/src/app/updater.cjs); npm run test:updater-lodestar checks that this script, package.json and the updater agree.
param(
  [Parameter(Mandatory = $true)][string]$Tag,
  [Parameter(Mandatory = $true)][string]$NotesFile,
  # Same repository as PROJECT_REPO in main/src/app/user-agent.cjs, the one the updater checks.
  [string]$Repo = 'gucarvalho19/lodestar'
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version

# Privacy check of the package before publishing.
# The terms live in scripts\.privacy-patterns.txt (one per line), which git ignores: they never reach the repository.
$patternsFile = Join-Path $PSScriptRoot '.privacy-patterns.txt'
if (-not (Test-Path $patternsFile)) { throw 'Crie scripts\.privacy-patterns.txt com os termos a procurar (um por linha).' }
$patterns = @(Get-Content $patternsFile -Encoding UTF8 | Where-Object { $_.Trim() }) + @('C:\Users', 'C:/Users')
$asar = [IO.File]::ReadAllBytes('release\win-unpacked\resources\app.asar')
$txt = [Text.Encoding]::UTF8.GetString($asar)
foreach ($p in $patterns) {
  if ($txt.IndexOf($p.Trim(), [StringComparison]::OrdinalIgnoreCase) -ge 0) { throw 'Dado pessoal encontrado no pacote (ver .privacy-patterns.txt).' }
}

# git credential requires LF; the PowerShell pipe sends CRLF, so it goes through a file.
$inFile = Join-Path $env:TEMP ('lodestar-cred-' + [guid]::NewGuid() + '.txt')
[IO.File]::WriteAllText($inFile, "protocol=https`nhost=github.com`n`n")
try { $cred = cmd /c "git credential fill < `"$inFile`"" } finally { Remove-Item $inFile -Force }
$token = ($cred | Where-Object { $_ -like 'password=*' }) -replace '^password=', ''
if (-not $token) { throw 'Sem credencial do GitHub. Faca um git push antes para logar.' }
# Same format as APP_USER_AGENT in main/src/app/user-agent.cjs.
$h = @{ Authorization = "Bearer $token"; 'User-Agent' = "Lodestar/$version (+https://github.com/gucarvalho19/lodestar)"; Accept = 'application/vnd.github+json' }

# Everything is checked before touching GitHub: the app updater must never see a release without its files.
# The tag is v<version>: the updater takes the version from the tag and only accepts the EXEs with that version.
if ($Tag -ne "v$version") { throw "A tag $Tag nao bate com a versao do package.json (v$version)." }
$files = @(
  @{ Path = "release\Lodestar-$version-portatil.exe"; Name = "Lodestar-$version-portatil.exe" },
  @{ Path = "release\Lodestar-$version-instalador.exe"; Name = "Lodestar-$version-instalador.exe" }
)
foreach ($f in $files) {
  if (-not (Test-Path -LiteralPath $f.Path)) { throw "Arquivo nao encontrado: $($f.Path)" }
}
$notes = [IO.File]::ReadAllText((Resolve-Path $NotesFile))
$body = @{ tag_name = $Tag; target_commitish = 'main'; name = "Lodestar $Tag"; body = $notes; draft = $true; prerelease = $false } | ConvertTo-Json
$rel = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$Repo/releases" -Headers $h -Body ([Text.Encoding]::UTF8.GetBytes($body)) -ContentType 'application/json; charset=utf-8'

# The release stays a draft until both files are up; if an upload fails, delete the draft on GitHub and run again.
foreach ($f in $files) {
  $uri = ($rel.upload_url -replace '\{.*\}', '') + '?name=' + [Uri]::EscapeDataString($f.Name)
  # Uploads a copy: the portable EXE may be open (being tested) and locked for reading.
  $tmp = Join-Path $env:TEMP ('lodestar-up-' + $f.Name)
  Copy-Item -LiteralPath $f.Path -Destination $tmp -Force
  try { $null = Invoke-RestMethod -Method Post -Uri $uri -Headers $h -InFile $tmp -ContentType 'application/octet-stream' -TimeoutSec 1800 } finally { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
  "enviado: $($f.Name)"
}
$publish = @{ draft = $false } | ConvertTo-Json
$rel = Invoke-RestMethod -Method Patch -Uri "https://api.github.com/repos/$Repo/releases/$($rel.id)" -Headers $h -Body $publish -ContentType 'application/json'
"release: $($rel.html_url)"

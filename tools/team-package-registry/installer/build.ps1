$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$output = Join-Path $repo '.tmp_team_downloads'
$null = New-Item -ItemType Directory -Path $output -Force
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$exe = Join-Path $output 'ComfyTVSetup.exe'
$references = 'System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll,System.IO.Compression.dll,System.IO.Compression.FileSystem.dll'
& $compiler /nologo /target:winexe /optimize+ /codepage:65001 "/out:$exe" "/reference:$references" `
    (Join-Path $PSScriptRoot 'ComfyTVSetup.cs') (Join-Path $PSScriptRoot 'RegistryInstall.cs')
if ($LASTEXITCODE -ne 0) { throw "Compilation failed ($LASTEXITCODE)." }

$template = Join-Path $PSScriptRoot '..\public\index.html'
$page = [IO.File]::ReadAllText($template, [Text.Encoding]::UTF8)
$placeholder = 'data-installer-download hidden'
if ($page.IndexOf($placeholder) -lt 0 -or $page.IndexOf($placeholder) -ne $page.LastIndexOf($placeholder)) {
    throw 'Expected exactly one installer link in the registry homepage.'
}

# The registry serves index.html on each request. Embedding the small executable
# lets the downloads page serve it without adding a server route.
$payload = [Convert]::ToBase64String([IO.File]::ReadAllBytes($exe))
$homepage = Join-Path $output 'index.html'
[IO.File]::WriteAllText($homepage, $page.Replace($placeholder, 'href="data:application/octet-stream;base64,' + $payload + '"'), [Text.UTF8Encoding]::new($false))
Write-Output $exe
Write-Output $homepage

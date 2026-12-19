param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$version = (Get-Content "$root/src-tauri/tauri.conf.json" -Raw | ConvertFrom-Json).version
$release = "https://github.com/realkalashnikov/heard/releases/download/v$version"
$targets = [ordered]@{
    'windows-x86_64' = 'x64-setup.exe'
    'linux-x86_64-appimage' = 'amd64.AppImage'
    'linux-x86_64-deb' = 'amd64.deb'
}
$platforms = [ordered]@{}
$keyDir = Join-Path $env:USERPROFILE '.tauri/heard'
$key = Join-Path $keyDir 'release.key'
$pubkey = (Get-Content "$key.pub" -Raw).Trim()
if ($pubkey -cne (Get-Content "$root/src-tauri/tauri.conf.json" -Raw | ConvertFrom-Json).plugins.updater.pubkey) {
    throw 'Signing key does not match the public key pinned in Heard.'
}
$password = Get-Content "$keyDir/password.dpapi" -Raw | ForEach-Object { ConvertTo-SecureString $_.Trim() }
$previous = $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
try {
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [System.Net.NetworkCredential]::new('', $password).Password
    foreach ($target in $targets.Keys) {
        $name = "Heard_${version}_$($targets[$target])"
        $file = (Resolve-Path -LiteralPath (Join-Path $Directory $name)).Path
        & "$root/node_modules/.bin/tauri.exe" signer sign -f $key --app-version $version $file | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Failed to sign $name" }
        $signature = (Get-Content "$file.sig" -Raw).Trim()
        $comment = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($signature))
        if (!$comment.Contains("`tversion:$version")) { throw "Missing signed version: $name" }
        $platforms[$target] = @{ url = "$release/$name"; signature = $signature }
    }
    $manifest = @{ version = $version; platforms = $platforms } | ConvertTo-Json -Depth 5
    [IO.File]::WriteAllText((Join-Path (Resolve-Path $Directory).Path 'latest.json'), $manifest, [Text.UTF8Encoding]::new($false))
} finally {
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $previous
}

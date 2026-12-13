[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Check','Sign','Verify')][string] $Mode,
    [string] $Path
)
$ErrorActionPreference = 'Stop'
$thumb = $env:WINDOWS_CERT_THUMBPRINT
if ($thumb -notmatch '\A[0-9a-f]{40}\z') {
    throw 'Set WINDOWS_CERT_THUMBPRINT to the exact 40-character signing certificate thumbprint.'
}
if ($env:WINDOWS_SIGNTOOL) {
    $tool = (Get-Item -LiteralPath $env:WINDOWS_SIGNTOOL).FullName
} else {
    $tool = (Get-Command signtool.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $tool) {
        $bin = Join-Path "${env:ProgramFiles(x86)}" 'Windows Kits\10\bin'
        $tool = (Get-ChildItem -Path "$bin\10.*\x64\signtool.exe" |
            Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1).FullName
    }
}
if (-not $tool) { throw 'Install the Windows SDK or set WINDOWS_SIGNTOOL.' }

if ($Mode -ne 'Verify') {
    $tsa = $env:WINDOWS_TIMESTAMP_URL
    if ($tsa -notmatch '\Ahttps?://[^\s]+\z' -or -not ([uri]$tsa).Host -or ([uri]$tsa).UserInfo) {
        throw 'Set WINDOWS_TIMESTAMP_URL to the RFC 3161 timestamp service URL.'
    }
    $cert = Get-ChildItem -Path Cert:\CurrentUser\My -CodeSigningCert |
        Where-Object { $_.Thumbprint -eq $thumb }
    $now = Get-Date
    if (-not $cert.HasPrivateKey -or $cert.NotBefore -gt $now -or $cert.NotAfter -le $now) {
        throw 'A valid code signing certificate and private key are required in CurrentUser\My.'
    }
    if ($Mode -eq 'Check') { return }
}

$file = (Get-Item -LiteralPath $Path).FullName
if ($Mode -eq 'Sign') {
    # /sha1 selects a certificate. File and RFC 3161 digests both use SHA-256.
    & $tool sign /s My /sha1 $thumb /fd SHA256 /tr $tsa /td SHA256 /d decapm $file
    if ($LASTEXITCODE -ne 0) { throw 'SignTool signing or timestamping failed.' }
}
& $tool verify /pa /all /tw /v $file
if ($LASTEXITCODE -ne 0) { throw 'Authenticode verification failed.' }
$signature = Get-AuthenticodeSignature -LiteralPath $file
if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or
    $signature.SignerCertificate.Thumbprint -ne $thumb -or -not $signature.TimeStamperCertificate) {
    throw 'Expected a valid embedded signature from the configured publisher and a trusted timestamp.'
}
Write-Output "Verified publisher $($signature.SignerCertificate.Subject) for $file"

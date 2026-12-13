# Local test doubles for the Windows certificate store, SDK and trust response.
# No real certificate is selected and no executable is signed.
$ErrorActionPreference = 'Stop'
$publisher = Join-Path $PSScriptRoot 'publisher.ps1'
$dir = Join-Path ([IO.Path]::GetTempPath()) ("afterbell-test-" + [guid]::NewGuid())
$null = New-Item -ItemType Directory -Path $dir
$env:WINDOWS_CERT_THUMBPRINT = 'A' * 40
$env:WINDOWS_TIMESTAMP_URL = 'https://timestamp.example.test/rfc3161'
$env:WINDOWS_SIGNTOOL = Join-Path $dir 'mock tool.ps1'
$sample = Join-Path $dir 'Sample app.exe'
$log = Join-Path $dir 'calls.txt'
$certFixture = [pscustomobject]@{
    HasPrivateKey = $true
    Thumbprint = $env:WINDOWS_CERT_THUMBPRINT
    NotBefore = (Get-Date).AddDays(-1)
    NotAfter = (Get-Date).AddDays(1)
}
$signatureFixture = [pscustomobject]@{
    Status = 'Valid'
    SignatureType = 'Authenticode'
    SignerCertificate = [pscustomobject]@{ Thumbprint = $env:WINDOWS_CERT_THUMBPRINT; Subject = 'Test' }
    TimeStamperCertificate = $true
}
function Get-ChildItem {
    param([string] $Path, [switch] $CodeSigningCert)
    if ($Path -ne 'Cert:\CurrentUser\My' -or -not $CodeSigningCert) { throw 'Wrong store' }
    return $certFixture
}
function Get-AuthenticodeSignature {
    param([string] $LiteralPath)
    if ($LiteralPath -ne $sample) { throw 'Wrong file' }
    return $signatureFixture
}
function Assert-Refused {
    param([string] $Mode, [string] $Expected)
    try { & $publisher -Mode $Mode -Path $sample | Out-Null }
    catch {
        if ($_.Exception.Message -notlike "*$Expected*") { throw }
        return
    }
    throw "Unexpectedly accepted $Expected"
}
try {
    Set-Content -LiteralPath $sample -Value 'test fixture'
    Set-Content -LiteralPath $env:WINDOWS_SIGNTOOL -Value @'
Add-Content -LiteralPath $log -Value ($args -join ' ')
if ($args[0] -eq $warning) { exit 2 }
exit 0
'@
    $warning = ''
    & $publisher -Mode Check
    & $publisher -Mode Sign -Path $sample
    $calls = Get-Content -LiteralPath $log
    $sign = "sign /s My /sha1 $env:WINDOWS_CERT_THUMBPRINT /fd SHA256 /tr $env:WINDOWS_TIMESTAMP_URL /td SHA256 /d decapm $sample"
    if ($calls.Count -ne 2 -or $calls[0] -cne $sign -or $calls[1] -cne "verify /pa /all /tw /v $sample") {
        throw 'Unexpected SDK options or wrong file'
    }
    $certFixture.HasPrivateKey = $false
    Assert-Refused Check 'private key'
    $certFixture.HasPrivateKey = $true
    $certFixture.NotAfter = (Get-Date).AddDays(-1)
    Assert-Refused Check 'private key'
    $certFixture.NotAfter = (Get-Date).AddDays(1)
    $warning = 'sign'
    Assert-Refused Sign 'timestamping failed'
    $warning = 'verify'
    Assert-Refused Verify 'verification failed'
    $warning = ''
    $signatureFixture.Status = 'NotTrusted'
    Assert-Refused Verify 'valid embedded'
    $signatureFixture.Status = 'Valid'
    $signatureFixture.SignatureType = 'Catalog'
    Assert-Refused Verify 'valid embedded'
    $signatureFixture.SignatureType = 'Authenticode'
    $signatureFixture.SignerCertificate.Thumbprint = 'B' * 40
    Assert-Refused Verify 'valid embedded'
    $signatureFixture.SignerCertificate.Thumbprint = $env:WINDOWS_CERT_THUMBPRINT
    $signatureFixture.TimeStamperCertificate = $null
    Assert-Refused Verify 'valid embedded'
    Write-Output 'PowerShell publisher policy passed.'
} finally {
    Remove-Item -LiteralPath $dir -Recurse -Force
}

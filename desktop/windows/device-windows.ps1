[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Install','Upgrade','Remove')][string] $Action,
    [Parameter(Mandatory)][string] $Version,
    [string] $Setup,
    [string] $Previous
)
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'Programs\decapm'
$app = Join-Path $dir 'decapm.exe'
$remove = Join-Path $dir 'Uninstall.exe'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\decapm'
$desktopLink = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'decapm.lnk'
$programLink = Join-Path ([Environment]::GetFolderPath('Programs')) 'decapm.lnk'

function Assert-CleanAccount {
    foreach ($entry in $dir,$key,$programLink,$desktopLink) {
        if (Test-Path -LiteralPath $entry) { throw "Existing decapm installation or shortcut. Use a clean test account." }
    }
}
function Assert-Installation([string] $Expected) {
    $record = Get-ItemProperty -LiteralPath $key
    if ($record.DisplayName -ne 'decapm' -or $record.DisplayVersion -ne $Expected -or
        $record.InstallLocation -ne $dir -or $record.UninstallString -ne ('"' + $remove + '"')) {
        throw 'Unexpected decapm registration or version.'
    }
    foreach ($file in $dir,$app,$remove) {
        $item = Get-Item -LiteralPath $file
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected redirected installation.' }
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($link in $programLink,$desktopLink) {
        if (-not (Test-Path -LiteralPath $link) -or $shell.CreateShortcut($link).TargetPath -ne $app) {
            throw 'Missing shortcut or unexpected target.'
        }
    }
}
function Invoke-Setup([string] $File) {
    $process = Start-Process -FilePath $File -ArgumentList '/S' -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "NSIS exited with code $($process.ExitCode)." }
}

if ($Action -eq 'Remove') {
    Assert-Installation $Version
    Invoke-Setup $remove
    Assert-CleanAccount
} else {
    if ($Action -eq 'Install') {
        Assert-CleanAccount
    } else {
        if ([version]$Previous -ge [version]$Version) { throw 'Expected an older version.' }
        Assert-Installation $Previous
    }
    Invoke-Setup $Setup
    Assert-Installation $Version
}

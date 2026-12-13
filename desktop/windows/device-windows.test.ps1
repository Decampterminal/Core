# Test the registration and shortcut checks with an in-memory Windows installation.
$ErrorActionPreference = 'Stop'
$check = Join-Path $PSScriptRoot 'device-windows.ps1'
$env:LOCALAPPDATA = 'C:\Fixture'
$fixture = [pscustomobject]@{ Version = ''; Link = ''; ExitCode = 0; Invocations = 0 }
function Join-Path {
    param($Path,$ChildPath)
    return "$Path\$ChildPath"
}
function Test-Path {
    param($LiteralPath)
    return ($fixture.Version -ne '')
}
function Get-Item {
    param($LiteralPath)
    [pscustomobject]@{ Attributes = 0 }
}
function Get-ItemProperty {
    param($LiteralPath)
    if ($LiteralPath -notlike 'HKCU:\*\Uninstall\decapm') { throw 'Wrong registry location' }
    [pscustomobject]@{
        DisplayName = 'decapm'
        DisplayVersion = $fixture.Version
        InstallLocation = 'C:\Fixture\Programs\decapm'
        UninstallString = '"C:\Fixture\Programs\decapm\Uninstall.exe"'
    }
}
function New-Object {
    param([string] $Class, [switch] $ComObject)
    if ($Class -ne 'WScript.Shell') { throw 'Unexpected COM class' }
    $shell = [pscustomobject]@{ Target = $fixture.Link }
    Add-Member -InputObject $shell -MemberType ScriptMethod -Name CreateShortcut -Value {
        param($Path)
        [pscustomobject]@{ TargetPath = $this.Target }
    }
    return $shell
}
function Start-Process {
    param($FilePath,$ArgumentList,[switch] $Wait,[switch] $PassThru)
    if (-not ($Wait -and $PassThru) -or $ArgumentList -ne '/S') { throw 'Invalid installer arguments' }
    $fixture.Invocations++
    if (-not $fixture.ExitCode) {
        if ($FilePath -eq 'C:\Fixture\Programs\decapm\Uninstall.exe') { $fixture.Version = '' }
        elseif ($FilePath -in '0.6.0','0.6.1') {
            $fixture.Version = $FilePath
            $fixture.Link = 'C:\Fixture\Programs\decapm\decapm.exe'
        } else { throw 'Unexpected setup' }
    }
    [pscustomobject]@{ ExitCode = $fixture.ExitCode }
}
function Assert-Blocked {
    param($Action,$Message)
    try { & $Action }
    catch { if ($_.Exception.Message -notlike "*$Message*") { throw }; return }
    throw "Unexpectedly accepted $Message"
}
& $check -Action Install -Setup 0.6.0 -Version 0.6.0
Assert-Blocked { & $check -Action Install -Setup 0.6.1 -Version 0.6.1 } 'clean test account'
Assert-Blocked { & $check -Action Upgrade -Setup 0.6.0 -Previous 0.6.0 -Version 0.6.0 } 'older version'
& $check -Action Upgrade -Setup 0.6.1 -Previous 0.6.0 -Version 0.6.1
$fixture.Link = 'unexpected'
Assert-Blocked { & $check -Action Remove -Version 0.6.1 } 'unexpected target'
$fixture.Link = 'C:\Fixture\Programs\decapm\decapm.exe'
& $check -Action Remove -Version 0.6.1
if ($fixture.Invocations -ne 3) { throw 'Unexpected installer invocation' }
$fixture.ExitCode = 2
Assert-Blocked { & $check -Action Install -Setup 0.6.1 -Version 0.6.1 } 'NSIS exited'
Write-Output 'Windows installation policy passed.'

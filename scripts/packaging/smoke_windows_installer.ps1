param(
    [Parameter(Mandatory = $true)]
    [string]$SetupPath,
    [Parameter(Mandatory = $true)]
    [string]$InstallRoot,
    [Parameter(Mandatory = $true)]
    [string]$Version
)

$ErrorActionPreference = "Stop"

$setup = (Resolve-Path -LiteralPath $SetupPath).Path
$installParent = Split-Path -Parent $InstallRoot
if (-not (Test-Path -LiteralPath $installParent)) {
    New-Item -ItemType Directory -Path $installParent | Out-Null
}
$installRootPath = [System.IO.Path]::GetFullPath($InstallRoot)
if (Test-Path -LiteralPath $installRootPath) {
    throw "Refusing to reuse an existing installer smoke-test directory."
}
# The names below follow horticalc.iss: a beta is installed beside the stable release.
$isBeta = $Version -match "b"
$appTitle = if ($isBeta) { "Horticalc Beta" } else { "Horticalc" }
$appGuid = if ($isBeta) { "8C0E6B52-6F1D-4C39-9A57-3E2B7D94A1F6" } else { "50DF7813-DAE5-4976-8B13-6D677CF44660" }
$uninstallRegistryKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{$appGuid}_is1"
if (Test-Path -LiteralPath $uninstallRegistryKey) {
    throw "Refusing to run the installer smoke test while Horticalc is already registered for this user."
}
$startMenuShortcut = Join-Path ([Environment]::GetFolderPath("Programs")) "$appTitle/$appTitle.lnk"
$desktopShortcut = Join-Path ([Environment]::GetFolderPath("Desktop")) "$appTitle.lnk"

function Invoke-ExecutableAndWait {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FilePath,
        [Parameter(Mandatory = $true)]
        [string[]]$ArgumentList,
        [Parameter(Mandatory = $true)]
        [string]$Description
    )

    $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
    $startInfo.FileName = $FilePath
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    foreach ($argument in $ArgumentList) {
        $startInfo.ArgumentList.Add($argument)
    }

    $process = [System.Diagnostics.Process]::new()
    $process.StartInfo = $startInfo
    if (-not $process.Start()) {
        throw "$Description did not start."
    }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        throw "$Description failed with exit code $($process.ExitCode)."
    }
}

function Invoke-Setup {
    param(
        [string]$RequestedInstallRoot = "",
        [string]$MergeTasks = ""
    )
    $arguments = @(
        "/VERYSILENT"
        "/SUPPRESSMSGBOXES"
        "/NORESTART"
    )
    if (-not [string]::IsNullOrWhiteSpace($RequestedInstallRoot)) {
        $arguments += "/DIR=$RequestedInstallRoot"
    }
    if (-not [string]::IsNullOrWhiteSpace($MergeTasks)) {
        $arguments += "/MERGETASKS=$MergeTasks"
    }
    Invoke-ExecutableAndWait -FilePath $setup -Description "Installer" -ArgumentList $arguments
}

function Test-InstalledApplication {
    param([string]$Root = $installRootPath)
    $binary = Join-Path $Root "Horticalc.exe"
    if (-not (Test-Path -LiteralPath $binary)) {
        throw "Installed executable not found: $binary"
    }

    $previousNoGui = $env:HORTICALC_NO_GUI
    $env:HORTICALC_NO_GUI = "1"
    $process = Start-Process -FilePath $binary -WorkingDirectory $Root -PassThru -WindowStyle Hidden
    try {
        $lockfile = Join-Path $Root "user/horticalc.lock.json"
        $deadline = [DateTime]::UtcNow.AddSeconds(30)
        while (-not (Test-Path -LiteralPath $lockfile) -and [DateTime]::UtcNow -lt $deadline) {
            Start-Sleep -Milliseconds 500
        }
        if (-not (Test-Path -LiteralPath $lockfile)) {
            throw "Installed application did not create its lockfile."
        }

        $lock = Get-Content -LiteralPath $lockfile -Raw | ConvertFrom-Json
        if ($lock.port -lt 8000 -or $lock.port -gt 8100) {
            throw "Installed application lockfile has an invalid port."
        }

        $healthUrl = "http://127.0.0.1:$($lock.port)/health"
        $healthy = $false
        $deadline = [DateTime]::UtcNow.AddSeconds(30)
        while (-not $healthy -and [DateTime]::UtcNow -lt $deadline) {
            try {
                $response = Invoke-WebRequest -Uri $healthUrl -TimeoutSec 2 -UseBasicParsing
                $healthy = $response.StatusCode -ge 200 -and $response.StatusCode -lt 300
            }
            catch {
                Start-Sleep -Milliseconds 500
            }
        }
        if (-not $healthy) {
            throw "Installed application health check failed: $healthUrl"
        }
    }
    finally {
        if (-not $process.HasExited) {
            Stop-Process -Id $process.Id -Force
            $process.WaitForExit()
        }
        if ($null -eq $previousNoGui) {
            Remove-Item Env:HORTICALC_NO_GUI -ErrorAction SilentlyContinue
        }
        else {
            $env:HORTICALC_NO_GUI = $previousNoGui
        }
    }
}

Set-Content -LiteralPath $setup -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3"
Invoke-Setup -RequestedInstallRoot $installRootPath
if (-not (Test-Path -LiteralPath $startMenuShortcut)) {
    throw "Installer did not create the default Start Menu shortcut."
}
if (Test-Path -LiteralPath $desktopShortcut) {
    throw "Installer created the optional desktop shortcut by default."
}

$runtimeDll = Join-Path $installRootPath "_internal/pythonnet/runtime/Python.Runtime.dll"
if (-not (Test-Path -LiteralPath $runtimeDll)) {
    throw "Installed pythonnet runtime not found: $runtimeDll"
}
$runtimeMotw = Get-Item -LiteralPath $runtimeDll -Stream Zone.Identifier -ErrorAction SilentlyContinue
if ($null -ne $runtimeMotw) {
    throw "Installed pythonnet runtime inherited Mark of the Web."
}

Test-InstalledApplication

$sentinel = Join-Path $installRootPath "user/installer-smoke-sentinel.txt"
Set-Content -LiteralPath $sentinel -Value "preserve"

$webviewDefault = Join-Path $installRootPath "user/webview/EBWebView/Default"
$webviewCacheSentinels = @(
    (Join-Path $webviewDefault "Cache/stale-http-cache.bin"),
    (Join-Path $webviewDefault "Code Cache/stale-code-cache.bin")
)
foreach ($cacheSentinel in $webviewCacheSentinels) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $cacheSentinel) -Force | Out-Null
    Set-Content -LiteralPath $cacheSentinel -Value "remove"
}
$webviewStateSentinel = Join-Path $webviewDefault "Local Storage/installer-smoke-state.txt"
New-Item -ItemType Directory -Path (Split-Path -Parent $webviewStateSentinel) -Force | Out-Null
Set-Content -LiteralPath $webviewStateSentinel -Value "preserve"
$repairTarget = Join-Path $installRootPath "frontend/next/index.html"
Remove-Item -LiteralPath $repairTarget

Invoke-Setup -MergeTasks "!startmenuicon,desktopicon"
$registeredPath = (Get-ItemProperty -LiteralPath $uninstallRegistryKey -Name InstallLocation).InstallLocation
$normalizedRegisteredPath = [System.IO.Path]::GetFullPath($registeredPath).TrimEnd([char[]]"\/")
$normalizedInstallRoot = $installRootPath.TrimEnd([char[]]"\/")
if ($normalizedRegisteredPath -ne $normalizedInstallRoot) {
    throw "Installer changed the registered install path during update."
}
if (-not (Test-Path -LiteralPath $repairTarget)) {
    throw "Installer repair did not restore a missing application file."
}
if (Test-Path -LiteralPath $startMenuShortcut) {
    throw "Installer did not remove the deselected Start Menu shortcut."
}
if (-not (Test-Path -LiteralPath $desktopShortcut)) {
    throw "Installer did not create the selected desktop shortcut."
}
if (-not (Test-Path -LiteralPath $sentinel)) {
    throw "Installer update removed user data."
}
foreach ($cacheSentinel in $webviewCacheSentinels) {
    if (Test-Path -LiteralPath $cacheSentinel) {
        throw "Installer update left stale WebView cache: $cacheSentinel"
    }
}
if (-not (Test-Path -LiteralPath $webviewStateSentinel)) {
    throw "Installer update removed preserved WebView state."
}

Invoke-Setup
if (Test-Path -LiteralPath $startMenuShortcut) {
    throw "Installer did not preserve the deselected Start Menu task."
}
if (-not (Test-Path -LiteralPath $desktopShortcut)) {
    throw "Installer did not preserve the selected desktop task."
}

# Another folder moves the installation and takes the saved data along.
$movedInstallRoot = Join-Path $installParent "Horticalc moved"
if (Test-Path -LiteralPath $movedInstallRoot) {
    throw "Refusing to reuse an existing moved smoke-test directory."
}
Invoke-Setup -RequestedInstallRoot $movedInstallRoot
if (Test-Path -LiteralPath (Join-Path $installRootPath "Horticalc.exe")) {
    throw "Moving the installation left the program in its old folder."
}
$movedSentinel = Join-Path $movedInstallRoot "user/installer-smoke-sentinel.txt"
if (-not (Test-Path -LiteralPath $movedSentinel)) {
    throw "Moving the installation did not take the saved data along."
}
if (-not (Test-Path -LiteralPath $sentinel)) {
    throw "Moving the installation removed the backup in the old folder."
}
$registeredPath = (Get-ItemProperty -LiteralPath $uninstallRegistryKey -Name InstallLocation).InstallLocation
if ([System.IO.Path]::GetFullPath($registeredPath).TrimEnd([char[]]"\/") -ne $movedInstallRoot) {
    throw "Moving the installation did not register the new folder."
}
$shortcutTarget = (New-Object -ComObject WScript.Shell).CreateShortcut($desktopShortcut).TargetPath
if ($shortcutTarget -ne (Join-Path $movedInstallRoot "Horticalc.exe")) {
    throw "The desktop shortcut does not follow the moved installation: $shortcutTarget"
}
Test-InstalledApplication -Root $movedInstallRoot
$installRootPath = $movedInstallRoot
$sentinel = $movedSentinel
$webviewStateSentinel = Join-Path $movedInstallRoot "user/webview/EBWebView/Default/Local Storage/installer-smoke-state.txt"

$uninstaller = Get-ChildItem -LiteralPath $installRootPath -Filter "unins*.exe" -File |
    Select-Object -First 1
if ($null -eq $uninstaller) {
    throw "Inno Setup uninstaller was not created."
}
Invoke-ExecutableAndWait -FilePath $uninstaller.FullName -Description "Uninstaller" -ArgumentList @(
    "/VERYSILENT"
    "/SUPPRESSMSGBOXES"
    "/NORESTART"
)

if (Test-Path -LiteralPath (Join-Path $installRootPath "Horticalc.exe")) {
    throw "Uninstaller left the application executable behind."
}
if (Test-Path -LiteralPath (Join-Path $installRootPath "_internal")) {
    throw "Uninstaller left packaged runtime files behind."
}
if (Test-Path -LiteralPath (Join-Path $installRootPath "logs")) {
    throw "Uninstaller did not remove logs."
}
if (-not (Test-Path -LiteralPath $sentinel)) {
    throw "Uninstaller removed user data."
}
if (-not (Test-Path -LiteralPath $webviewStateSentinel)) {
    throw "Uninstaller removed preserved WebView state."
}
if (Test-Path -LiteralPath $startMenuShortcut) {
    throw "Uninstaller left the Start Menu shortcut behind."
}
if (Test-Path -LiteralPath $desktopShortcut) {
    throw "Uninstaller left the desktop shortcut behind."
}

Unblock-File -LiteralPath $setup
Write-Output "Windows installer smoke test passed."

param(
    [Parameter(Mandatory = $true)]
    [string]$AppRoot
)

# Opens the packaged application in its native window. The other Windows checks run without one.
$ErrorActionPreference = "Stop"

$root = (Resolve-Path -LiteralPath $AppRoot).Path
$log = Join-Path $root "logs/launcher.log"
$debugPort = 9444

function Wait-Until {
    param([scriptblock]$Condition, [string]$Description, [int]$Seconds = 60)
    $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        $result = & $Condition
        if ($result) { return $result }
        Start-Sleep -Milliseconds 500
    }
    if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log | Write-Output }
    throw "Timed out waiting for $Description."
}

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$debugPort"
$process = Start-Process -FilePath (Join-Path $root "Horticalc.exe") -WorkingDirectory $root -PassThru
try {
    $page = Wait-Until -Description "the interface in the native window" -Condition {
        try {
            Invoke-RestMethod -Uri "http://127.0.0.1:$debugPort/json/list" -TimeoutSec 2 |
                ForEach-Object { $_ } |
                Where-Object { $_.type -eq "page" -and $_.url -match "/next/$" -and $_.title -eq "Horticalc" }
        }
        catch { $null }
    }
    Write-Output "Interface loaded: $($page.url)"
    Wait-Until -Description "the window title" -Condition {
        $process.Refresh()
        $process.MainWindowTitle -eq "Horticalc GUI"
    } | Out-Null
    if (Select-String -LiteralPath $log -SimpleMatch "[ERROR]" -Quiet) {
        Get-Content -LiteralPath $log | Write-Output
        throw "The launcher reported an error."
    }
    if (-not $process.CloseMainWindow()) { throw "The window did not accept the close request." }
    if (-not $process.WaitForExit(20000)) { throw "Closing the window did not stop the application." }
    if (Test-Path -LiteralPath (Join-Path $root "user/horticalc.lock.json")) { throw "The launcher lock was left behind." }
}
finally {
    if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force }
    Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
}
Write-Output "Native Windows window smoke test passed."

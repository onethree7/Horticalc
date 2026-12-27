param(
    [Parameter(Mandatory = $true)]
    [string]$AppRoot
)

# Opens the packaged application in its native window. The other Windows checks run without one.
$ErrorActionPreference = "Stop"

$root = (Resolve-Path -LiteralPath $AppRoot).Path
$log = Join-Path $root "logs/launcher.log"

function Wait-Until {
    param([scriptblock]$Condition, [string]$Description, [int]$Seconds = 60)
    $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        $result = & $Condition
        if ($result) { return $result }
        Start-Sleep -Milliseconds 500
    }
    if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log | Write-Host }
    throw "Timed out waiting for $Description."
}

if (Test-Path -LiteralPath $log) { Remove-Item -LiteralPath $log }
$process = Start-Process -FilePath (Join-Path $root "Horticalc.exe") -WorkingDirectory $root -PassThru
try {
    Wait-Until -Description "the interface in the native window" -Condition {
        if ($process.HasExited) { throw "Horticalc exited with code $($process.ExitCode)." }
        (Test-Path -LiteralPath $log) -and
            (Select-String -LiteralPath $log -Pattern "Interface loaded from http://127\.0\.0\.1:\d+/next/$" -Quiet)
    } | Out-Null
    Wait-Until -Description "the window title" -Condition {
        $process.Refresh()
        $process.MainWindowTitle -eq "Horticalc GUI"
    } | Out-Null
    if (Select-String -LiteralPath $log -SimpleMatch "[ERROR]" -Quiet) {
        Get-Content -LiteralPath $log | Write-Host
        throw "The launcher reported an error."
    }
    if (-not $process.CloseMainWindow()) { throw "The window did not accept the close request." }
    if (-not $process.WaitForExit(20000)) { throw "Closing the window did not stop the application." }
    if (Test-Path -LiteralPath (Join-Path $root "user/horticalc.lock.json")) { throw "The launcher lock was left behind." }
}
finally {
    if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force }
}
Write-Output "Native Windows window smoke test passed."
